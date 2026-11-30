-- Run connected as the actual DSS login, with -v auth_database=<auth database>.
\set ON_ERROR_STOP on
-- Default to the base component. Pass the installed optional components,
-- not the rights observed in the catalog: unexpected extra rights must fail.
\if :{?with_sync}
\else
    \set with_sync false
\endif
\if :{?with_passwords}
\else
    \set with_passwords false
\endif
\if :{?with_crm_records}
\else
    \set with_crm_records false
\endif
\if :{?with_crm_archive}
\else
    \set with_crm_archive false
\endif
\if :{?with_database_sharing}
\else
    \set with_database_sharing false
\endif
\if :{?with_drive_files}
\else
    \set with_drive_files false
\endif
\if :{?with_access_requests}
\else
    \set with_access_requests false
\endif
BEGIN READ ONLY;
SELECT set_config('fixture.auth_database', :'auth_database', true);
SELECT set_config('fixture.sync', :'with_sync'::boolean::text, true),
       set_config('fixture.passwords', :'with_passwords'::boolean::text, true),
       set_config('fixture.crm_records', :'with_crm_records'::boolean::text, true),
       set_config('fixture.crm_archive', :'with_crm_archive'::boolean::text, true),
       set_config('fixture.database_sharing', :'with_database_sharing'::boolean::text, true),
       set_config('fixture.drive_files', :'with_drive_files'::boolean::text, true),
       set_config('fixture.access_requests', :'with_access_requests'::boolean::text, true);

DO $$
DECLARE
    sync_enabled boolean := current_setting('fixture.sync')::boolean;
    passwords_enabled boolean := current_setting('fixture.passwords')::boolean;
    crm_records_enabled boolean := current_setting('fixture.crm_records')::boolean;
    crm_archive_enabled boolean := current_setting('fixture.crm_archive')::boolean;
    database_sharing_enabled boolean := current_setting('fixture.database_sharing')::boolean;
    drive_files_enabled boolean := current_setting('fixture.drive_files')::boolean;
    requests_enabled boolean := current_setting('fixture.access_requests')::boolean;
