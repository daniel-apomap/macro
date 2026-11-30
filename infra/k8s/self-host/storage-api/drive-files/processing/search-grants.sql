-- Optional: apply after Drive Files, Sync, DSS runtime and PostgreSQL search grants.
-- Run as the MacroDB owner with psql -X -v storage_role=<DSS login>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Enable publication receipts without granting permission to queue deletions.
GRANT SELECT (document_id, user_id, file_type, document_version, sha, store_origin,
              bucket, original_version, preview_version, available_at),
      INSERT (document_id, user_id, file_type, document_version, sha, store_origin,
              bucket, original_version, preview_version)
    ON private_drive_file_versions TO :"storage_role";
GRANT SELECT (document_id, store_origin, bucket, document_version, original_version,
              preview_version, attempt, lease_id, next_attempt_at, body),
      INSERT (document_id, store_origin, bucket, document_version, original_version, preview_version),
      UPDATE (attempt, lease_id, next_attempt_at, body)
    ON private_drive_search_text TO :"storage_role";
GRANT EXECUTE ON FUNCTION private_drive_search_source(text, boolean) TO :"storage_role";
COMMIT;
