#!/usr/bin/env python3
"""Find database access an upgrade needs but the service logins don't have yet.

Upstream adds tables and columns, and existing queries start reading others.
The logins get nothing by default, so each gap fails only the requests that
use it. This applies the release's migrations and grant files to an empty
disposable database, then the candidate's on top, and EXPLAINs every cached
query each service can run as that service's login, before and after. EXPLAIN
runs the executor's permission checks without touching rows.

It reports queries that are refused now and were not refused in the release.
A service links libraries whose queries it never runs, so review each one:
grant it, or leave it closed on purpose. Dynamic SQL and what triggers write
are not covered; the changed trigger functions are listed to read by hand.

    PGHOST=127.0.0.1 PGUSER=postgres python3 check_grants.py <release checkout> [<candidate checkout>]

Needs psql, sqlx (sqlx-cli) and a superuser on a disposable loopback server.
"""
import argparse
import collections
import json
import os
import re
import subprocess
import tomllib
from pathlib import Path

DATABASE = "macro_grants_test"
ROOT = Path(__file__).resolve().parents[4]
K8S = "infra/k8s/self-host/"
MIGRATIONS = "crates/macro_db/macro_db_client/migrations"

# Service package -> its login, and the grant files it gets in order. The
# first three logins started from the public compatibility bootstrap.
SERVICES = {
    "document_storage_service": ("storage_role", True, [
        "storage-api/route-all/grants.sql", "storage-api/route-all/release-grants.sql",
        "storage-api/queue/grants.sql", "storage-api/drive-files/grants.sql",
        "storage-api/drive-files/processing/search-grants.sql",
        "storage-api/data-workflows/crm-merge/gate-grants.sql",
        "../../../crates/search/search_service/self_host_search_grants.sql"]),
    "agent_harness_service": ("agents_role", True, [
        "agents/grants.sql", "agents/mail/grants.sql", "agents/calendar/grants.sql"]),
    "email_service": ("email_role", True, ["mail/grants.sql"]),
    "calendar_service": ("calendar_role", False, ["calendar/grants.sql"]),
    "notification_service": ("notification_role", False, ["notifications/rest-grants.sql"]),
    "connection_gateway": ("gateway_role", False, ["connections/gateway-grants.sql"]),
    "static_file_service": ("static_files_role", False, ["static-files/grants.sql"]),
    "workspace_documents": ("documents_role", False, [
        "web/documents-grants.sql", "storage-api/data-workflows/form-layout/grants.sql",
        "storage-api/tasks-projects/descriptions/grants.sql"]),
}
TEST_PATH = re.compile(r"(^|/)(tests?|test_[a-z_]*|[a-z_]*_tests?|testing|fixtures?|benches|examples)(/|\.rs$)")
LITERAL = re.compile(r'r(#*)"(.*?)"\1|"((?:[^"\\]|\\.)*)"', re.S)


def psql(*args, sql=None, check=True):
    result = subprocess.run(
        ["psql", "-Xq", "-At", "-d", DATABASE, *args], input=sql, encoding="utf-8",
        capture_output=True, check=False)
    if check and result.returncode:
        raise SystemExit(f"psql {' '.join(args)}\n{result.stderr}")
    return result


def packages(tree):
    """Every workspace package: its directory and the packages it links."""
    root = tomllib.loads((tree / "Cargo.toml").read_text(encoding="utf-8"))
    shared = root["workspace"]["dependencies"]
    found = {}
    for manifest in [*tree.glob("crates/**/Cargo.toml"), *tree.glob("services/**/Cargo.toml")]:
        data = tomllib.loads(manifest.read_text(encoding="utf-8"))
        if "package" not in data:
            continue
        tables = [data.get("dependencies", {}),
                  *(t.get("dependencies", {}) for t in data.get("target", {}).values())]
        links = set()
        for table in tables:
            for name, spec in table.items():
                spec = spec if isinstance(spec, dict) else {}
                if spec.get("workspace"):
                    base = shared.get(name, {})
                    spec = base if isinstance(base, dict) else {}
                links.add(spec.get("package", name))
        found[data["package"]["name"]] = (manifest.parent, links)
    return found


def text_literals(directory):
    """The string literals of a package's own source, outside its tests, and their files."""
    found = {}
    for path in directory.rglob("*"):
        if path.suffix not in (".rs", ".sql") or TEST_PATH.search(path.relative_to(directory).as_posix()):
            continue
        # A CRLF checkout would never match the cached query text.
        text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
        if path.suffix == ".sql":
            found[text] = path
            continue
        text = re.split(r"#\[cfg\(test\)\]\s*mod\s+\w+\s*\{", text, maxsplit=1)[0]
        for match in LITERAL.finditer(text):
            if match[2] is not None:
                found[match[2]] = path
            else:
                value = re.sub(r"\\\n\s*", "", match[3])
                found[value.replace('\\"', '"').replace("\\n", "\n").replace("\\\\", "\\")] = path
    return found


def service_queries(tree):
    """The cached queries in each service's own source and everything it links."""
    cached = {}
    for path in (tree / ".sqlx").glob("query-*.json"):
        cached[json.loads(path.read_text(encoding="utf-8"))["query"]] = path.stem
    known = packages(tree)
    own = {}
    for service in SERVICES:
        pending, linked = [service], set()
        while pending:
            name = pending.pop()
            if name in linked or name not in known:
                continue
            linked.add(name)
            pending.extend(known[name][1])
        for name in linked - own.keys():
            literals = text_literals(known[name][0])
            own[name] = {q: literals[q].relative_to(tree).as_posix()
                         for q in literals.keys() & cached.keys()}
        yield service, {q: n for name in linked for q, n in own[name].items()}


