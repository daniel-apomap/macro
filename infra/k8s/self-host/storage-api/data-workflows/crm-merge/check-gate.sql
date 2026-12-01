-- Connect as the actual restricted DSS login on the disposable database.
-- Pass -v expected=true or -v expected=false (including after Reset).
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT set_config('fixture.merge_enabled', :'expected', true);
DO $$
DECLARE
    expected boolean := current_setting('fixture.merge_enabled')::boolean;
    flag_table oid;
BEGIN
    IF current_user <> session_user OR EXISTS (
        SELECT FROM pg_roles WHERE rolname = current_user AND (
            rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit
        )
    ) OR EXISTS (
        SELECT FROM pg_auth_members WHERE member = current_user::regrole
    ) THEN
        RAISE EXCEPTION 'Connect as the dedicated non-owner DSS login';
    END IF;
    -- Check the table ACL by OID without first using the private schema.
    SELECT oid INTO STRICT flag_table
    FROM pg_class
    WHERE relnamespace = 'workspace_auth'::regnamespace AND relname = 'feature_flags';
    IF has_schema_privilege('workspace_auth', 'USAGE')
        OR has_any_column_privilege(flag_table, 'SELECT, INSERT, UPDATE')
        OR has_table_privilege(flag_table, 'DELETE, TRUNCATE')
        OR has_schema_privilege('workspace_crm', 'CREATE')
        OR has_any_column_privilege('workspace_crm.merge_gate', 'INSERT, UPDATE')
        OR has_table_privilege('workspace_crm.merge_gate', 'DELETE, TRUNCATE')
    THEN
        RAISE EXCEPTION 'DSS can reach the private Settings schema or write the merge gate';
    END IF;
    IF COALESCE((SELECT enabled FROM workspace_crm.merge_gate), false) <> expected THEN
        RAISE EXCEPTION 'DSS did not see the expected merge flag';
    END IF;
END;
$$;
ROLLBACK;
