#!/usr/bin/env python3
"""Verify explicit same-namespace paths in the pilot's default-deny policies."""
import argparse
import subprocess
from pathlib import Path

import yaml


def selects(selector, app):
    labels = {"app": app}
    if not selector or selector.get("matchLabels", {}).items() - labels.items():
        return False
    for expr in selector.get("matchExpressions", []):
        if expr["operator"] != "In" or labels.get(expr["key"]) not in expr["values"]:
            return False
    return True


def permits(policies, direction, app, peer, port):
    side = "from" if direction == "ingress" else "to"
    for spec in policies:
        if not selects(spec["podSelector"], app):
            continue
        for rule in spec.get(direction, []):
            if not any(p.get("protocol", "TCP") == "TCP" and p.get("port") == port
                       for p in rule.get("ports", [])):
                continue
            if any(set(target) == {"podSelector"} and selects(target["podSelector"], peer)
                   for target in rule.get(side, [])):
                return True
    return False


def missing_paths(objects, *, drafts=False, offboard=False, enrichment=False, chat_images=False,
                  agent_directory=False):
    policies = [doc["spec"] for doc in objects if doc and doc.get("kind") == "NetworkPolicy"]
    paths = [
        ("gateway", "email", 8080),
        ("auth", "email", 8080),
    ]
    for client in ("email", "email-workers"):
        paths.extend((client, service, port) for service, port in [
            ("storage", 8080), ("static-files", 8080), ("connection-gateway", 8080),
            ("dragonfly", 6379), ("kafka", 9092),
        ])
    if drafts:
        paths.extend([("agents", "email", 8080), ("agents", "email", 8448), ("email", "agents", 8101)])
    if offboard:
        paths.extend([("offboard", "email", 8080), ("offboard", "livekit", 7880)])
    if enrichment:
        paths.append(("email-workers", "unfurl", 8080))
    if chat_images:
        paths.append(("agents", "static-files", 8080))
    if agent_directory:
        paths.extend([("agents", "auth", 8082), ("agents", "storage", 8447), ("agents", "agents", 8449)])
    for source, target, port in paths:
        client, server = "workspace-" + source, "workspace-" + target
        for direction, app, peer in (("egress", client, server), ("ingress", server, client)):
            if not permits(policies, direction, app, peer, port):
                yield f"{client} to {server} TCP/{port}: missing explicit {direction}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--render", type=Path, help="kubectl kustomize output for the full installation")
    source.add_argument("--candidate", help="check the mail policies in a Git commit")
    parser.add_argument("--drafts", action="store_true", help="also check agents/mail")
    parser.add_argument("--offboard", action="store_true", help="also check operator job peers")
    parser.add_argument("--enrichment", action="store_true", help="also check mail/crm-enrichment")
    args = parser.parse_args()
    if args.render:
        documents = args.render.read_text()
    else:
        commit = subprocess.check_output(
            ["git", "rev-parse", "--verify", "--end-of-options", args.candidate + "^{commit}"],
            text=True,
        ).strip()
        components = ["mail", "agents/mail"] if args.drafts else ["mail"]
        if args.offboard:
            components.append("meetings")
        if args.enrichment:
            components.append("mail/crm-enrichment")
        documents = "\n---\n".join(subprocess.check_output(
            ["git", "show", f"{commit}:infra/k8s/self-host/{component}/network.yaml"], text=True
        ) for component in components)
    errors = list(missing_paths(yaml.safe_load_all(documents), drafts=args.drafts,
                                offboard=args.offboard, enrichment=args.enrichment))
    if errors:
        raise SystemExit("\n".join(errors))
    print("PASS: explicit mail network policies in both directions.")
