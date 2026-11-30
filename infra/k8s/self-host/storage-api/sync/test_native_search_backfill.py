"""Run the operator page against a fresh, socket-only PostgreSQL instance."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parents[4] / "crates/macro_db_client/migrations"


class BackfillTest(unittest.TestCase):
    def test_page_progress_replay_and_room_lock(self):
        # Do not inherit an operator's PGHOSTADDR or PGSERVICE for the fixture.
        self.env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
        pg = Path(os.environ.get("PG_BINDIR") or subprocess.check_output(
            ["pg_config", "--bindir"], text=True,
        ).strip())
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "db"
            subprocess.run([pg / "initdb", "-D", db, "-U", "fixture", "--no-locale", "-A", "trust"],
                           stdout=subprocess.DEVNULL, env=self.env, check=True)
            ctl = [pg / "pg_ctl", "-D", db, "-w"]
            subprocess.run([*ctl, "-l", Path(tmp) / "postgres.log", "-o",
                            f"-p 5432 -h '' -k {tmp}", "start"], env=self.env, check=True)
            try:
                self.check_database([pg / "psql", "-XqAt", "-h", tmp, "-p", "5432",
                                     "-U", "fixture", "-d", "postgres", "-v", "ON_ERROR_STOP=1"])
            finally:
                subprocess.run([*ctl, "-m", "fast", "stop"], env=self.env, check=True)

    def check_database(self, psql):
        def sql(text):
            return subprocess.check_output(psql, input=text, text=True, env=self.env).strip()

        def page(cursor, *, check=True):
            return subprocess.run([*psql, "-U", "page_runner", "-v", f"after_id={cursor}", "-f",
                                   HERE / "enqueue_native_search_page.sql"],
                                  capture_output=True, text=True, env=self.env, check=check)

        # Only the Document metadata used by the command is present; the room
        # and queue tables (including their real foreign keys) are unmodified.
        sql('CREATE TABLE "Document" (id text PRIMARY KEY, "fileType" text, "deletedAt" timestamp);')
        for name in ("20261126142224_workspace_document_rooms", "20261126150400_workspace_document_search"):
            sql("BEGIN;\n" + (MIGRATIONS / f"{name}.sql").read_text() + "\nCOMMIT;")
        sql("""
            CREATE ROLE page_runner LOGIN;
            GRANT USAGE ON SCHEMA workspace_sync TO page_runner;
            GRANT SELECT (id, "fileType", "deletedAt"), UPDATE ("fileType") ON "Document" TO page_runner;
            GRANT SELECT (document_id, head), UPDATE (head) ON workspace_sync.rooms TO page_runner;
            GRANT SELECT (document_id, wanted), INSERT (document_id, wanted), UPDATE (wanted)
                ON workspace_sync.search_documents TO page_runner;
            INSERT INTO "Document" SELECT lpad(i::text, 3, '0'),
              CASE WHEN i <= 64 THEN 'md' WHEN i=66 THEN 'canvas' ELSE 'spreadsheet' END,
              CASE WHEN i=68 THEN now() END FROM generate_series(1,69) i;
            INSERT INTO workspace_sync.rooms (document_id, checkpoint, head)
                SELECT id, '', 5 FROM "Document" WHERE id <> '069';
            INSERT INTO workspace_sync.search_documents (document_id, wanted, indexed, lease, body)
                VALUES ('066', 4, 3, '00000000-0000-4000-8000-000000000001', 'previous'),
                       ('067', 6, 6, NULL, 'newer');
        """)
        self.assertEqual(page("").stdout.strip(), "scanned=64 enqueued=0 next_after_id=064")
        with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              text=True, env=self.env) as writer:
            try:
                writer.stdin.write("BEGIN;\nSELECT head FROM workspace_sync.rooms "
                                   "WHERE document_id='065' FOR UPDATE;\n")
                writer.stdin.flush()
                self.assertEqual(writer.stdout.readline().strip(), "5")
                blocked = page("064", check=False)
                self.assertNotEqual(blocked.returncode, 0)
                self.assertIn("lock timeout", blocked.stderr)
                self.assertNotIn("next_after_id", blocked.stdout)
                writer.stdin.write("UPDATE workspace_sync.rooms SET head=7 WHERE document_id='065';\nCOMMIT;\n")
            finally:
                writer.stdin.close()
        self.assertEqual(page("064").stdout.strip(), "scanned=4 enqueued=2 next_after_id=068")
        self.assertEqual(page("064").stdout.strip(), "scanned=4 enqueued=0 next_after_id=068")
        self.assertEqual(page("068").stdout.strip(), "scanned=0 enqueued=0 next_after_id=")
        self.assertEqual(sql("""
            SELECT document_id, wanted, indexed, lease IS NOT NULL, body
            FROM workspace_sync.search_documents ORDER BY document_id;
        """).splitlines(), ["065|7|-1|f|", "066|5|3|t|previous", "067|6|6|f|newer"])


if __name__ == "__main__":
    unittest.main()
