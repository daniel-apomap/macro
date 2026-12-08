-- Repeatable grants for the agent harness login. Preserve existing public
-- application grants, remove defaults for future objects, and grant access
-- only to the AI model policy read columns in workspace_ai. A new login's
-- initial public object grants are provisioned separately; see README.md.
--
-- Run as the role that owns the MacroDB tables and runs migrations, after the
-- migrations (including 20261130210125_workspace_ai_model_policy.sql,
-- 20261208140213_workspace_ai_default_efforts.sql and
-- 20261208155515_workspace_ai_routine_efforts.sql):
--   psql -X "$OWNER_URL" -v agents_role=pilot_agents -v owner_role=<owner> \
--     -f infra/k8s/self-host/agents/grants.sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\set service_role :agents_role
\ir ../upgrade/revoke-public-defaults.sql
GRANT CONNECT ON DATABASE :"DBNAME" TO :"agents_role";
GRANT USAGE ON SCHEMA public TO :"agents_role";

-- The models an owner or admin allowed in Settings → AI models. Read only;
-- workspace-auth's settings writer is the only role that changes them.
GRANT USAGE ON SCHEMA workspace_ai TO :"agents_role";
GRANT SELECT (singleton, allowed_models, default_model, default_efforts,
              routine_efforts)
    ON workspace_ai.model_policy TO :"agents_role";

COMMIT;
