-- For a new, non-owner login used by the isolated DSS reader.
-- Run in MacroDB as its owner, with psql -X -v probe_role=<role> -f <file>.
-- These are the columns read by PgProjectRepo::get_accessible_projects_for_user.
-- Do not use the existing documents writer or the Better Auth login here.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
-- Grants are additive. A fresh login can still inherit writes, schema CREATE,
-- or access to the separate auth database from PUBLIC. Do not change PUBLIC
-- or any existing service role to make this preflight pass.
SELECT set_config('workspace.probe_role', :'probe_role', true);
DO $$
DECLARE
    probe regrole := current_setting('workspace.probe_role')::regrole;
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_roles WHERE oid = probe AND
            (NOT rolcanlogin OR rolsuper OR rolbypassrls OR rolreplication OR rolcreaterole OR rolcreatedb)
    ) OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = probe)
      OR has_database_privilege(probe, 'workspace_auth', 'CONNECT')
      OR has_database_privilege(probe, current_database(), 'CREATE,TEMP')
      OR has_schema_privilege(probe, 'public', 'CREATE')
      OR EXISTS (
          SELECT 1 FROM pg_class t JOIN pg_namespace s ON s.oid = t.relnamespace
          WHERE s.nspname IN ('public', 'workspace_sync') AND t.relkind IN ('r','p','v','f')
            AND (has_table_privilege(probe, t.oid, 'DELETE,TRUNCATE,TRIGGER')
                 OR has_any_column_privilege(probe, t.oid, 'INSERT,UPDATE'))
      ) THEN
        RAISE EXCEPTION 'Storage probe role has privileges outside the qualification boundary';
    END IF;
END $$;
GRANT CONNECT ON DATABASE :"DBNAME" TO :"probe_role";
GRANT USAGE ON SCHEMA public TO :"probe_role";
GRANT SELECT (id, name, "userId", "parentId", "createdAt", "updatedAt", "deletedAt")
    ON public."Project" TO :"probe_role";
GRANT SELECT (channel_id, user_id, left_at)
    ON public.comms_channel_participants TO :"probe_role";
GRANT SELECT (team_id, user_id) ON public.team_user TO :"probe_role";
GRANT SELECT (entity_id, entity_type, source_id) ON public.entity_access TO :"probe_role";
COMMIT;
