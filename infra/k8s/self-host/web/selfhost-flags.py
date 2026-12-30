#!/usr/bin/env python3
"""Write apps/web/.env.selfhost from the feature flags a hosted session has on.

A self-hosted bundle reads its flags from the build, never from PostHog
(`apps/web/src/lib/feature-flags/selfhost-source.ts`): Vite loads
`.env.selfhost` for the `selfhost` mode, and the flag `enable-gantt` reads
`VITE_ENABLE_GANTT`. A flag without a value would silently be off, so --check
wants an explicit choice for every flag the web app reads.

Export the enabled flags from a signed-in hosted tab's DevTools console:

    copy(JSON.stringify(Object.entries(localStorage)
      .filter(([k]) => /^ph_.*_posthog$/.test(k))
      .map(([, v]) => JSON.parse(v).$enabled_feature_flags)[0]))

Save the clipboard to a file and run, from the repository root:

    python3 infra/k8s/self-host/web/selfhost-flags.py hosted-flags.json

The input is that object ({"flag-key": true | "variant"}) or a JSON list of
enabled keys. Flags it does not list are written as off. Lines below the `# Fork pins` marker in an existing
file are kept, and their variables are not generated.

Run with --check instead of a JSON file to check the committed policy against
the current web catalog without contacting PostHog or rewriting the file.

Optional components gate their web features with build flags that are not
PostHog flags (COMPONENT_FLAGS). They stay out of `.env.selfhost`, which every
installation shares: an installation that runs the component sets the flag
when it builds the bundle, as the component's README says. --check refuses
one turned on in the file and one the web app no longer declares.
"""

import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
FLAGS = ROOT / "apps/web/src/lib/core/constant/featureFlags.ts"
ENV_TYPES = ROOT / "apps/web/src/vite-env.d.ts"
OUT = ROOT / "apps/web/.env.selfhost"
PINS = "# Fork pins: kept on regeneration and preferred over hosted values."
ASSIGNMENT = re.compile(r"^[ \t]*(?:export[ \t]+)?(VITE_[A-Z0-9_]+)[ \t]*=([^\r\n]*)", re.M)
# Build flag -> the optional self-host component whose services it needs.
COMPONENT_FLAGS = {
    "VITE_ENABLE_SELF_HOST_MAIL": "infra/k8s/self-host/mail",
    "VITE_ENABLE_SELFHOST_CALENDAR": "infra/k8s/self-host/calendar",
}


def variable(key: str) -> str:
    """The build variable of a flag, as `flagVariable` names it in the web app."""
    return "VITE_" + key.upper().replace("-", "_")


def remote_flags() -> list[str]:
    """The key of each remote flag the web app reads, sorted."""
    return parse_flags(FLAGS.read_text(encoding="utf-8"))


def parse_flags(source: str) -> list[str]:
    # This file uses a flat object literal per call. Don't silently drop a
    # declaration this can't read.
    calls = re.sub(r"export function defineFlag\(", "function declaration(", source)
    bodies = re.findall(r"\bdefineFlag\s*\(\s*\{([^{}]*)\}\s*,?\s*\)", calls)
    if not bodies or len(bodies) != len(re.findall(r"\bdefineFlag\s*\(", calls)):
        raise SystemExit("Unrecognized defineFlag call. Review the flag catalog before building.")
    keys = set()
    for body in bodies:
        fields = {}
        for field in ("key", "env"):
            names = re.findall(rf"\b{field}\b\s*:", body)
            value = re.search(rf"""\b{field}\s*:\s*(['"])([\w-]+)\1\s*(?:,|$)""", body)
            if len(names) != int(bool(value)) or re.search(rf"""['"]{field}['"]\s*:|\.\.\.""", body):
                raise SystemExit(f"Unrecognized {field} in defineFlag({body.strip()})")
            if value:
                fields[field] = value[2]
        if not fields:
            raise SystemExit(f"Missing key or env in defineFlag({body.strip()})")
        if "key" in fields:
            keys.add(fields["key"])
    return sorted(keys)


