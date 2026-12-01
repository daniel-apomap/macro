"""Check a config-only pilot Drive lifecycle change from two local Kustomize renders."""

import argparse
import re
import sys
from pathlib import Path

import yaml

FOLDER_MODES = ("folders_only", "binary", "binary_and_markdown", "binary_drain")
BINARY_ADMISSION = ("binary", "binary_and_markdown")
CLEANUP_MODES = ("disabled", "drain", "postgres")


def read_render(path):
    resources = {}
    with path.open() as stream:
        for resource in yaml.safe_load_all(stream):
            if resource is None:
                continue
            metadata = resource["metadata"]
            key = (
                resource["apiVersion"], resource["kind"], metadata.get("namespace"), metadata["name"]
            )
            if key in resources:
                raise ValueError("duplicate resource in render")
            resources[key] = resource
    return resources


def api(resources, name):
    deployment = resources.get(("apps/v1", "Deployment", "macro-pilot", name))
    if deployment is None:
        raise ValueError(f"render is missing macro-pilot Deployment/{name}")
    containers = deployment["spec"]["template"]["spec"]["containers"]
    matches = [container for container in containers if container["name"] == "api"]
    if len(matches) != 1:
        raise ValueError(f"Deployment/{name} must have one api container")
    container = matches[0]
    if not re.fullmatch(r"[^@\s]+@sha256:[0-9a-f]{64}", container.get("image", "")):
        raise ValueError(f"Deployment/{name} must use its verified image digest")
    return container


def take_setting(container, name, choices, default):
    entries = container["env"]
    matches = [entry for entry in entries if entry["name"] == name]
    if not matches:
        return default
    if len(matches) != 1 or "valueFrom" in matches[0] or matches[0].get("value") not in choices:
        raise ValueError(f"{name} must have one supported literal value")
    entries.remove(matches[0])
    return matches[0]["value"]


def lifecycle_settings(resources):
    storage = api(resources, "workspace-storage")
    documents = api(resources, "workspace-documents")
    return (
        take_setting(storage, "DSS_PRIVATE_FOLDER_DUPLICATION", FOLDER_MODES, "off"),
        take_setting(storage, "DSS_PRIVATE_FILE_CLEANUP", CLEANUP_MODES, "disabled"),
        take_setting(documents, "WORKSPACE_NATIVE_FOLDER_COPY_ENABLED", ("true", "false"), None),
    )


def check(before, after, folder, cleanup, room):
    old_folder, old_cleanup, old_room_flag = lifecycle_settings(before)
    new_folder, new_cleanup, new_room_flag = lifecycle_settings(after)
    if (new_folder, new_cleanup, new_room_flag == "true") != (folder, cleanup, room):
        raise ValueError("rendered lifecycle settings do not match the requested settings")
    if before != after:
        raise ValueError("the renders differ outside the lifecycle settings")

    storage = api(after, "workspace-storage")
    env = {entry["name"]: entry.get("value") for entry in storage["env"]}
    if storage.get("envFrom") or len(env) != len(storage["env"]) or "APP_SECRETS_JSON" in env:
        raise ValueError("DSS must use explicit, unique environment entries without APP_SECRETS_JSON")
    if env.get("ENVIRONMENT") != "prod" or env.get("DSS_SQS_CONSUMERS_ENABLED") != "false":
        raise ValueError("the pilot requires production auth with SQS consumers off")
    if (
        "DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN" in env
        or env.get("DSS_PRIVATE_DRIVE_TEXT_ENABLED", "false") != "false"
        or env.get("DSS_PRIVATE_DRIVE_SEARCH_ENABLED", "false") != "false"
    ):
        raise ValueError("use the worker-free Drive profile with text and attachment search off")
    if cleanup != "disabled" and (
        env.get("DSS_PRIVATE_PDF_READS") != "true" or env.get("DSS_PRIVATE_DRIVE_UPLOADS") != "true"
    ):
        raise ValueError("keep the pilot's Drive uploads and reads enabled")
    if folder in (*BINARY_ADMISSION, "binary_drain") and cleanup == "disabled":
        raise ValueError("binary copy and its drain require file cleanup")

    if (cleanup == "postgres" or folder in BINARY_ADMISSION) and old_cleanup == "disabled":
        raise ValueError("roll out receipt capture in drain mode before admitting deletes or binary copies")
    if cleanup == "postgres" and old_cleanup != "postgres" and (
        new_folder != old_folder or new_room_flag != old_room_flag
    ):
        raise ValueError("open irreversible deletion admission in a separate settings change")
    if old_cleanup == "postgres" and cleanup == "disabled":
        raise ValueError("switch cleanup to drain before disabling the worker")
    if old_folder in BINARY_ADMISSION and folder not in (*BINARY_ADMISSION, "binary_drain"):
        raise ValueError("switch copying to binary_drain before disabling the staging worker")
    if folder == "binary_and_markdown" and (old_room_flag != "true" or not room):
        raise ValueError("roll out the room service's native copy setting before admitting mixed copies")
    if old_room_flag == "true" and not room and (
        old_folder == "binary_and_markdown" or new_room_flag != "false"
    ):
        raise ValueError("stop DSS ticket staging first, then set native room copy explicitly to false")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path, help="local render of the last applied overlay")
    parser.add_argument("after", type=Path, help="local render with the proposed settings")
    parser.add_argument("--folder", choices=("off", *FOLDER_MODES), required=True)
    parser.add_argument("--cleanup", choices=CLEANUP_MODES, required=True)
    parser.add_argument("--room", choices=("off", "on"), required=True)
    args = parser.parse_args()
    try:
        check(read_render(args.before), read_render(args.after), args.folder, args.cleanup, args.room == "on")
    except ValueError as error:
        sys.exit(f"BLOCKED: {error}")
    except (OSError, yaml.YAMLError, KeyError, TypeError):
        sys.exit("BLOCKED: could not read valid Kubernetes renders")
    print("Lifecycle settings and render diff match. This does not verify the cluster or a drain.")


if __name__ == "__main__":
    main()
