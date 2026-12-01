-- Give the agent harness service's login the data access upstream's own
-- service account has: read and write MacroDB's application tables in
-- `public`, including tables later migrations create. It also reads the
-- workspace's AI model policy, and nothing else in `workspace_ai`. It gets no
-- DDL, no ownership, no TRUNCATE and nothing in the fork's private schemas
-- `workspace_auth` and `workspace_sync`. The Better Auth database is separate.
--
-- Run as the role that owns the MacroDB tables and runs migrations, after the
-- migrations (including 20261130210125_workspace_ai_model_policy.sql):
--   psql -X "$OWNER_URL" -v agents_role=pilot_agents -v owner_role=<owner> \
--     -f infra/k8s/self-host/agents/grants.sql
\set ON_ERROR_STOP on

BEGIN;

-- A login with any of these could reach the workspace_auth bootstrap or
-- write outside its grants; workspace_auth.assert_team_bootstrap_grants
-- refuses such logins too. Fail instead of granting.
SELECT 1 / (NOT (r.rolsuper OR r.rolcreaterole OR r.rolbypassrls
                 OR pg_has_role(r.oid, :'owner_role', 'MEMBER')
                 OR pg_has_role(r.oid, 'pg_read_all_data', 'MEMBER')
                 OR pg_has_role(r.oid, 'pg_write_all_data', 'MEMBER')))::integer
FROM pg_roles r WHERE r.rolname = :'agents_role';

GRANT CONNECT ON DATABASE :"DBNAME" TO :"agents_role";
GRANT USAGE ON SCHEMA public TO :"agents_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"agents_role";
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO :"agents_role";

-- Tables and sequences that later migrations create get the same access.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"agents_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO :"agents_role";

-- The models an owner or admin allowed in Settings → AI models. Read only;
-- workspace-auth's settings writer is the only role that changes them.
GRANT USAGE ON SCHEMA workspace_ai TO :"agents_role";
GRANT SELECT (singleton, allowed_models, default_model) ON workspace_ai.model_policy
    TO :"agents_role";

COMMIT;
