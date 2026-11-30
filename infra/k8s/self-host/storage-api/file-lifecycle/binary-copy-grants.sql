-- Optional. Apply after folder-copy-grants.sql and file-deletion-grants.sql.
-- Run as the MacroDB owner with psql -X -v storage_role=<DSS runtime role>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Reserve IDs in the existing sequences before any object is written; then
-- insert the reserved ID as part of the atomic publication transaction.
GRANT INSERT (id) ON "DocumentInstance", "DocumentBom" TO :"storage_role";
GRANT SELECT, INSERT (copy_id, object_key, store_origin, bucket, available_at),
      UPDATE (version_id, available_at, attempt), DELETE
    ON private_drive_copy_objects TO :"storage_role";
COMMIT;
