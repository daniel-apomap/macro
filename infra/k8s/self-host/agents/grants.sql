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

-- Public tables upstream added after the harness login was bootstrapped
-- (8d27174a725), which its agent tools read and write.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_contact_phones,
    public.email_focus_inboxes,
    public.email_thread_focus_checks,
    public.entity_access_inheritance_override,
    public.task_dependency_edges,
    public.user_agent_defaults
TO :"agents_role";
-- Creating a task binds its completion catalog (trigger on document_sub_type)
-- and completing one checks its blockers and the owner's or team's policy;
-- those triggers run as the writing login.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_company_deal_copy_pipelines,
    public.task_catalog_bindings
TO :"agents_role";
GRANT SELECT ON TABLE public.task_catalog_binding_backfill TO :"agents_role";
-- Calls: ReadCallRecord returns poll results to the call's organizer and
-- workspace admins. Agents read polls; they never ask, end or vote in them.
GRANT SELECT ON TABLE
    public.workspace_call_poll_votes,
    public.workspace_call_polls
TO :"agents_role";
GRANT SELECT ON TABLE
    public.connector_connections,
    public.connector_grants,
    public.crm_retired_company_deal_definitions
TO :"agents_role";

COMMIT;
