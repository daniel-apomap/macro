#!/usr/bin/env python3
"""Check a pinned pilot release. Optionally bundle the web app for its rendered overlay."""
import argparse
import ipaddress
import os
import subprocess
from pathlib import Path

import yaml

from check_network import missing_paths, selects
from preflight import git, revision


CHECKS = Path(__file__).resolve().parent
ROOT = CHECKS.parents[3]


def crm_authoring(objects, storage):
    """The editor needs both the worker backend and its checked session routes."""
    modes = [e.get("value") for c in storage["template"]["spec"]["containers"]
             if c["name"] == "api" for e in c.get("env", [])
             if e["name"] == "DSS_WORKSPACE_EMAIL_POLICY"]
    routes = [doc.get("data", {}) for doc in objects if doc and doc["kind"] == "ConfigMap"
              and doc["metadata"]["name"].startswith("workspace-gateway-nginx")]
    workers = "data-workflows-crm-email-workers.routes"
    if "workers" not in modes and not any(workers in data for data in routes):
        return False
    if modes != ["workers"] or not any(
        data.get(workers) and data.get("data-workflows-crm-email-policy.routes") for data in routes
    ):
        raise SystemExit("Install the CRM email worker backend and policy routes together")
    return True


def check_media_relay(objects, deployments):
    """Signaling on 7880 is not enough to receive audio from the advertised SFU."""
    workers = {name for name in ("workspace-call-transcriber", "workspace-livekit-egress")
               if deployments.get(name, {}).get("replicas", 0) > 0}
    if not workers:
        return
    address = next((doc["data"]["media-address"] for doc in objects
                    if doc and doc["kind"] == "ConfigMap"
                    and doc["metadata"]["name"] == "workspace-meeting-network"
                    and "media-address" in doc.get("data", {})), None)
    if not address or not ipaddress.IPv4Address(address).is_global:
        raise SystemExit("Call processing needs the public media-address")
    policy = next((doc["spec"] for doc in objects if doc and doc["kind"] == "NetworkPolicy"
                   and doc["metadata"]["name"] == "pilot-call-processing-relay"), {})
    if (not all(selects(policy.get("podSelector"), app) for app in workers)
            or policy.get("policyTypes") != ["Egress"]
            or policy.get("egress") != [{
                "to": [{"ipBlock": {"cidr": address + "/32"}}],
                "ports": [{"port": 443, "protocol": "TCP"}, {"port": 3478, "protocol": "UDP"}],
            }]):
        raise SystemExit("pilot-call-processing-relay must permit the media-address on TCP 443 and UDP 3478")


def flag_errors(agents):
    """The bundle shows event routines and suggestions, so the harness must serve them."""
    env = {e["name"]: e.get("value") for c in agents["template"]["spec"]["containers"]
           if c["name"] == "harness" for e in c.get("env", [])}
    enabled = {key.strip() for key in (env.get("FEATURE_FLAGS_ENABLED") or "").split(",")}
    if env.get("FEATURE_FLAGS_SOURCE") != "selfhost":
        yield "workspace-agents/harness needs FEATURE_FLAGS_SOURCE=selfhost"
    for key in ("enable-event-routines", "enable-routine-suggestions"):
        if key not in enabled:
            yield f"workspace-agents/harness needs {key} in FEATURE_FLAGS_ENABLED"


