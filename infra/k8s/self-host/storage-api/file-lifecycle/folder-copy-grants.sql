-- Optional only. Apply after runtime/grants.sql as the MacroDB owner:
-- psql -X -v storage_role=... -f folder-copy-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Check for otherwise uncopied content through its folder key only.
GRANT SELECT (project_id) ON database_entities, forms, email_threads TO :"storage_role";
GRANT USAGE ON SCHEMA workspace_sync TO :"storage_role";
GRANT SELECT (folder_id) ON workspace_sync.folder_files TO :"storage_role";
COMMIT;
