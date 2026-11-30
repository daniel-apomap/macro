"""Exercise the planned IAM policy against a disposable loopback RustFS."""

import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import unquote
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def denied(operation, **args):
    try:
        operation(**args)
    except ClientError as error:
        require(
            error.response["ResponseMetadata"]["HTTPStatusCode"] == 403,
            f"{operation.__name__} must be denied, not fail for another reason",
        )
    else:
        raise AssertionError(f"{operation.__name__} unexpectedly allowed")


def read(client, **params):
    response = client.get_object(**params)
    with closing(response["Body"]) as stream:
        return stream.read()


def ready(process, port):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline and process.poll() is None:
        with closing(HTTPConnection("127.0.0.1", port, timeout=1)) as conn:
            try:
                conn.request("GET", "/minio/health/ready")
                if conn.getresponse().status == 200:
                    return
            except OSError:
                pass
        time.sleep(0.1)
    raise RuntimeError("disposable RustFS did not become ready")


def check(dss, documents, admin, bucket, *, version_reads):
    key = f"macro|member@example.test/{uuid4()}/42"
    target = {"Bucket": bucket, "Key": key}
    require(
        dss.get_bucket_versioning(Bucket=bucket)["Status"] == "Enabled",
        "versioning is not enabled",
    )
    denied(dss.get_bucket_versioning, Bucket="macro-pilot-files")
    denied(dss.list_objects_v2, Bucket=bucket)
    denied(dss.list_object_versions, Bucket=bucket)
    denied(
        dss.put_bucket_versioning,
        Bucket=bucket,
        VersioningConfiguration={"Status": "Suspended"},
    )

    for other_bucket, outside_key in [
        (bucket, "private-files/fixture"),
        (bucket, "sync_service_snapshots/fixture"),
        (bucket, f"bot|fixture/{uuid4()}/42"),
        (bucket, "macro|member@example.test/outside"),
        ("macro-pilot-files", key),
        ("macro-pilot-media", key),
    ]:
        outside = {"Bucket": other_bucket, "Key": outside_key}
        version = admin.put_object(**outside, Body=b"outside prefix")["VersionId"]
        denied(dss.get_object, **outside)
        denied(dss.get_object, **outside, VersionId=version)
        denied(dss.put_object, **outside, Body=b"should not write")
        denied(dss.delete_object, **outside, VersionId=version)

    older = dss.put_object(**target, Body=b"good bytes", ContentType="application/pdf")[
        "VersionId"
    ]
    newer = dss.put_object(
        **target, Body=b"wrong bytes", ContentType="application/pdf"
    )["VersionId"]
    require(
        older and newer and older != "null" and newer != "null" and older != newer,
        "expected separate version IDs",
    )
    require(
        read(dss, **target, Range="bytes=0-4") == b"wrong",
        "range read did not return current bytes",
    )
    if version_reads:
        require(read(dss, **target, VersionId=older) == b"good bytes", "read the wrong version")
        check_staged_copy(dss, admin, target, older)
    else:
        denied(dss.get_object, **target, VersionId=older)
    denied(documents.get_object, **target)
    denied(documents.put_object, **target, Body=b"should not write")
    denied(dss.delete_object, **target)
    dss.delete_object(**target, VersionId=newer)
    require(
        read(dss, **target) == b"good bytes",
        "exact-version deletion did not preserve the prior bytes",
    )
    versions = admin.list_object_versions(Bucket=bucket, Prefix=key)
    require(
        [version["VersionId"] for version in versions["Versions"]] == [older]
        and not versions.get("DeleteMarkers"),
        "cleanup removed another version or added a delete marker",
    )

    check_delete_replay(dss, admin, bucket)
    legacy = {"Bucket": "macro-pilot-files", "Key": "private-files/fixture"}
    documents.put_object(**legacy, Body=b"folder file")
    require(
        read(documents, **legacy) == b"folder file",
        "existing writer lost folder-file access",
    )


