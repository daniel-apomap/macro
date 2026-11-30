WITH due AS (
    SELECT document_id
    FROM private_drive_file_versions
    WHERE store_origin = $1 AND bucket = $2 AND available_at <= now()
    ORDER BY available_at, document_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
)
UPDATE private_drive_file_versions v
SET available_at = now() + interval '2 minutes', attempt = v.attempt + 1
FROM due
WHERE v.document_id = due.document_id
RETURNING v.document_id, v.user_id, v.document_version, v.original_version,
          v.preview_version, v.attempt,
          EXISTS (SELECT 1 FROM "Document" d WHERE d.id = v.document_id) AS "document_present!"
