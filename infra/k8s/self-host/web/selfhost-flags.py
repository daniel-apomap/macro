#!/usr/bin/env python3
"""Write apps/web/.env.selfhost from the feature flags a hosted session has on.

The self-hosted bundle never starts PostHog, so every remote flag would fall
back to its code default, which is usually off. Vite loads `.env.selfhost` for
the `selfhost` mode, and each remote flag with an `env` name reads
`VITE_<env>` before asking PostHog. This pins the hosted flag values into the
bundle without changing upstream code.

Export the enabled flags from a signed-in hosted tab's DevTools console:

    copy(JSON.stringify(Object.entries(localStorage)
      .filter(([k]) => /^ph_.*_posthog$/.test(k))
      .map(([, v]) => JSON.parse(v).$enabled_feature_flags)[0]))

Save the clipboard to a file and run, from the repository root:

    python3 infra/k8s/self-host/web/selfhost-flags.py hosted-flags.json

The input is that object ({"flag-key": true | "variant"}) or a JSON list of
enabled keys. Flags it does not list are written as off. A flag whose code
default is a literal `true` or `false` never asks PostHog on hosted either, so
it keeps that default. Lines below the `# Fork pins` marker in an existing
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


def remote_flags() -> list[tuple[str, str | None, bool | None]]:
    """(PostHog key, env name, literal code default) for each remote flag."""
    return parse_flags(FLAGS.read_text(encoding="utf-8"))


def parse_flags(source: str) -> list[tuple[str, str | None, bool | None]]:
    # This file uses a flat object literal per call. Don't silently turn
    # unsupported declarations into env-only flags or drop their overrides.
    calls = re.sub(r"export function defineFlag\(", "function declaration(", source)
    bodies = re.findall(r"\bdefineFlag\s*\(\s*\{([^{}]*)\}\s*,?\s*\)", calls)
    if not bodies or len(bodies) != len(re.findall(r"\bdefineFlag\s*\(", calls)):
        raise SystemExit("Unrecognized defineFlag call. Review the flag catalog before building.")
    flags = []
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
        literal = re.search(r"^\s*default:\s*(true|false)\s*,?\s*$", body, re.M)
        if "key" in fields:
            fixed = None if literal is None else literal.group(1) == "true"
            flags.append((fields["key"], fields.get("env"), fixed))
    return flags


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
        expected = {f"VITE_{env}" for _, env, _ in flags if env}
        errors = policy_errors(OUT.read_text(encoding="utf-8"), expected)
        errors += retired_component_flags(ENV_TYPES.read_text(encoding="utf-8"))
        if errors:
            raise SystemExit("Self-host flag policy needs review:\n  " + "\n  ".join(errors))
        print(f"Self-host policy covers all {len(expected)} named remote flags.")
        return

    enabled = enabled_keys(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    known = {key for key, _, _ in flags}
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
    missing = []
    for key, env, fixed in sorted(flags):
        value = key in enabled if fixed is None else fixed
        if env is None:
            if value:
                missing.append(key)
            continue
        if f"VITE_{env}" not in pinned:
            lines.append(f"VITE_{env}={'true' if value else 'false'}")
    lines += ["", PINS, *pins]
    OUT.write_text("\n".join(lines).rstrip("\n") + "\n", encoding="utf-8", newline="\n")
    on = sum(1 for key, env, fixed in flags if env and (key in enabled if fixed is None else fixed))
    print(f"Wrote {OUT.relative_to(ROOT)}: {on} of {len(flags)} remote flags on, {len(pinned)} pinned.")
    if missing:
        print("On in hosted but without an env name (stay off):", ", ".join(missing))
    unknown = sorted(enabled - known)
    if unknown:
        print(f"Ignored {len(unknown)} hosted flags this build does not define.")


if __name__ == "__main__":
    main()
