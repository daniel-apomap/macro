-- Run as the dedicated non-owner DSS login after installing all three
-- optional profiles on a disposable MacroDB.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
BEGIN
    IF current_user <> session_user OR EXISTS (
        SELECT FROM pg_roles WHERE rolname = current_user AND
            (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit)
    ) OR EXISTS (
        SELECT FROM pg_auth_members WHERE member = current_user::regrole
    ) THEN
        RAISE EXCEPTION 'Connect as the dedicated non-owner DSS login';
    END IF;
    IF NOT (
        has_column_privilege('crm_merges', 'result', 'UPDATE')
        AND has_column_privilege('crm_merge_changes', 'previous', 'INSERT')
        AND has_column_privilege('crm_company_aliases', 'company_id', 'UPDATE')
        AND has_column_privilege('crm_email_consent', 'xmin', 'SELECT')
        AND has_column_privilege('crm_email_consent', 'selected_enabled', 'UPDATE')
        AND has_table_privilege('crm_email_policy_work', 'DELETE')
        AND has_column_privilege('task_template', 'configuration', 'UPDATE')
        AND has_column_privilege('"Document"', 'appearance', 'UPDATE')
        AND has_column_privilege('forms', 'appearance', 'UPDATE')
        AND has_column_privilege('database_entities', 'appearance', 'UPDATE')
        AND has_column_privilege('activity_events', 'action_payload', 'SELECT')
        AND has_column_privilege('property_options', 'property_definition_id', 'UPDATE')
    ) THEN
        RAISE EXCEPTION 'Missing privilege for an installed pilot feature';
    END IF;
    IF has_schema_privilege('workspace_auth', 'USAGE')
        OR has_column_privilege('email_messages', 'body_text', 'SELECT')
        OR has_any_column_privilege('crm_contact_aliases', 'INSERT, UPDATE')
        OR has_any_column_privilege('crm_email_consent', 'INSERT')
        OR has_column_privilege('crm_email_consent', 'link_id', 'UPDATE')
        OR has_any_column_privilege('crm_email_policy_work', 'INSERT, UPDATE')
        OR has_any_column_privilege('crm_email_backfill_outbox', 'INSERT, UPDATE')
        OR has_any_column_privilege('crm_email_policy_previews', 'INSERT')
        OR has_column_privilege('crm_email_policy_previews', 'context_id', 'UPDATE')
        OR has_column_privilege('task_template', 'user_id', 'UPDATE')
        OR has_column_privilege('task_template', 'team_id', 'UPDATE')
        OR has_column_privilege('task_template', 'creator_id', 'UPDATE')
        OR has_table_privilege('activity_events', 'UPDATE, DELETE, TRUNCATE')
    THEN
        RAISE EXCEPTION 'An optional profile exposes mail, owner or worker writes';
    END IF;
END
$$;
ROLLBACK;
