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
      ) OR EXISTS (
          SELECT 1
          FROM pg_namespace s
          JOIN pg_class t ON t.relnamespace = s.oid
          JOIN pg_attribute a ON a.attrelid = t.oid
          WHERE s.nspname IN ('public', 'workspace_sync')
            AND t.relkind IN ('r','p','v','m','f') AND a.attnum > 0 AND NOT a.attisdropped
            AND has_schema_privilege(probe, s.oid, 'USAGE')
            AND has_column_privilege(probe, t.oid, a.attnum, 'SELECT')
            -- Managed PostgreSQL can install the statistics extension in
            -- public. These are server statistics views, not workspace rows.
            -- Verify extension ownership as well as name; keep failing closed
            -- on unexpected readable application relations.
            AND NOT (t.relkind = 'v' AND t.relname IN ('pg_stat_statements', 'pg_stat_statements_info')
                     AND EXISTS (
                         SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid = d.refobjid
                         WHERE d.classid = 'pg_class'::regclass AND d.objid = t.oid
                           AND d.refclassid = 'pg_extension'::regclass AND d.deptype = 'e'
                           AND e.extname = 'pg_stat_statements'
                     ))
            AND NOT (s.nspname = 'public' AND CASE t.relname
                WHEN 'Project' THEN a.attname IN ('id','name','userId','parentId','createdAt','updatedAt','deletedAt')
                WHEN 'comms_channel_participants' THEN a.attname IN ('channel_id','user_id','left_at')
                WHEN 'team_user' THEN a.attname IN ('team_id','user_id')
                WHEN 'entity_access' THEN a.attname IN ('entity_id','entity_type','source_id')
                ELSE false
            END)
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
