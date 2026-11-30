-- Follow a bounded, owned path from the note's actual folder to the signed root.
WITH RECURSIVE path AS (
    SELECT id, "parentId", 0 AS depth
    FROM "Project"
    WHERE id = $3 AND "userId" = $2 AND "deletedAt" IS NULL AND NOT "uploadPending"
    UNION ALL
    SELECT p.id, p."parentId", path.depth + 1
    FROM path
    CROSS JOIN LATERAL (
        SELECT id, "parentId"
        FROM "Project"
        WHERE id = path."parentId" AND "userId" = $2
          AND "deletedAt" IS NULL AND NOT "uploadPending"
        OFFSET 0
    ) p
    WHERE path.id <> $4 AND path.depth < 100
)
SELECT (
    EXISTS (SELECT 1 FROM path WHERE id = $4)
    AND EXISTS (
        SELECT 1 FROM "Document" d
        WHERE d.id = $1 AND d.owner = $2 AND d."projectId" = $3
          AND d."fileType" = 'md' AND d."deletedAt" IS NULL AND d.uploaded
          AND d."contentState" = 'ready' AND d."contentLocation" = 'sync_service'
          AND NOT EXISTS (SELECT 1 FROM document_sub_type s WHERE s.document_id = d.id)
    )
    AND NOT EXISTS (SELECT 1 FROM workspace_sync.media m WHERE m.document_id = $1)
    AND NOT EXISTS (SELECT 1 FROM "Document" d WHERE d.id = $5)
) AS "eligible!"