def split_policy(content: str) -> tuple[list[str], list[str]]:
    lines = content.splitlines()
    if lines.count(PINS) != 1:
        raise ValueError("Keep exactly one '# Fork pins' marker.")
    boundary = lines.index(PINS)
    return lines[:boundary], lines[boundary + 1 :]


def enabled_keys(raw: object) -> set[str]:
    if isinstance(raw, list):
        return {str(key) for key in raw}
    if isinstance(raw, dict):
        return {str(key) for key, value in raw.items() if value not in (False, None)}
    raise SystemExit("Expected a JSON object of flag values or a list of keys.")


def policy_errors(content: str, expected: set[str]) -> list[str]:
    try:
        generated, pins = split_policy(content)
    except ValueError as error:
        return [str(error)]
    root_assignments = ASSIGNMENT.findall("\n".join(generated))
    assignments = root_assignments + ASSIGNMENT.findall("\n".join(pins))
    counts = Counter(key for key, _ in assignments)
    errors = [f"Choose a value for {key}." for key in sorted(expected - counts.keys())]
    repeated = {key for key, count in counts.items() if count > 1}
    errors.extend(f"Declare {key} only once." for key in sorted(repeated))
    stale = {key for key, _ in root_assignments} - expected
    errors.extend(f"Remove retired generated flag {key}." for key in sorted(stale))
    invalid = {
        key for key, value in assignments
        if key in expected and value.strip() not in ("true", "false")
    }
    errors.extend(f"Set {key} to true or false." for key in sorted(invalid))
    switched_on = sorted(
        key for key, value in assignments
        if key in COMPONENT_FLAGS and value.strip() == "true"
    )
    errors.extend(
        f"Set {key} only when building for an installation that runs {COMPONENT_FLAGS[key]}."
        for key in switched_on
    )
    return errors


def retired_component_flags(env_types: str) -> list[str]:
    declared = set(re.findall(r"readonly (VITE_[A-Z0-9_]+)\??:", env_types))
    return [
        f"Remove retired component flag {key}."
        for key in sorted(COMPONENT_FLAGS) if key not in declared
    ]


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    flags = remote_flags()
    if sys.argv[1] == "--check":
        expected = {variable(key) for key in flags}
        errors = policy_errors(OUT.read_text(encoding="utf-8"), expected)
        errors += retired_component_flags(ENV_TYPES.read_text(encoding="utf-8"))
        if errors:
            raise SystemExit("Self-host flag policy needs review:\n  " + "\n  ".join(errors))
        print(f"Self-host policy covers all {len(expected)} remote flags.")
        return

    enabled = enabled_keys(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    try:
        _, pins = split_policy(OUT.read_text(encoding="utf-8")) if OUT.exists() else ([], [])
    except ValueError as error:
        raise SystemExit(str(error)) from error
    pinned = {key for key, _ in ASSIGNMENT.findall("\n".join(pins))}
    stamp = datetime.now(timezone.utc).date().isoformat()
    lines = [
        "# Generated by infra/k8s/self-host/web/selfhost-flags.py on " + stamp + ".",
        "# Hosted PostHog flag values for the self-hosted bundle (MODE=selfhost).",
        "# Regenerate after an upstream merge adds or retires a flag.",
    ]
    lines += [
        f"{variable(key)}={'true' if key in enabled else 'false'}"
        for key in flags if variable(key) not in pinned
    ]
    lines += ["", PINS, *pins]
    OUT.write_text("\n".join(lines).rstrip("\n") + "\n", encoding="utf-8", newline="\n")
    on = sum(1 for key in flags if key in enabled)
    print(f"Wrote {OUT.relative_to(ROOT)}: {on} of {len(flags)} remote flags on, {len(pinned)} pinned.")
    unknown = sorted(enabled - set(flags))
    if unknown:
        print(f"Ignored {len(unknown)} hosted flags this build does not define.")


if __name__ == "__main__":
    main()