def check_staged_copy(dss, admin, source, original_version):
    """Recover a staged PUT receipt without overwriting or listing destination versions."""
    bucket = source["Bucket"]
    copy_id = str(uuid4())
    destination = {"Bucket": bucket, "Key": f"macro|member@example.test/{uuid4()}/43"}
    put = {
        **destination,
        "Body": read(dss, **source, VersionId=original_version),
        "ContentType": "application/pdf",
        "Metadata": {"private-drive-copy-id": copy_id},
        "IfNoneMatch": "*",
    }
    dss.put_object(**put)  # Deliberately discard the receipt, as for a lost response.
    try:
        dss.put_object(**put)
    except ClientError as error:
        require(error.response["ResponseMetadata"]["HTTPStatusCode"] == 412, "expected an occupied copy key")
    else:
        raise AssertionError("a retry overwrote the staged object")

    recovered = dss.head_object(**destination)
    require(recovered["Metadata"].get("private-drive-copy-id") == copy_id, "wrong copy owner marker")
    version = recovered["VersionId"]
    require(version and version != "null", "missing recovered version")
    require(read(dss, **destination, VersionId=version) == b"good bytes", "copy did not pin its source")
    dss.delete_object(**destination, VersionId=version)
    remaining = admin.list_object_versions(Bucket=bucket, Prefix=destination["Key"])
    require(not remaining.get("Versions") and not remaining.get("DeleteMarkers"), "staging left an object or marker")
    require(read(dss, **source, VersionId=original_version) == b"good bytes", "copy cleanup changed the source")


