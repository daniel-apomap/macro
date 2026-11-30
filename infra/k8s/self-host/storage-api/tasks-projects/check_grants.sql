-- Run as the disposable DSS login with -v auth_database=<separate auth DB>.
-- This checks the Tasks/Projects profile without Database or Form grants.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT set_config('fixture.auth_database', :'auth_database', true);

DO $$
BEGIN
    IF current_database() <> 'feature_macro' OR current_user <> session_user OR EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = current_user
            AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit)
    ) OR EXISTS (
        SELECT 1 FROM pg_auth_members WHERE member = current_user::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = current_user::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_database WHERE datname = current_database() AND datdba = current_user::regrole
    ) THEN
        RAISE EXCEPTION 'Use the dedicated non-owner login on disposable feature_macro';
    END IF;

    IF NOT (
        has_column_privilege('initiative', 'name', 'INSERT')
        AND has_column_privilege('initiative', 'name', 'UPDATE')
        AND has_column_privilege('initiative_member', 'user_id', 'INSERT')
        AND has_table_privilege('initiative_member', 'DELETE')
        AND has_column_privilege('"ChannelSharePermission"', 'access_level', 'INSERT')
        AND has_table_privilege('"ChannelSharePermission"', 'DELETE')
        AND has_column_privilege('entity_properties', 'values', 'UPDATE')
        AND has_column_privilege('saved_view', 'shared_team_id', 'UPDATE')
        AND has_column_privilege('saved_view_position', 'position', 'UPDATE')
        AND has_column_privilege('saved_view_tombstone', 'id', 'INSERT')
    ) THEN
        RAISE EXCEPTION 'Missing initiative, property or saved view privileges';
    END IF;

    IF has_schema_privilege('public', 'CREATE')
        OR has_schema_privilege('workspace_sync', 'USAGE')
        OR has_database_privilege(current_setting('fixture.auth_database'), 'CONNECT')
        OR has_any_column_privilege('database_rows', 'INSERT, UPDATE')
        OR has_table_privilege('database_rows', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('database_tables', 'INSERT, UPDATE')
        OR has_table_privilege('database_tables', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('database_entities', 'INSERT, UPDATE')
        OR has_table_privilege('database_entities', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('forms', 'INSERT, UPDATE')
        OR has_table_privilege('forms', 'DELETE, TRUNCATE')
        OR has_column_privilege('forms', 'description', 'SELECT')
        OR has_any_column_privilege('form_responses', 'SELECT, INSERT, UPDATE')
        OR has_table_privilege('form_responses', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('collab_surfaces', 'INSERT')
        OR has_column_privilege('collab_surfaces', 'state', 'UPDATE')
        OR has_any_column_privilege('team_user', 'INSERT, UPDATE')
        OR has_any_column_privilege('team', 'INSERT, UPDATE')
        OR has_column_privilege('initiative', 'owner_user_id', 'UPDATE')
        OR has_column_privilege('saved_view', 'user_id', 'UPDATE')
        OR has_column_privilege('email_messages', 'body_text', 'SELECT')
    THEN
        RAISE EXCEPTION 'Tasks/Projects login has privileges outside the profile';
    END IF;
END
$$;
ROLLBACK;
