SELECT
    page.event_id AS "event_id!",
    page.document_id AS "document_id!",
    d.name AS "document_name?"
FROM (
    SELECT event_id, document_id
    FROM workspace_sync.share_notifications
    WHERE user_id = $1 AND dismissed_at IS NULL
      AND event_id < COALESCE($2, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
    ORDER BY event_id DESC
    LIMIT $3
) AS page
LEFT JOIN public."Document" d ON d.id = page.document_id AND d."deletedAt" IS NULL
ORDER BY page.event_id DESC
