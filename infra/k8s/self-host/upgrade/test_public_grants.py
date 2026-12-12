"""Exercise the actual operator grants in a disposable, socket-only PostgreSQL."""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


UPGRADE = Path(__file__).resolve().parent
SELF_HOST = UPGRADE.parent
MIGRATIONS = SELF_HOST.parents[2] / "crates/macro_db/macro_db_client/migrations"
TOOLS = ("initdb", "pg_ctl", "createdb", "psql")
ROLE_SCRIPTS = {
    "dss": ("storage_role", SELF_HOST / "storage-api/route-all/grants.sql"),
    "agents": ("agents_role", SELF_HOST / "agents/grants.sql"),
}


@unittest.skipUnless(os.geteuid() != 0 and all(shutil.which(tool) for tool in TOOLS),
                     "requires local PostgreSQL binaries and a non-root user")
class PublicGrants(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(cls.enterClassContext(tempfile.TemporaryDirectory(prefix="macro-acl-")))
        cls.data = root / "pg"
        cls.env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
        cls.env.update(PGHOST=str(root), PGPORT="5432", PGUSER="migration_owner")
        cls.run_pg(["initdb", "-D", cls.data, "-A", "trust", "-U", "fixture_admin", "--no-locale"])
        cls.run_pg(["pg_ctl", "-D", cls.data, "-l", root / "pg.log", "-w", "start",
                    "-o", f"-c listen_addresses='' -c unix_socket_directories='{root}'"])
        cls.addClassCleanup(cls.run_pg, ["pg_ctl", "-D", cls.data, "-m", "fast", "-w", "stop"])
        cls.run_pg(["psql", "-Xq", "-d", "postgres", "-U", "fixture_admin", "-v", "ON_ERROR_STOP=1"], sql="""
            CREATE ROLE migration_owner LOGIN;
            CREATE ROLE dss LOGIN NOINHERIT;
            CREATE ROLE agents LOGIN NOINHERIT;
            CREATE ROLE fresh LOGIN NOINHERIT;
            CREATE ROLE "Mixed Runtime" LOGIN NOINHERIT;
            CREATE DATABASE better_auth;
            REVOKE CONNECT ON DATABASE better_auth FROM PUBLIC;
        """)

    @classmethod
    def run_pg(cls, args, *, sql=None, check=True):
        return subprocess.run(args, env=cls.env, input=sql, text=True, capture_output=True,
                              check=check, timeout=30)

    def setUp(self):
        self.db = self._testMethodName
        self.run_pg(["createdb", "-U", "fixture_admin", "-O", "migration_owner", self.db])
        self.psql("""
            CREATE SEQUENCE used_id_seq;
            CREATE TABLE used_record (id bigint PRIMARY KEY DEFAULT nextval('used_id_seq'), value text);
            CREATE TABLE _sqlx_migrations (version bigint PRIMARY KEY);
            CREATE SCHEMA workspace_ai;
            CREATE TABLE workspace_ai.model_policy (
                singleton boolean PRIMARY KEY, allowed_models text[],
                default_model text, updated_by uuid, default_efforts jsonb,
                routine_efforts jsonb
            );
            INSERT INTO workspace_ai.model_policy
                VALUES (true, ARRAY['model'], 'model', NULL, '{}', '{}');
            CREATE SCHEMA workspace_auth;
            CREATE TABLE workspace_auth.private_record (id bigint);
            CREATE TABLE crm_contact_phones ();
            CREATE TABLE email_focus_inboxes ();
            CREATE TABLE email_thread_focus_checks ();
            CREATE TABLE entity_access_inheritance_override ();
            CREATE TABLE task_dependency_edges ();
            CREATE TABLE user_agent_defaults ();
            CREATE TABLE crm_company_deal_copy_pipelines ();
            CREATE TABLE task_catalog_bindings ();
            CREATE TABLE task_catalog_binding_backfill ();
            CREATE TABLE connector_connections ();
            CREATE TABLE connector_grants ();
            CREATE TABLE crm_retired_company_deal_definitions ();
        """)

    def psql(self, sql=None, *, args=(), role="migration_owner", check=True):
        return self.run_pg(["psql", "-XqAt", "-P", "pager=off", "-d", self.db, "-U", role,
                            "-v", "ON_ERROR_STOP=1", *args], sql=sql, check=check)

    def grants(self, role, *, check=True):
        var, script = ROLE_SCRIPTS[role]
        return self.psql(args=("-v", f"{var}={role}", "-v", "owner_role=migration_owner", "-f", script),
                         check=check)

    def bootstrap(self, *, check=True):
        return self.psql(args=("-v", "service_role=fresh", "-v", "owner_role=migration_owner",
                               "-f", UPGRADE / "bootstrap-public-compatibility.sql"), check=check)

    def test_upgrades_keep_current_grants_but_future_objects_stay_closed_after_reapply(self):
        self.psql("""
            -- The grants installed before the cleanup.
            GRANT USAGE ON SCHEMA public TO dss, agents;
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dss, agents;
            GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO dss, agents;
            ALTER DEFAULT PRIVILEGES IN SCHEMA public
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dss, agents;
            ALTER DEFAULT PRIVILEGES IN SCHEMA public
                GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO dss, agents;
            CREATE TABLE previously_migrated (id bigint);
        """)
        for role in ROLE_SCRIPTS:
            self.grants(role)
        self.psql("CREATE TABLE new_feature (id bigint); CREATE SEQUENCE new_feature_id_seq;")
        for role in ROLE_SCRIPTS:
            with self.subTest(role=role):
                self.grants(role)
                self.psql("INSERT INTO used_record (value) VALUES ('preserved'); "
                          "UPDATE used_record SET value = 'updated'; "
                          "DELETE FROM used_record; INSERT INTO previously_migrated VALUES (1);", role=role)
                for sql in (
                    "SELECT * FROM new_feature",
                    "SELECT nextval('new_feature_id_seq')",
                    "TRUNCATE used_record",
                    "SELECT * FROM _sqlx_migrations",
                    "CREATE TABLE unexpected (id bigint)",
                    "SELECT * FROM workspace_auth.private_record",
                ):
                    denied = self.psql(sql, role=role, check=False)
                    self.assertNotEqual(denied.returncode, 0, sql)
                    self.assertIn("permission denied", denied.stderr)
                denied = self.run_pg(["psql", "-Xq", "-d", "better_auth", "-U", role], check=False)
                self.assertIn("permission denied", denied.stderr)

        model = self.psql(
            "SELECT default_model, default_efforts, routine_efforts FROM workspace_ai.model_policy",
            role="agents",
        )
        self.assertEqual(model.stdout.strip(), "model|{}|{}")
        for sql in ("SELECT updated_by FROM workspace_ai.model_policy",
                    "UPDATE workspace_ai.model_policy SET default_model = 'changed'"):
            self.assertIn("permission denied", self.psql(sql, role="agents", check=False).stderr)
        self.assertIn("permission denied", self.psql(
            "SELECT default_model FROM workspace_ai.model_policy", role="dss", check=False,
        ).stderr)

        self.psql("GRANT SELECT ON new_feature TO dss")
        self.psql("SELECT * FROM new_feature", role="dss")
        self.assertIn("permission denied", self.psql("SELECT * FROM new_feature", role="agents",
                                                    check=False).stderr)

    def test_bootstrap_grants_current_owner_objects_not_new_ones_and_cannot_reapply(self):
        self.psql("GRANT USAGE ON SCHEMA public TO fresh;")
        self.psql("CREATE TABLE other_owner (id int);", role="fixture_admin")
        self.bootstrap()
        self.psql("INSERT INTO used_record (value) VALUES ('works')", role="fresh")
        self.psql("CREATE TABLE added_later (id int)")
        refused = self.bootstrap(check=False)
        self.assertIn("already has public object grants", refused.stdout)
        self.assertNotEqual(refused.returncode, 0)
        for table in ("added_later", "_sqlx_migrations", "other_owner"):
            denied = self.psql(f"SELECT * FROM {table}", role="fresh", check=False)
            self.assertIn("permission denied", denied.stderr)

    def test_other_defaults_are_reported_instead_of_silently_ignored(self):
        self.psql("ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO dss;")
        refused = self.grants("dss", check=False)
        self.assertIn("Unexpected global, public or other-owner default ACL", refused.stdout)
        self.assertNotEqual(refused.returncode, 0)
        self.psql("ALTER DEFAULT PRIVILEGES REVOKE SELECT ON TABLES FROM dss;")
        self.grants("dss")
        self.psql("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC",
                  role="fixture_admin")
        refused = self.grants("dss", check=False)
        self.assertIn("Unexpected global, public or other-owner default ACL", refused.stdout)
        self.assertNotEqual(refused.returncode, 0)

    def test_existing_public_ledger_access_stops_the_grant_run(self):
        self.psql("GRANT SELECT (version) ON _sqlx_migrations TO PUBLIC")
        refused = self.grants("dss", check=False)
        self.assertIn("Runtime access to the migration ledger remains", refused.stdout)
        self.assertNotEqual(refused.returncode, 0)
        self.psql("REVOKE SELECT (version) ON _sqlx_migrations FROM PUBLIC")
        self.grants("dss")

    def test_service_role_matches_a_quoted_login_exactly(self):
        self.psql('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "Mixed Runtime"')
        self.psql(args=("-v", "storage_role=Mixed Runtime", "-v", "owner_role=migration_owner",
                        "-f", ROLE_SCRIPTS["dss"][1]))
        self.psql("CREATE TABLE added_later (id int)")
        denied = self.psql("SELECT * FROM added_later", role="Mixed Runtime", check=False)
        self.assertIn("permission denied", denied.stderr)

    def test_agent_owner_grants_without_temp_when_the_projection_is_off(self):
        self.psql("""
            REVOKE TEMPORARY ON DATABASE :"DBNAME" FROM PUBLIC;
            CREATE TYPE "AccessLevel" AS ENUM ('owner');
            CREATE TABLE "Document" (id text PRIMARY KEY, "updatedAt" timestamp, "deletedAt" timestamp);
            CREATE TABLE "Chat" (LIKE "Document" INCLUDING ALL);
            CREATE TABLE "Project" (LIKE "Document" INCLUDING ALL);
            CREATE TABLE document_sub_type (document_id text, sub_type text);
        """)
        for migration in (
            "20260331152752_add_entity_access_table.sql",
            "20261118161741_source_items.sql",
            "20261118162031_source_items_enable.sql",
        ):
            self.psql(args=("--single-transaction", "-f", MIGRATIONS / migration))
        self.psql("""
            GRANT SELECT, INSERT, UPDATE ON entity_access TO agents;
            GRANT USAGE ON SEQUENCE entity_access_id_seq TO agents;
            SELECT source_items_mark_backfilled(maintained_since) FROM source_items_control;
        """)
        self.assertEqual(self.psql("SELECT source_items_exact()").stdout.strip(), "t")

        grant = """
            INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
            VALUES ('00000000-0000-4000-8000-000000000001', 'agent_session', 'fixture_owner', 'user', 'owner')
            ON CONFLICT (entity_id, entity_type, source_id, source_type)
            WHERE granted_from_project_id IS NULL
            DO UPDATE SET access_level = EXCLUDED.access_level, updated_at = NOW()
            WHERE entity_access.access_level != 'owner';
        """
        denied = self.psql(grant, role="agents", check=False)
        self.assertNotEqual(denied.returncode, 0)
        self.assertIn("permission denied to create temporary tables", denied.stderr)

        for _ in range(2):
            self.psql(args=("-f", UPGRADE / "disable-source-items.sql"))
            self.psql(grant, role="agents")
        status = self.psql("SELECT source_items_enabled_triggers(), source_items_exact()")
        self.assertEqual(status.stdout.strip(), "0|f")
        self.assertEqual(self.psql("SELECT count(*) FROM entity_access").stdout.strip(), "1")
        still_denied = self.psql("CREATE TEMP TABLE scratch (id int)", role="agents", check=False)
        self.assertNotEqual(still_denied.returncode, 0)
        self.assertIn("permission denied to create temporary tables", still_denied.stderr)
