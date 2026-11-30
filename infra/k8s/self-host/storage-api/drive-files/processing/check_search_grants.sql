-- Connect as the DSS login after applying the attachment search grants without
-- file cleanup or folder copy grants. Pass -v auth_database=<auth database>.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SELECT set_config('fixture.auth_database', :'auth_database', true);

DO $$
BEGIN
    IF current_user <> session_user OR EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = current_user
          AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit)
    ) OR EXISTS (
        SELECT 1 FROM pg_auth_members WHERE member = current_user::regrole
    ) OR has_schema_privilege('public', 'CREATE')
        OR has_database_privilege(current_setting('fixture.auth_database'), 'CONNECT')
        OR has_column_privilege('workspace_sync.rooms', 'checkpoint', 'SELECT')
        OR has_any_column_privilege('workspace_sync.updates', 'SELECT, INSERT, UPDATE')
        OR has_table_privilege('workspace_sync.updates', 'DELETE, TRUNCATE')
    THEN
        RAISE EXCEPTION 'Attachment search requires a restricted DSS login without auth or room payload access';
    END IF;

    IF EXISTS (
        WITH expected(relation, privilege, allowed) AS (VALUES
            ('private_drive_file_versions'::regclass, 'SELECT',
             ARRAY['document_id','user_id','file_type','document_version','sha','store_origin',
                   'bucket','original_version','preview_version','available_at']),
            ('private_drive_file_versions'::regclass, 'INSERT',
             ARRAY['document_id','user_id','file_type','document_version','sha','store_origin',
                   'bucket','original_version','preview_version']),
            ('private_drive_file_versions'::regclass, 'UPDATE', '{}'::text[]),
            ('private_drive_search_text'::regclass, 'SELECT',
             ARRAY['document_id','store_origin','bucket','document_version','original_version',
                   'preview_version','attempt','lease_id','next_attempt_at','body']),
            ('private_drive_search_text'::regclass, 'INSERT',
             ARRAY['document_id','store_origin','bucket','document_version','original_version','preview_version']),
            ('private_drive_search_text'::regclass, 'UPDATE', ARRAY['attempt','lease_id','next_attempt_at','body'])
        )
        SELECT 1 FROM expected e
        JOIN pg_attribute a ON a.attrelid = e.relation AND a.attnum > 0 AND NOT a.attisdropped
        WHERE has_column_privilege(e.relation, a.attnum, e.privilege) <> (a.attname::text = ANY(e.allowed))
    ) OR has_table_privilege('private_drive_file_versions', 'DELETE, TRUNCATE, TRIGGER')
        OR has_table_privilege('private_drive_search_text', 'DELETE, TRUNCATE, TRIGGER')
    THEN
        RAISE EXCEPTION 'Attachment search must not change receipt identities or perform cleanup';
    END IF;

    IF NOT has_function_privilege('private_drive_search_source(text,boolean)', 'EXECUTE') OR EXISTS (
        SELECT 1 FROM pg_proc p
        LEFT JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl ON true
        WHERE p.oid = 'private_drive_search_source(text,boolean)'::regprocedure
          AND (p.prosecdef OR (acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'))
    ) THEN
        RAISE EXCEPTION 'Attachment source proof must run as the restricted caller and not be public';
    END IF;

    -- Check the source proof itself under the restricted credentials. Use a
    -- null key so no document or receipt data is returned.
    PERFORM 1 FROM private_drive_search_source(NULL, false);
END
$$;
ROLLBACK;