BEGIN
    IF requests_enabled AND NOT database_sharing_enabled THEN
        RAISE EXCEPTION 'Enable Database sharing before Database access requests';
    END IF;
    IF crm_archive_enabled AND NOT crm_records_enabled THEN
        RAISE EXCEPTION 'Enable CRM records before CRM company archive';
    END IF;
    IF current_user <> session_user OR EXISTS (
        SELECT 1 FROM pg_roles
        WHERE rolname = current_user AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit)
    ) OR EXISTS (
        SELECT 1 FROM pg_auth_members WHERE member = current_user::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = current_user::regrole
    ) OR EXISTS (
        SELECT 1 FROM pg_database WHERE datname = current_database() AND datdba = current_user::regrole
    ) THEN
        RAISE EXCEPTION 'DSS must connect as a dedicated non-owner login';
    END IF;

    IF has_schema_privilege('public', 'CREATE')
        OR NOT has_table_privilege('public.favorite', 'DELETE')
        OR has_table_privilege('public.favorite', 'TRUNCATE')
        OR has_database_privilege(current_setting('fixture.auth_database'), 'CONNECT')
        OR has_schema_privilege('workspace_auth', 'USAGE')
        OR has_any_column_privilege('team_user', 'INSERT') OR has_table_privilege('team_user', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('team', 'INSERT') OR has_table_privilege('team', 'DELETE, TRUNCATE')
        OR has_table_privilege('crm_contacts', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_contact_sources', 'INSERT, UPDATE')
        OR has_table_privilege('crm_contact_sources', 'DELETE')
        OR has_any_column_privilege('email_links', 'INSERT')
        OR has_table_privilege('email_links', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('email_messages', 'INSERT, UPDATE')
        OR has_table_privilege('email_messages', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('email_attachments', 'INSERT, UPDATE')
        OR has_table_privilege('email_attachments', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_email_consent', 'SELECT, INSERT, UPDATE')
        OR has_table_privilege('crm_email_consent', 'DELETE')
        OR has_any_column_privilege('crm_merges', 'SELECT, INSERT, UPDATE')
        OR has_table_privilege('crm_merges', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_merge_changes', 'SELECT, INSERT, UPDATE')
        OR has_table_privilege('crm_merge_changes', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_email_rule_companies', 'INSERT, UPDATE')
        OR has_table_privilege('crm_email_rule_companies', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_email_rule_contacts', 'INSERT, UPDATE')
        OR has_table_privilege('crm_email_rule_contacts', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_email_policy_previews', 'INSERT')
        OR has_table_privilege('crm_email_policy_previews', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('crm_email_policy_source_events', 'UPDATE')
        OR has_table_privilege('crm_email_policy_source_events', 'DELETE, TRUNCATE')
        OR has_any_column_privilege('database_webhooks', 'SELECT, INSERT, UPDATE')
        OR has_table_privilege('database_webhooks', 'DELETE')
        OR has_table_privilege('entity_access_request', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        OR has_table_privilege('entity_access_request_event', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    THEN
        RAISE EXCEPTION 'DSS has schema, auth, team, mailbox, consent, or request privileges outside the feature';
    END IF;

    -- Compare every effective column privilege, including inherited/table
    -- grants. Enabling a lock or lookup must not unlock the rest of its row.
    IF EXISTS (
        WITH expected(relation, privilege, allowed) AS (VALUES
            ('public.favorite'::regclass, 'SELECT', ARRAY['user_id','entity_type','entity_id','sort_order','created_at']),
            ('public.favorite'::regclass, 'INSERT', ARRAY['user_id','entity_type','entity_id','sort_order']),
            ('public.favorite'::regclass, 'UPDATE', ARRAY['sort_order','updated_at']),
            ('public.email_messages'::regclass, 'SELECT', CASE WHEN sync_enabled THEN ARRAY['id','thread_id'] ELSE '{}'::text[] END),
            ('public.email_attachments'::regclass, 'SELECT', CASE WHEN sync_enabled THEN ARRAY['id','message_id'] ELSE '{}'::text[] END),
            ('public.team_user'::regclass, 'UPDATE',
                CASE WHEN passwords_enabled OR crm_archive_enabled THEN ARRAY['seat_included'] ELSE '{}'::text[] END),
            ('public.team'::regclass, 'UPDATE',
                (CASE WHEN passwords_enabled THEN ARRAY['seat_count'] ELSE '{}'::text[] END) ||
                (CASE WHEN crm_records_enabled THEN ARRAY['language'] ELSE '{}'::text[] END)),
            ('public.crm_companies'::regclass, 'UPDATE',
                (CASE WHEN crm_records_enabled THEN ARRAY['custom_name'] ELSE '{}'::text[] END) ||
                (CASE WHEN crm_archive_enabled THEN ARRAY['hidden', 'email_sync'] ELSE '{}'::text[] END)),
            ('public.crm_contacts'::regclass, 'UPDATE',
                (CASE WHEN crm_records_enabled THEN ARRAY['name'] ELSE '{}'::text[] END) ||
                (CASE WHEN crm_archive_enabled THEN ARRAY['hidden'] ELSE '{}'::text[] END)),
            ('public.email_links'::regclass, 'UPDATE',
                CASE WHEN crm_archive_enabled THEN ARRAY['updated_at'] ELSE '{}'::text[] END),
            ('public.crm_email_policy_previews'::regclass, 'SELECT',
                CASE WHEN crm_archive_enabled THEN ARRAY['team_id', 'request_hash', 'status'] ELSE '{}'::text[] END),
            ('public.crm_email_policy_previews'::regclass, 'UPDATE',
                CASE WHEN crm_archive_enabled THEN ARRAY['status'] ELSE '{}'::text[] END),
            ('public.crm_email_rule_companies'::regclass, 'SELECT',
                CASE WHEN crm_archive_enabled THEN ARRAY['team_id', 'company_id'] ELSE '{}'::text[] END),
            ('public.crm_email_rule_contacts'::regclass, 'SELECT',
                CASE WHEN crm_archive_enabled THEN ARRAY['team_id', 'user_id', 'revision', 'contact_id'] ELSE '{}'::text[] END),
            ('public.crm_email_policy_source_events'::regclass, 'SELECT',
                CASE WHEN crm_archive_enabled THEN ARRAY['event_id'] ELSE '{}'::text[] END),
            ('public.crm_email_policy_source_events'::regclass, 'INSERT',
                CASE WHEN crm_archive_enabled THEN ARRAY['event_id', 'team_id', 'source_kind', 'source_id', 'traceparent']
                    ELSE '{}'::text[] END),
            ('public.database_entities'::regclass, 'UPDATE',
                ARRAY['updated_at'] ||
                (CASE WHEN database_sharing_enabled THEN ARRAY['share_permission_id'] ELSE '{}'::text[] END)),
            ('public."SharePermission"'::regclass, 'UPDATE',
                (CASE WHEN database_sharing_enabled OR sync_enabled
                    THEN ARRAY['team_share_access_level', 'team_share_team_id', 'team_share_revision', 'updatedAt']
                    ELSE '{}'::text[] END) ||
                (CASE WHEN sync_enabled THEN ARRAY['linkShare', 'linkShareAccessLevel'] ELSE '{}'::text[] END)),
            ('public.entity_access_request'::regclass, 'SELECT',
                CASE WHEN database_sharing_enabled OR drive_files_enabled
                    THEN ARRAY['id', 'entity_type', 'entity_id', 'requester_id', 'requested_level', 'status',
                               'revision', 'created_at', 'updated_at', 'resolved_at', 'granted_level',
                               'retry_after', 'requested_by_agent']
                    ELSE '{}'::text[]
                END),
            ('public.entity_access_request'::regclass, 'INSERT',
                CASE WHEN requests_enabled
                    THEN ARRAY['id', 'entity_type', 'entity_id', 'requester_id', 'requested_level', 'status',
                               'revision', 'created_at', 'updated_at', 'resolved_at', 'granted_level',
                               'retry_after', 'requested_by_agent']
                    ELSE '{}'::text[] END),
            ('public.entity_access_request'::regclass, 'UPDATE',
                CASE WHEN requests_enabled
                    THEN ARRAY['requested_level', 'status', 'revision', 'created_at', 'updated_at',
                               'resolved_at', 'granted_level', 'retry_after', 'requested_by_agent']
                    ELSE '{}'::text[] END),
            ('public.entity_access_request_event'::regclass, 'SELECT',
                CASE WHEN requests_enabled
                    THEN ARRAY['id', 'request_id', 'payload', 'created_at', 'available_at', 'delivered_at']
                    ELSE '{}'::text[] END),
            ('public.entity_access_request_event'::regclass, 'UPDATE',
                CASE WHEN requests_enabled THEN ARRAY['available_at', 'delivered_at']
                    ELSE '{}'::text[] END),
            ('public.entity_access_request_event'::regclass, 'INSERT',
                CASE WHEN drive_files_enabled OR requests_enabled THEN ARRAY['id', 'request_id', 'payload']
                    ELSE '{}'::text[]
                END)
        )
        SELECT 1 FROM expected e
        JOIN pg_attribute a ON a.attrelid = e.relation AND a.attnum > 0 AND NOT a.attisdropped
        WHERE has_column_privilege(e.relation, a.attnum, e.privilege) <> (a.attname::text = ANY(e.allowed))
    ) THEN
        RAISE EXCEPTION 'Mailbox lookup, team lock, or sharing privileges do not match the enabled profiles';
    END IF;

    BEGIN
        PERFORM token_hash FROM database_webhooks LIMIT 1;
        RAISE EXCEPTION 'DSS can read webhook credentials';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM body_text FROM email_messages LIMIT 0;
        RAISE EXCEPTION 'DSS can read message bodies';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END
$$;
ROLLBACK;