def check_delete_replay(dss, admin, bucket):
    # The percent sequence is a literal part of a valid principal, not a URL escape.
    prefix = f"macro|member%40fixture@example.test/{uuid4()}"
    neighbor = {"Bucket": bucket, "Key": f"{prefix}/43"}
    dss.put_object(**neighbor, Body=b"unqueued object")
    versions = {}
    for suffix, media_type in (
        ("42", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        ("converted.pdf", "application/pdf"),
    ):
        key = f"{prefix}/{suffix}"
        target = {"Bucket": bucket, "Key": key}
        old = dss.put_object(**target, ContentType=media_type, Body=b"original")["VersionId"]
        new = dss.put_object(**target, ContentType=media_type, Body=b"newer")["VersionId"]
        require(old not in ("", "null", new) and new not in ("", "null"), "missing version ID")
        versions[key] = (old, new)

    def check_survivors():
        for key, (_, new) in versions.items():
            require(read(dss, Bucket=bucket, Key=key) == b"newer", "newer object changed")
            stored = admin.list_object_versions(Bucket=bucket, Prefix=key)
            require(
                [(v["Key"], v["VersionId"]) for v in stored["Versions"]] == [(key, new)]
                and not stored.get("DeleteMarkers"),
                "the requested version still exists or the delete left a marker",
            )
        require(read(dss, **neighbor) == b"unqueued object", "same-prefix object changed")

    # Interrupt after the first object: replay retries an already removed
    # version and still needs to delete the rendition.
    source_key = f"{prefix}/42"
    dss.delete_object(Bucket=bucket, Key=source_key, VersionId=versions[source_key][0])
    for _ in range(2):
        for key, (old, _) in versions.items():
            result = dss.delete_object(Bucket=bucket, Key=key, VersionId=old)
            require(result["ResponseMetadata"]["HTTPStatusCode"] == 204, "RustFS retry failed")
    check_survivors()

    denied(dss.delete_object, Bucket=bucket, Key=source_key)
    denied(dss.list_objects_v2, Bucket=bucket, Prefix=prefix)
    # S3 multi-object deletion can report a successful envelope with per-key
    # authorization errors. Check the contents instead of the outer HTTP status.
    try:
        bulk = dss.delete_objects(
            Bucket=bucket, Delete={"Objects": [{"Key": key} for key in versions]}
        )
    except ClientError as error:
        require(error.response["ResponseMetadata"]["HTTPStatusCode"] == 403, "bulk delete failed")
    else:
        require(
            {entry["Key"]: entry["Code"] for entry in bulk.get("Errors", [])}
            == dict.fromkeys(versions, "AccessDenied")
            and not bulk.get("Deleted"),
            "unversioned bulk deletion was not denied for every key",
        )
    check_survivors()


def exercise(resources, work, *, version_reads):
    server, cli = (
        Path(os.environ[name]).resolve(strict=True)
        for name in ("RUSTFS_BIN", "RUSTFS_RC_BIN")
    )
    with closing(socket.socket()) as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    address = f"127.0.0.1:{port}"
    endpoint = f"http://{address}"
    admin_key = "fixture-root"
    admin_secret = secrets.token_hex(16)
    env = {
        "HOME": str(work),
        "PATH": os.environ["PATH"],
        "RUSTFS_ACCESS_KEY": admin_key,
        "RUSTFS_SECRET_KEY": admin_secret,
        "RUSTFS_OBS_LOG_DIRECTORY": str(work / "logs"),
    }
    volume = work / "volume"
    volume.mkdir()
    with (
        (work / "server.log").open("wb") as log,
        subprocess.Popen(
            [server, "server", "--address", address, str(volume)],
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        ) as process,
    ):
        try:
            ready(process, port)
            config = Config(
                s3={"addressing_style": "path"},
                proxies={},
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
                connect_timeout=2,
                read_timeout=3,
                retries={"total_max_attempts": 1},
            )

            def client(key, secret):
                return boto3.client(
                    "s3",
                    endpoint_url=endpoint,
                    region_name="us-east-1",
                    config=config,
                    aws_access_key_id=key,
                    aws_secret_access_key=secret,
                )

            def restricted_client(resource, username):
                policy = work / f"{username}.json"
                policy.write_text(unquote(resources[resource]["document"]))
                secret = secrets.token_hex(16)
                for args in [
                    ("user", "add", "local", username, secret),
                    ("policy", "create", "local", username, str(policy)),
                    ("policy", "attach", "local", username, "--user", username),
                ]:
                    result = subprocess.run(
                        [cli, "admin", *args],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        env={
                            "HOME": str(work),
                            "PATH": os.environ["PATH"],
                            "RC_HOST_local": f"http://{admin_key}:{admin_secret}@{address}",
                        },
                        check=False,
                        timeout=8,
                    )
                    require(
                        result.returncode == 0,
                        f"RustFS admin {args[0]} {args[1]} failed",
                    )
                return client(username, secret)

            admin = client(admin_key, admin_secret)
            bucket = resources["upcloud_managed_object_storage_bucket.drive[0]"]["name"]
            for name in (bucket, "macro-pilot-files", "macro-pilot-media"):
                admin.create_bucket(Bucket=name)
                admin.put_bucket_versioning(
                    Bucket=name, VersioningConfiguration={"Status": "Enabled"}
                )
            dss = restricted_client(
                "upcloud_managed_object_storage_policy.drive[0]", "fixture-dss"
            )
            documents = restricted_client(
                "upcloud_managed_object_storage_policy.documents", "fixture-documents"
            )
            check(dss, documents, admin, bucket, version_reads=version_reads)
        finally:
            process.kill()


if __name__ == "__main__":
    records = [json.loads(line) for line in sys.stdin]
    for name, version_reads in [
        ("drive_opt_in_is_separate_and_least_privilege", False),
        ("drive_version_reads_are_explicit_and_scoped", True),
    ]:
        (plan,) = [
            event["test_plan"]["planned_values"] for event in records
            if event["type"] == "test_plan" and event["@testrun"] == name
        ]
        resources = {
            item["address"]: item["values"] for item in plan["root_module"]["resources"]
        }
        with tempfile.TemporaryDirectory(prefix="drive-object-test-") as directory:
            exercise(resources, Path(directory), version_reads=version_reads)
    print(
        "Scoped S3 operations, denied prefixes and exact-version cleanup passed on loopback RustFS."
    )