def pilot_flags(objects):
    """Derive optional web switches from the actual pilot pods, not hosted defaults."""
    deployments = {doc["metadata"]["name"]: doc["spec"]
                   for doc in objects if doc and doc["kind"] == "Deployment"}
    required = {"workspace-auth", "workspace-storage", "workspace-agents", "workspace-email",
                "workspace-email-workers", "workspace-static-files", "workspace-calendar",
                "workspace-notification", "workspace-documents", "workspace-gateway",
                "workspace-livekit", "workspace-dragonfly", "workspace-kafka",
                "workspace-connection-gateway"}
    missing = required - deployments.keys()
    if missing:
        raise SystemExit("Missing pilot deployments: " + ", ".join(sorted(missing)))
    check_media_relay(objects, deployments)
    workers = deployments["workspace-email-workers"]["template"]["spec"]["containers"]
    previews = [e.get("value") for c in workers if c["name"] == "workers"
                for e in c.get("env", []) if e["name"] == "OVERRIDE_UNFURL_SERVICE_URL"]
    errors = list(missing_paths(objects, drafts=True, offboard=True, enrichment=bool(previews),
                                chat_images=True, agent_directory=True))
    if previews:
        if previews != ["http://workspace-unfurl:8080"] or "workspace-unfurl" not in deployments:
            raise SystemExit("Mail enrichment requires the local workspace-unfurl service")
        required.add("workspace-unfurl")
    for app in sorted(required):
        spec = deployments[app]
        if spec.get("replicas", 1) < 1:
            errors.append(f"{app} is scaled to zero")
        if spec["template"]["metadata"].get("labels", {}).get("app") != app:
            errors.append(f"{app} has the wrong pod app label")
    if not any(doc and doc["kind"] == "CiliumNetworkPolicy"
               and doc["metadata"]["name"] == "pilot-database-egress"
               and selects(doc["spec"]["endpointSelector"], "workspace-offboard")
               for doc in objects):
        errors.append("pilot-database-egress must select workspace-offboard")
    for app, container, name, value in [
        ("workspace-agents", "harness", "MODEL_PROVIDERS", "mistral"),
        # Upstream refuses live connections from any address but its own.
        ("workspace-storage", "api", "ALLOWED_ORIGINS", "$(ISSUER)"),
        ("workspace-connection-gateway", "connection-gateway", "ALLOWED_ORIGINS", "$(ISSUER)"),
        ("workspace-agents", "harness", "OVERRIDE_AUTH_SERVICE_URL",
         "http://workspace-agent-directory:8082"),
        ("workspace-agents", "harness", "OVERRIDE_CONTACTS_SERVICE_URL",
         "http://workspace-agent-directory:8082"),
        ("workspace-agents", "harness", "OVERRIDE_STATIC_FILE_PUBLIC_URL", "$(ISSUER)/static-file"),
        ("workspace-agents", "harness", "OVERRIDE_STATIC_FILE_SERVICE_URL",
         "http://workspace-static-files:8080"),
        ("workspace-agents", "harness", "CODE_EXECUTION_RUNNER", "in_process"),
        ("workspace-agents", "harness", "OVERRIDE_DOCUMENT_STORAGE_SERVICE_RPC_URL",
         "https://workspace-storage:8447"),
        ("workspace-agents", "harness", "OVERRIDE_EMAIL_SERVICE_RPC_URL",
         "https://workspace-email:8448"),
        ("workspace-email", "api", "WORKSPACE_DRAFT_REPLY", "true"),
        ("workspace-email", "api", "OVERRIDE_AGENT_HARNESS_SERVICE_URL",
         "http://workspace-agents:8101/agent-harness"),
        ("workspace-agents", "harness", "EMAIL_QUEUE_BACKEND", "postgres"),
    ]:
        containers = deployments[app]["template"]["spec"]["containers"]
        env = [e.get("value") for c in containers if c["name"] == container
               for e in c.get("env", []) if e["name"] == name]
        if env != [value]:
            errors.append(f"{app}/{container} needs {name}={value}")
    errors.extend(flag_errors(deployments["workspace-agents"]))
    if errors:
        raise SystemExit("\n".join(errors))
    authoring = crm_authoring(objects, deployments["workspace-storage"])
    return {
        "VITE_ENABLE_CRM_SELECTIVE_EMAIL_CONTRIBUTION": "true" if authoring else "false",
        "VITE_ENABLE_SELF_HOST_MAIL": "true",
        "VITE_ENABLE_SELFHOST_CALENDAR": "true",
        "VITE_ENABLE_EMAIL_DRAFT_REPLY": "true",
        "VITE_ENABLE_EVENT_ROUTINES": "true",
        "VITE_ENABLE_ROUTINE_STARTER_TEMPLATES": "true",
        "VITE_ENABLE_ROUTINE_SUGGESTIONS": "true",
        "VITE_ENABLE_AGENT_SESSION_NOTIFICATION_SETTINGS": "true",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", required=True, help="deployed fork SHA")
    parser.add_argument("--upstream", required=True, help="pinned main SHA")
    parser.add_argument("--render", type=Path, help="kubectl kustomize output for this candidate")
    parser.add_argument("--bundle", action="store_true", help="build for this render after checks")
    args = parser.parse_args()
    if args.bundle and not args.render:
        parser.error("--bundle requires --render")
    if git("status", "--porcelain"):
        raise SystemExit("Commit changes first. Checks run on the pinned candidate.")
    release, upstream, candidate = map(revision, (args.release, args.upstream, "HEAD"))

    def run(*cmd):
        subprocess.run(cmd, check=True, cwd=ROOT)

    run("python3", CHECKS / "preflight.py", upstream, "--release", release, "--candidate", candidate)
    run("python3", CHECKS.parent / "web/selfhost-flags.py", "--check")
    run("python3", CHECKS / "check_translations.py", release, candidate)
    run("python3", CHECKS / "check_network.py", "--candidate", candidate, "--drafts", "--offboard",
        "--enrichment")
    run("python3", CHECKS / "rehearse.py", release, candidate, "--task-writers", "--mail-search",
        "--seed", CHECKS / "seed.sql", "--probe", CHECKS / "probe.sql")
    if not args.render:
        print("Source checks passed. No installation overlay was supplied.")
        return
    flags = pilot_flags(list(yaml.safe_load_all(args.render.read_text())))
    print(f"Pilot source {candidate}, upstream {upstream}")
    for key, value in flags.items():
        print(f"{key}={value}")
    if args.bundle:
        if revision("HEAD") != candidate or git("status", "--porcelain"):
            raise SystemExit("Checkout changed during qualification.")
        subprocess.run(["just", "bundle", "selfhost"], cwd=ROOT / "apps/web",
                       env={**os.environ, **flags}, check=True)


if __name__ == "__main__":
    main()
