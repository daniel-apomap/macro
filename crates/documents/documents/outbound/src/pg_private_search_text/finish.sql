-- Pin the primary-key lookup before inspecting the lease deadline. Otherwise
-- an UPDATE can range over every store's pending index to finish one row.
WITH locked AS MATERIALIZED (
    SELECT document_id, lease_id, next_attempt_at
    FROM private_drive_search_text
    WHERE document_id = $1
    FOR NO KEY UPDATE SKIP LOCKED
), lease AS MATERIALIZED (
    SELECT document_id,
           EXISTS (SELECT 1 FROM private_drive_search_source(document_id, true)) AS current
    FROM locked
    WHERE lease_id = $2 AND next_attempt_at > now()
)
UPDATE private_drive_search_text p
SET lease_id = NULL,
    next_attempt_at = CASE WHEN $3::boolean AND lease.current
        THEN now() + make_interval(secs => least(900, 5 * (1 << least(p.attempt, 8)::int)))
        ELSE NULL END,
    body = CASE WHEN NOT $3 AND lease.current THEN $4::text ELSE NULL END
FROM lease
WHERE p.document_id = lease.document_id
RETURNING CASE
    WHEN p.body IS NOT NULL THEN 'indexed'
    WHEN p.next_attempt_at IS NOT NULL THEN 'retry'
    WHEN lease.current THEN 'no_text'
    ELSE 'stale'
END AS "outcome!"