def refused(role, queries):
    """The queries `role` may not run, with PostgreSQL's reason."""
    script = [f"SET ROLE {role};"]
    listed = sorted(queries)
    for index, query in enumerate(listed):
        if re.match(r"\s*(SET|RESET|LOCK)\b", query, re.I):
            continue
        count = max((int(n) for n in re.findall(r"\$(\d+)", query)), default=0)
        arguments = f"({', '.join(['NULL'] * count)})" if count else ""
        script += [f"\\warn @{index}", f"PREPARE q AS {query}\n;",
                   f"EXPLAIN (COSTS OFF) EXECUTE q{arguments};", "DEALLOCATE ALL;"]
    output = psql("-o", os.devnull, sql="\n".join(script), check=False).stderr
    found, current = {}, None
    for line in output.splitlines():
        if line.startswith("@"):
            current = listed[int(line[1:])]
        elif "permission denied" in line:
            verbs = re.findall(r"\b(INSERT INTO|UPDATE|DELETE FROM)\b", current, re.I)
            verb = "write" if verbs else "read"
            found.setdefault(current, f"{line.split('denied for')[-1].strip()} ({verb})")
    return found


def grant(tree, *, first):
    for variable, bootstrap, files in SERVICES.values():
        role = "grants_test_" + variable
        settings = ["-v", "ON_ERROR_STOP=1", "-v", f"{variable}={role}", "-v", "owner_role=" + owner()]
        if first and bootstrap:
            psql(*settings, "-v", f"service_role={role}", "-f",
                 str(tree / K8S / "upgrade/bootstrap-public-compatibility.sql"))
        for name in files:
            psql(*settings, "-f", str((tree / K8S / name).resolve()))


def owner():
    return psql("-c", "SELECT current_user").stdout.strip()


def migrate(tree):
    url = f"postgres:///{DATABASE}?host={os.environ.get('PGHOST', '127.0.0.1')}"
    for variable, key in (("PGUSER", "user"), ("PGPASSWORD", "password"), ("PGPORT", "port")):
        if variable in os.environ:
            url += f"&{key}={os.environ[variable]}"
    subprocess.run(["sqlx", "migrate", "run", "--source", str(tree / MIGRATIONS)], check=True,
                   env={**os.environ, "DATABASE_URL": url}, stdout=subprocess.DEVNULL)


def functions():
    rows = psql("-c", """
        SELECT p.proname || ' ' || md5(p.prosrc) || ' ' || p.prosecdef || ' ' ||
               coalesce((SELECT string_agg(DISTINCT t.tgrelid::regclass::text, ',')
                         FROM pg_trigger t WHERE t.tgfoid = p.oid), '')
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
          AND p.prorettype = 'trigger'::regtype""").stdout.splitlines()
    return set(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("release", type=Path, help="checkout of the deployed release")
    parser.add_argument("candidate", type=Path, nargs="?", default=ROOT)
    parser.add_argument("--all", action="store_true", help="also list what the release refused already")
    args = parser.parse_args()
    if os.environ.get("PGHOST", "") not in ("127.0.0.1", "::1", "localhost"):
        parser.error("set PGHOST to a disposable loopback server")
    roles = ["grants_test_" + variable for variable, _, _ in SERVICES.values()]
    admin = ["psql", "-Xq", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]

    def clean():
        subprocess.run([*admin, "-c", f"DROP DATABASE IF EXISTS {DATABASE}"], check=True)
        for role in roles:
            subprocess.run([*admin, "-c", f"DROP ROLE IF EXISTS {role}"], check=True)

    clean()
    subprocess.run([*admin, "-c", f"CREATE DATABASE {DATABASE}"], check=True)
    for role in roles:
        subprocess.run([*admin, "-c", f"CREATE ROLE {role} LOGIN NOINHERIT"], check=True)
    try:
        migrate(args.release)
        grant(args.release, first=True)
        before, triggers = {}, functions()
        for service, queries in service_queries(args.release):
            now = refused("grants_test_" + SERVICES[service][0], queries)
            before[service] = {(reason, queries[query]) for query, reason in now.items()}
        migrate(args.candidate)
        grant(args.candidate, first=False)
        gaps = 0
        for service, queries in service_queries(args.candidate):
            now = refused("grants_test_" + SERVICES[service][0], queries)
            new = collections.defaultdict(set)
            for query, reason in now.items():
                # The same file refused for the same table before: a query it
                # only reworded, not a new need.
                if args.all or (reason, queries[query]) not in before[service]:
                    new[reason].add(queries[query])
            print(f"{service}: {len(queries)} queries, {len(now)} refused, {len(new)} new")
            for reason, files in sorted(new.items()):
                print(f"  {reason}")
                for file in sorted(files):
                    print(f"    {file}")
            gaps += len(new)
        changed = sorted(functions() - triggers)
        print(f"Trigger functions to read ({len(changed)} new or changed; they run as the writing login "
              "unless SECURITY DEFINER):")
        for row in changed:
            name, _, definer, tables = row.split(" ", 3)
            print(f"  {name} on {tables or 'nothing'}{' (definer)' if definer == 'true' else ''}")
        raise SystemExit(1 if gaps else 0)
    finally:
        clean()


if __name__ == "__main__":
    main()
