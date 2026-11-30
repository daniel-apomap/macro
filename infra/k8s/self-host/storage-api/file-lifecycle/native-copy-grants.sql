-- Apply after the native room, Drive and binary copy grants. Run as MacroDB
-- owner with -v documents_role=<room runtime> -v storage_role=<DSS runtime>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The room writer can stage a seed and remove expired tickets. A duplicate
-- destination uses its unique key as a conflict target, not the prior seed.
-- DSS reads neither the table nor room bodies.
GRANT INSERT, DELETE, SELECT (ticket, expires_at, destination_document)
    ON workspace_sync.folder_copy_tickets
    TO :"documents_role";
GRANT EXECUTE ON FUNCTION workspace_sync.install_folder_copy_room(uuid, uuid, text, uuid, uuid, uuid)
    TO :"storage_role";
COMMIT;
