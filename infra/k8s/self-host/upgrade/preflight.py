#!/usr/bin/env python3
"""Check a proposed upstream merge, or a resolved release candidate, without checking it out."""
import argparse
import re
import subprocess
import sys
from pathlib import PurePosixPath

MIGRATIONS = "crates/macro_db/macro_db_client/migrations"
# Where releases before upstream's crate regrouping kept them.
LEGACY_MIGRATIONS = "crates/macro_db_client/migrations"


def git(*args):
    return subprocess.check_output(["git", *args], text=True).rstrip("\n")


def revision(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}")


def paths(start, end):
    return set(filter(None, git("diff", "--no-renames", "--name-only", "-z", start, end).split("\0")))


def migrations_dir(tree):
    """The migrations directory at `tree`, which may predate the regrouping."""
    for directory in (MIGRATIONS, LEGACY_MIGRATIONS):
        found = subprocess.run(["git", "cat-file", "-e", f"{tree}:{directory}"], capture_output=True)
        if found.returncode == 0:
            return directory
    return MIGRATIONS


def catalog(tree):
    entries = {}
    versions = {}
    for line in git("ls-tree", "-z", tree + ":" + migrations_dir(tree)).split("\0"):
        if not line:
            continue
        info, name = line.split("\t", 1)
        if not name.endswith(".sql"):
            continue
        mode, kind, oid = info.split()
        match = re.fullmatch(r"(\d+)_(.+?)(\.up|\.down)?\.sql", name)
        if not match or kind != "blob" or mode not in {"100644", "100755"}:
            raise ValueError(f"unexpected migration entry: {name}")
        version = int(match[1])
        direction = "down" if match[3] == ".down" else "up"
        previous = versions.setdefault((version, direction), name)
        if previous != name:
            raise ValueError(f"duplicate SQLx version {version} ({direction}): {previous} and {name}")
        entries[name] = oid
    if not entries:
        raise ValueError(f"no migrations under {MIGRATIONS} at {tree}")
    for (version, direction), name in versions.items():
        if direction == "down" and (version, "up") not in versions:
            raise ValueError(f"down migration without a forward migration: {name}")
    return entries, {version for version, direction in versions if direction == "up"}


def unchanged(old, new, label):
    changed = sorted(name for name, oid in old.items() if new.get(name) != oid)
    if changed:
        raise ValueError(f"removed, renamed or modified {label} migrations:\n  " + "\n  ".join(changed))


def release_summary(release, tree):
    """Include fork-only edits and merge resolutions, even with no incoming commits."""
    changed = paths(release, tree)
    print(f"Release to candidate: {len(changed)} changed paths (including deletions)")
    for root, label in (("services", "Service directories"), ("apps", "Apps"),
                        ("packages", "Packages"), ("crates", "Rust groups")):
        areas = sorted({name.split("/")[1] for name in changed
                        if name.startswith(root + "/") and name.count("/") >= 2})
        if areas:
            print(f"  {label}: {', '.join(areas)}")

    for name in sorted(changed):
        path = PurePosixPath(name)
        if path.name.endswith("grants.sql"):
            print("  review database grants:", name)
        elif name.startswith("infra/k8s/") and path.suffix in {".yaml", ".yml", ".routes", ".inc", ".conf"}:
            print("  review deployment or routing:", name)
        elif path.name in {"config.rs", "featureFlags.ts", ".env.selfhost"}:
            print("  review runtime settings:", name)
        elif path.name in {"Cargo.lock", "bun.lock", "package-lock.json"} or path.name.endswith("Dockerfile"):
            print("  review build inputs:", name)


def preflight(release, upstream, candidate=None):
    release, upstream = revision(release), revision(upstream)
    try:
        base = git("merge-base", release, upstream)
    except subprocess.CalledProcessError as error:
        if error.returncode != 1:
            raise
        raise ValueError(
            "no common ancestor is available. Use a full-history clone of the fork "
            "with the deployed commits, then fetch upstream. Do not merge unrelated histories."
        ) from error
    print(f"Current release: {release}\nUpstream target: {upstream}\nCommon base:     {base}")
    incoming = paths(base, upstream)
    overlap = sorted(incoming & paths(base, release))
    print(f"Incoming paths: {len(incoming)}; changed on both sides: {len(overlap)}")
    for name in overlap:
        print("  review:", name)
    if candidate:
        tree = revision(candidate)
        for ancestor in (upstream, release):
            if git("merge-base", ancestor, tree) != ancestor:
                raise ValueError(f"candidate {tree} does not include {ancestor}")
    else:
        # Writes an unreferenced Git tree, never an index, checkout or branch.
        merged = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", release, upstream],
                                capture_output=True, text=True)
        if merged.returncode:
            raise ValueError("no clean merge; resolve on an integration branch and rerun with --candidate\n"
                             + (merged.stdout + merged.stderr).strip())
        tree = merged.stdout.splitlines()[0]
    print(f"Candidate:       {tree}")
    prior, applied = catalog(release)
    upstream_entries, _ = catalog(upstream)
    new, versions = catalog(tree)
    unchanged(prior, new, "released fork")
    unchanged(upstream_entries, new, "upstream")
    additions = sorted(set(new) - set(prior))
    print(f"Forward versions: {len(applied)} -> {len(versions)}; new migration files: {len(additions)}")
    for name in additions:
        print("  " + name)
    interleaved = sorted(v for v in versions - applied if v < max(applied))
    if interleaved:
        print("Rehearse both orders: incoming versions below the deployed high-water mark:",
              ", ".join(map(str, interleaved)))
    release_summary(release, tree)
    for name in sorted(incoming):
        if not name.startswith((MIGRATIONS + "/", LEGACY_MIGRATIONS + "/")) and (
            PurePosixPath(name).name in {"Dockerfile", "Cargo.lock", "bun.lock", "package-lock.json"}
            or name.startswith(("infra/k8s/", "services/workspace-auth/", "crates/entity_access/",
                                "crates/macro_auth/", "crates/projects/", "crates/documents/", "crates/call/",
                                "crates/platform/auth/macro_auth/", "crates/comms/call/"))
            or "/entity_access/" in name
        ):
            print("  integration dependency:", name)
    print("History check passed. This does not test migration SQL, runtime grants or data compatibility.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", help="fetched upstream commit or ref; never inferred from origin")
    parser.add_argument("--release", default="HEAD", help="exact previously deployed fork commit")
    parser.add_argument("--candidate", help="actual integration commit after resolving conflicts")
    args = parser.parse_args()
    try:
        preflight(args.release, args.upstream, args.candidate)
    except (ValueError, subprocess.CalledProcessError) as e:
        sys.exit(f"BLOCKED: {e}")
