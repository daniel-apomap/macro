-- Narrow to one due row before checking document or object identity.
WITH due AS MATERIALIZED (
    SELECT document_id
    FROM private_drive_search_text
    WHERE store_origin = $1 AND bucket = $2 AND next_attempt_at <= now()
    ORDER BY next_attempt_at, document_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
), leased AS (
    UPDATE private_drive_search_text p
    SET lease_id = gen_random_uuid(), attempt = p.attempt + 1,
        next_attempt_at = now() + interval '90 seconds'
    FROM due
    WHERE p.document_id = due.document_id
    RETURNING p.document_id, p.lease_id
)
SELECT leased.document_id AS "document_id!", leased.lease_id AS "lease_id!",
       s.user_id AS "user_id?", s.file_type AS "file_type?", s.document_version AS "document_version?",
       s.sha AS "sha?", s.object_version AS "object_version?"
FROM leased
LEFT JOIN LATERAL (
    SELECT * FROM private_drive_search_source(leased.document_id, true) OFFSET 0
) s ON true
