#!/usr/bin/env python3
"""Rehearse a MacroDB release upgrade and a fresh install on private scratch PostgreSQL 18."""
import argparse
import difflib
import os
import subprocess
import tarfile
import tempfile
from pathlib import Path
from urllib.parse import urlencode

from preflight import catalog, git, migrations_dir, revision, unchanged


def export_migrations(commit, directory):
    directory.mkdir()
    with tempfile.TemporaryFile() as archive:
        subprocess.run(["git", "archive", f"{commit}:{migrations_dir(commit)}"], stdout=archive, check=True)
        archive.seek(0)
        with tarfile.open(fileobj=archive) as tar:
            for entry in tar:
                if entry.isfile() and "/" not in entry.name and entry.name.endswith(".sql"):
                    (directory / entry.name).write_bytes(tar.extractfile(entry).read())


def check_mail_search(run, commit):
    """Verify the actual query as a login with only the search column grants."""
    root = f"{commit}:crates/search/search_service"
    grants = git("show", f"{root}/self_host_search_grants.sql")
    query = git("show", f"{root}/inbound/src/outbound/postgres/mail.sql")
    command = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"]
    run(command, database="upgrade", quiet=True,
        sql="CREATE ROLE check_search LOGIN NOINHERIT;\n\\set storage_role check_search\n" + grants)
    run([*command, "-U", "check_search"], database="upgrade", quiet=True, sql=f"""
        BEGIN READ ONLY;
        SET LOCAL statement_timeout = '2s';
        PREPARE mail_search AS {query};
        EXECUTE mail_search('macro|reader@example.test', '{{}}', NULL,
            'ffffffff-ffff-ffff-ffff-ffffffffffff', NULL,
            '00000000-0000-0000-0000-000000000000', '{{}}', NULL, NULL, true, NULL,
            '%invoice%', '{{invoice}}', '{{}}', false, '{{}}', '{{}}');
        ROLLBACK;
    """)
    print("PASS: mail search runs with the search column grants.")


def check_task_writers(run, commit):
    """Use the candidate's actual grant scripts, not the operator's privileges."""
    grants = {
        "storage": "storage-api/route-all/release-grants.sql",
        "agents": "agents/grants.sql",
        "email": "mail/grants.sql",
        "documents": "web/documents-grants.sql",
    }

    def psql(sql, role="operator"):
        return run(["psql", "-XqAt", "-U", role, "-v", "ON_ERROR_STOP=1"],
                   database="upgrade", sql=sql, quiet=True)

    # Emulate an existing installation, not an owner or a fresh bootstrap
    # which already has all the tables. New trigger dependencies are closed.
    revoke = git("show", f"{commit}:infra/k8s/self-host/upgrade/revoke-public-defaults.sql")
    failures = []
    for service, path in grants.items():
        role = f"check_{service}"
        psql(f"CREATE ROLE {role} LOGIN NOINHERIT;")
        if service != "documents":
            psql(f"""
                GRANT USAGE ON SCHEMA public TO {role};
                GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role};
                REVOKE ALL ON _sqlx_migrations, task_catalog_bindings,
                    task_catalog_binding_backfill, task_dependency_edges FROM {role};
            """)
        script = git("show", f"{commit}:infra/k8s/self-host/{path}")
        script = script.replace(r"\ir ../upgrade/revoke-public-defaults.sql", revoke)
        psql(f"\\set owner_role operator\n\\set {service}_role {role}\n{script}\n")
        try:
            binding = psql("""
                BEGIN;
                SELECT document_id FROM task_catalog_bindings LIMIT 0;
                SELECT singleton FROM task_catalog_binding_backfill LIMIT 0;
                SELECT * FROM task_dependency_edges LIMIT 0;
                SELECT prevent_completing_blocked_tasks FROM team LIMIT 0;
                INSERT INTO document_sub_type (document_id, sub_type)
                VALUES ('d0000000-0000-0000-0000-000000000001', 'task');
                SET CONSTRAINTS capture_task_catalog_binding_at_commit IMMEDIATE;
                SELECT count(*) FROM task_catalog_bindings
                WHERE document_id = 'd0000000-0000-0000-0000-000000000001';
                ROLLBACK;
            """, role)
            if binding.strip() != "1":
                failures.append(f"{service}: creating a task did not bind its catalog")
        except subprocess.CalledProcessError as error:
            failures.append(f"{service}: {error.stderr.strip()}")
    if failures:
        raise ValueError("Task writer checks failed:\n" + "\n".join(failures))
    print("PASS: task catalog trigger and policy reads as storage, agents, email and documents.")


