-- Limit the index walk even if every reservation in the page is locked.
WITH due AS MATERIALIZED (
    SELECT file_id
    FROM workspace_static_files.files
    WHERE NOT is_uploaded AND sha256 IS NULL
      AND source_kind IS NULL AND source_id IS NULL
      AND s3_key = 'file/' || file_id::text
      AND COALESCE(cleanup_claimed_at, created_at) < now() - interval '24 hours'
    ORDER BY COALESCE(cleanup_claimed_at, created_at), file_id
    LIMIT 32
), locked AS (
    SELECT f.file_id
    FROM workspace_static_files.files f
    JOIN due USING (file_id)
    WHERE NOT f.is_uploaded AND f.sha256 IS NULL
      AND f.source_kind IS NULL AND f.source_id IS NULL
      AND COALESCE(f.cleanup_claimed_at, f.created_at) < now() - interval '24 hours'
    FOR UPDATE OF f SKIP LOCKED
)
UPDATE workspace_static_files.files f
SET cleanup_claimed_at = now()
FROM locked
WHERE f.file_id = locked.file_id
RETURNING f.file_id
