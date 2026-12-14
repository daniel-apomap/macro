-- Optional private upload search. The migration revokes EXECUTE from PUBLIC.
-- Run as the MacroDB owner: psql -X -v storage_role=<DSS login> -f search-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT SELECT, INSERT ON private_drive_file_versions TO :"storage_role";
GRANT SELECT, INSERT, UPDATE (attempt, lease_id, next_attempt_at, body)
    ON private_drive_search_text TO :"storage_role";
GRANT SELECT (id, "isAgent") ON "User" TO :"storage_role";
GRANT SELECT ("documentBomId") ON "BomPart" TO :"storage_role";
GRANT EXECUTE ON FUNCTION private_drive_search_source(text, boolean) TO :"storage_role";
COMMIT;