def rehearse(old, new, seed, probe, task_writers=False, mail_search=False):
    if os.geteuid() == 0:
        raise SystemExit("Run as a non-root user (initdb requirement).")
    old, new = revision(old), revision(new)
    if git("merge-base", old, new) != old:
        raise SystemExit("The proposed upgrade does not contain the old release.")
    old_files, _ = catalog(old)
    new_files, _ = catalog(new)
    unchanged(old_files, new_files, "released fork")
    if not subprocess.check_output(["postgres", "--version"], text=True).split()[2].startswith("18."):
        raise SystemExit("Use PostgreSQL 18 binaries with the pgvector extension installed.")
    with tempfile.TemporaryDirectory(prefix="macro-upgrade-") as temp:
        root = Path(temp)
        for commit, label in ((old, "old"), (new, "new")):
            export_migrations(commit, root / label)
        sock = root / "socket"
        sock.mkdir()
        # Never use the caller's database, service definition, password or role.
        env = {k: v for k, v in os.environ.items() if not k.startswith("PG") and k != "DATABASE_URL"}
        env.update(PGHOST=str(sock), PGPORT="5432", PGUSER="operator", LC_ALL="C")

        def run(command, *, database="postgres", sql=None, quiet=False):
            return subprocess.run(command, check=True, input=sql, text=True, capture_output=quiet,
                                  env={**env, "PGDATABASE": database, "DATABASE_URL":
                                       f"postgresql://operator@localhost/{database}?" + urlencode({"host": sock})}).stdout

        run(["initdb", "-D", root / "data", "-U", "operator", "-A", "trust", "--no-locale",
             "--encoding=UTF8"], quiet=True)
        with (root / "data/postgresql.conf").open("a") as f:
            f.write("\nlisten_addresses = ''\nmax_locks_per_transaction = 8192\n"
                    "shared_preload_libraries = 'pg_stat_statements'\n"
                    f"unix_socket_directories = '{str(sock).replace(chr(39), chr(39)*2)}'\n")
        run(["pg_ctl", "-D", root / "data", "-l", root / "postgres.log", "-w", "start"])
        try:
            def migrate(db, label):
                run(["sqlx", "migrate", "run", "--source", root / label], database=db, quiet=True)

            def fingerprint():
                return run(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"], database="upgrade",
                           sql="BEGIN READ ONLY;\n" + probe.read_text() + "\nROLLBACK;", quiet=True)

            run(["createdb", "upgrade"])
            run(["createdb", "fresh"])
            print(f"Installing prior release {old}", flush=True)
            migrate("upgrade", "old")
            run(["psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-f", seed], database="upgrade")
            before = fingerprint()
            if not before.strip():
                raise ValueError("Seed probe returned no data")
            print(f"Upgrading populated database to {new}", flush=True)
            migrate("upgrade", "new")
            migrate("upgrade", "new")  # verifies SQLx's applied ledger; no double application
            if fingerprint() != before:
                raise ValueError("Seeded data changed across upgrade")
            migrate("fresh", "new")
            dumps = [run(["pg_dump", "--schema-only", "--no-owner", "--restrict-key=UpgradeRehearsal"],
                         database=db, quiet=True) for db in ("upgrade", "fresh")]
            if dumps[0] != dumps[1]:
                diff = difflib.unified_diff(*[d.splitlines(True) for d in dumps],
                                            fromfile="upgraded-schema", tofile="fresh-schema")
                raise ValueError("Fresh and upgraded schemas differ:\n" + "".join(diff))
            print("PASS: seeded data survived; repeated migration and fresh schema comparison passed.")
            if task_writers:
                check_task_writers(run, new)
            if mail_search:
                check_mail_search(run, new)
        except subprocess.CalledProcessError as error:
            # The cluster only contains explicitly supplied test fixtures.
            raise SystemExit(error.stderr or str(error)) from error
        finally:
            run(["pg_ctl", "-D", root / "data", "-m", "fast", "-w", "stop"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old_release")
    parser.add_argument("candidate")
    parser.add_argument("--seed", type=Path, required=True, help="trusted synthetic old-release fixture SQL")
    parser.add_argument("--probe", type=Path, required=True, help="trusted deterministic nonempty SELECT(s)")
    parser.add_argument("--task-writers", action="store_true", help="exercise pilot grants with the bundled seed")
    parser.add_argument("--mail-search", action="store_true", help="execute mail search with only its grants")
    args = parser.parse_args()
    rehearse(args.old_release, args.candidate, args.seed, args.probe, args.task_writers, args.mail_search)
