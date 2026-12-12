#!/usr/bin/env python3
"""Compare German coverage at two Git revisions without accepting translations."""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path

from preflight import revision


def problems(commit):
    with tempfile.TemporaryDirectory() as root:
        archive = subprocess.check_output([
            "git", "archive", commit, "apps/web/scripts/i18n-status.ts", "apps/web/src/lib/i18n",
        ])
        subprocess.run(["tar", "-x", "-C", root], input=archive, check=True)
        raw = subprocess.check_output(["bun", "scripts/i18n-status.ts", "--json"],
                                      cwd=Path(root) / "apps/web")
    status = next(entry for entry in json.loads(raw) if entry["language"] == "de")
    return {(kind, item["key"], json.dumps(item["english"], sort_keys=True))
            for kind in ("missing", "stale", "placeholderMismatch") for item in status[kind]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release")
    parser.add_argument("candidate", nargs="?", default="HEAD")
    args = parser.parse_args()
    before = problems(revision(args.release))
    after = problems(revision(args.candidate))
    print(f"German: {len(after)} outstanding, {len(after - before)} new or changed")
    for kind, key, _ in sorted(after - before):
        print(f"  {kind}: {key}")
    if after - before:
        raise SystemExit("Review German in apps/web/src/lib/i18n/fork-de before release.")
