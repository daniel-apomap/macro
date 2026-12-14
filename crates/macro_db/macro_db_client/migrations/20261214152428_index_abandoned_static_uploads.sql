-- no-transaction
-- Drop an INVALID index before retrying an interrupted build.
CREATE INDEX CONCURRENTLY static_file_cleanup_due
    ON workspace_static_files.files (COALESCE(cleanup_claimed_at, created_at), file_id)
    WHERE NOT is_uploaded AND sha256 IS NULL
      AND source_kind IS NULL AND source_id IS NULL
      AND s3_key = 'file/' || file_id::text;
