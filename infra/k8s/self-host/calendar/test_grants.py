"""Check the calendar login's grants against the service's SQL on disposable PostgreSQL.

Every SQLx-cached query whose text appears in the non-test source of the
calendar crates is prepared and EXPLAINed as a fresh login holding only
grants.sql. EXPLAIN runs the executor's permission checks without touching
rows, so a missing table or column grant fails here instead of in one
request. Dynamic SQL (QueryBuilder, sqlx::query) is not cached and not
covered; the script prints how many cached queries it checked.

    PGUSER=postgres python3 test_grants.py postgresql://127.0.0.1:5432/calendar_test

The database must be a migrated, disposable loopback copy (sqlx migrate run
--source crates/macro_db/macro_db_client/migrations) and PGUSER a superuser, which
the script uses to create the login and SET ROLE to it.
"""

import argparse
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[3]
# Whole crates whose SQL the service runs (DSS shares calendar_events; its
# extra reads only touch tables granted here).
SOURCES = [
    "crates/calendar/calendar_events",
    "crates/calendar/calendar_scheduling",
    "crates/platform/telemetry/agent_correlation",
    "crates/platform/auth/macro_authorization/outbound/src/pg_user_api_key_authorization.rs",
    "services/calendar_service/src",
]
# Only the team repository methods the scheduling directory and team sharing
# call; the crate's invitation, CRM and GitHub queries are not calendar SQL.
TEAM_REPO = "crates/accounts/teams/outbound/src/team_repo.rs"
TEAM_METHODS = ("get_user_teams", "get_all_team_members", "get_user_display_name", "get_team_name")
TEST_PATH = re.compile(r"(^|/)(tests?|test_[a-z_]*|[a-z_]*_test|testing|fixtures?)(/|\.rs$)")
# Tables the calendar must be able to fully manage; new upstream tables with
# these names fail the coverage check until grants.sql lists them.
FULL_DML = r"^(calendars|calendar_.*|scheduling_.*)$"


def non_test_source(path):
    # A CRLF checkout would never match the cached query text.
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    # Inline unit tests live in a trailing `#[cfg(test)] mod name { ... }`;
    # `mod test;` files are skipped by TEST_PATH.
    return re.split(r"#\[cfg\(test\)\]\s*mod\s+\w+\s*\{", text, maxsplit=1)[0]


def calendar_source(repo):
    parts = []
    for entry in SOURCES:
        path = repo / entry
        files = [path] if path.is_file() else sorted(path.rglob("*.rs"))
        for f in files:
            if not TEST_PATH.search(f.relative_to(repo).as_posix()):
                parts.append(non_test_source(f))
    team = non_test_source(repo / TEAM_REPO)
    for method in TEAM_METHODS:
        body = re.split(rf"^    async fn {method}\b", team, maxsplit=1, flags=re.M)[1]
        parts.append(re.split(r"^    async fn ", body, maxsplit=1, flags=re.M)[0])
    return "\n".join(parts)


def cached_queries(repo, source):
    found = {}
    for cache in [repo / ".sqlx", *sorted(repo.glob("crates/**/.sqlx")), *sorted(repo.glob("services/*/.sqlx"))]:
        for f in cache.glob("query-*.json"):
            query = json.loads(f.read_text(encoding="utf-8"))["query"]
            if query in source:
                found[f.stem] = query
    return found


def run(dsn, repo):
    tag = uuid4().hex
    role = "calendar_fixture_" + tag

    def psql(*args, sql=None, ok=True):
        result = subprocess.run(
            ["psql", "-XqAt", "--set", "ON_ERROR_STOP=1", dsn, *args],
            input=sql,
            encoding="utf-8",
            capture_output=True,
            check=False,
        )
        if ok and result.returncode:
            raise AssertionError(result.stderr)
        return result

    def as_role(sql):
        return psql(sql=f"SET ROLE {role};\n{sql}", ok=False)

    psql(sql=f"CREATE ROLE {role} NOINHERIT LOGIN;")
    try:
        psql("-v", f"calendar_role={role}", "-f", str(ROOT / "grants.sql"))
        # Running the file again changes nothing (repeatable).
        psql("-v", f"calendar_role={role}", "-f", str(ROOT / "grants.sql"))

        missing = []
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            missing += psql(sql=f"""
                SELECT c.relname || ' {privilege}' FROM pg_class c
                WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
                  AND c.relname ~ '{FULL_DML}'
                  AND NOT has_table_privilege('{role}', c.oid, '{privilege}')
                ORDER BY 1;
            """).stdout.splitlines()
        assert not missing, f"grants.sql does not cover: {sorted(set(missing))}"

        queries = cached_queries(repo, calendar_source(repo))
        assert len(queries) > 50, f"only {len(queries)} cached calendar queries matched the source"
        failures = []
        for name, query in sorted(queries.items()):
            # Session settings (SET LOCAL statement_timeout) cannot be
            # prepared and touch no table.
            if re.match(r"\s*(SET|RESET)\b", query, re.I):
                continue
            params = {int(n) for n in re.findall(r"\$(\d+)", query)}
            args = ", ".join(["NULL"] * max(params, default=0))
            execute = f"EXECUTE q({args})" if args else "EXECUTE q"
            result = as_role(f"PREPARE q AS {query};\nEXPLAIN (COSTS OFF) {execute};")
            if result.returncode:
                failures.append(f"{name}: {result.stderr.strip()}")
        assert not failures, "\n".join(failures)

        # Trigger writes EXPLAIN cannot see, and what must stay closed.
        for table, privilege in (
            ("entity_access", "DELETE"),
            ("notification", "DELETE"),
            ("workspace_queue.messages", "DELETE"),
            ("workspace_queue.dead_letters", "INSERT"),
        ):
            # The dead-letter INSERT is granted per column.
            check = "has_any_column_privilege" if privilege == "INSERT" else "has_table_privilege"
            granted = psql(sql=f"SELECT {check}('{role}', '{table}', '{privilege}');").stdout.strip()
            assert granted == "t", f"{table} {privilege} is not granted"
        for sql in (
            "INSERT INTO email_links (id) VALUES (gen_random_uuid());",
            "DELETE FROM email_links;",
            "UPDATE email_links SET macro_id = 'x';",
            "SELECT * FROM agent_session;",
            "UPDATE entity_access SET entity_id = entity_id;",
            "UPDATE team_user SET team_role = 'owner';",
            "SELECT * FROM notification;",
            "DELETE FROM \"User\";",
            "SELECT * FROM workspace_employees.account;",
            "SELECT * FROM _sqlx_migrations;",
        ):
            result = as_role(sql)
            assert result.returncode and "permission denied" in result.stderr, f"allowed: {sql}"
        print(f"PostgreSQL: {len(queries)} cached calendar queries pass with grants.sql alone.")
    finally:
        psql(sql=f"DROP OWNED BY {role}; DROP ROLE {role};")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("fixture_dsn", help="Disposable migrated loopback PostgreSQL database")
    parser.add_argument("--repository", type=Path, default=REPO)
    args = parser.parse_args()
    url = urlsplit(args.fixture_dsn)
    if url.hostname not in ("127.0.0.1", "::1") or url.path != "/calendar_test" or url.username:
        parser.error("Use a disposable loopback database named calendar_test without a DSN username; set PGUSER")
    run(args.fixture_dsn, args.repository)
