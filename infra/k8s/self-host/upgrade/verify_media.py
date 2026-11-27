#!/usr/bin/env python3
"""Read pinned RustFS versions and check their bytes against a restored MacroDB."""
import argparse
import csv
import hashlib
import os
import subprocess
from contextlib import closing
from urllib.parse import urlparse


def verify(client, bucket, row):
    file_id, document, version, size, digest = row
    obj = client.get_object(Bucket=bucket, Key=f"private-documents/{document}/media/{file_id}",
                            VersionId=version)
    with closing(obj["Body"]) as stream:
        if obj.get("VersionId") != version or obj["ContentLength"] != int(size):
            raise ValueError(f"Wrong version or size for media {file_id}")
        actual = hashlib.sha256()
        for chunk in iter(lambda: stream.read(256 * 1024), b""):
            actual.update(chunk)
    if actual.hexdigest() != digest:
        raise ValueError(f"Wrong bytes for media {file_id}")


def main():
    import boto3
    from botocore.config import Config

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--endpoint", required=True, help="Restored RustFS HTTPS origin")
    parser.add_argument("--bucket", required=True)
    parser.add_argument("--ca", required=True, help="Company CA PEM file")
    size = parser.add_mutually_exclusive_group()
    size.add_argument("--limit", type=int, default=10, help="Check this many references (default 10)")
    size.add_argument("--all", action="store_true", help="Read every linked version")
    args = parser.parse_args()
    url = urlparse(args.endpoint)
    if (url.scheme != "https" or not url.hostname or url.username or url.password
            or url.path not in ("", "/") or url.query or url.fragment):
        parser.error("--endpoint must be a private HTTPS origin")
    if not 1 <= args.limit <= 1000:
        parser.error("--limit must be 1 to 1000; use --all for a full read")
    if not os.environ.get("PGDATABASE"):
        parser.error("Set PGDATABASE to the restored staging database")
    # Do not discover AWS hosts or role credentials. Require the staging
    # storage key explicitly, and never print object bytes or database URLs.
    s3 = boto3.client("s3", endpoint_url=args.endpoint, verify=args.ca,
                      region_name=os.environ.get("AWS_REGION", "us-east-1"),
                      aws_access_key_id=os.environ["AWS_ACCESS_KEY_ID"],
                      aws_secret_access_key=os.environ["AWS_SECRET_ACCESS_KEY"],
                      aws_session_token=os.environ.get("AWS_SESSION_TOKEN"),
                      config=Config(connect_timeout=3, read_timeout=10, retries={"max_attempts": 1},
                                    s3={"addressing_style": "path"}, proxies={}))
    query = """SELECT id,document_id,object_version,size,encode(sha256,'hex')
               FROM workspace_sync.media WHERE object_version IS NOT NULL ORDER BY id"""
    if not args.all:
        query += f" LIMIT {args.limit:d}"
    count = 0
    # One SELECT snapshot. Stream the result so a full restore check does
    # not load the whole inventory into the operator process.
    with subprocess.Popen(["psql", "-Xq", "--csv", "-t", "-v", "ON_ERROR_STOP=1", "-c", query],
                          stdout=subprocess.PIPE, text=True) as db:
        # Close the pipe on failure so psql doesn't wait for a reader.
        with db.stdout:
            for row in csv.reader(db.stdout):
                verify(s3, args.bucket, row)
                count += 1
        if db.wait() != 0:
            raise SystemExit("Could not read the restored media inventory")
    if not count:
        raise SystemExit("No finalized media references found; nothing verified")
    scope = "all references" if args.all else f"sample limit {args.limit}"
    print(f"Verified {count} pinned media versions ({scope}).")


if __name__ == "__main__":
    main()
