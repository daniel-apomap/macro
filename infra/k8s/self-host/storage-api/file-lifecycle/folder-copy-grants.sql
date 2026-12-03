-- Optional folder duplication. Run as the MacroDB owner:
--   psql -X -v storage_role=<DSS login> -f folder-copy-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Check for legacy folder files through their folder key only.
GRANT USAGE ON SCHEMA workspace_sync TO :"storage_role";
GRANT SELECT (folder_id) ON workspace_sync.folder_files TO :"storage_role";
COMMIT;
