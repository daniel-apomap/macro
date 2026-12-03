-- Optional attachment search. The migration revokes EXECUTE from PUBLIC.
-- Run as the MacroDB owner: psql -X -v storage_role=<DSS login> -f search-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT EXECUTE ON FUNCTION private_drive_search_source(text, boolean) TO :"storage_role";
COMMIT;
