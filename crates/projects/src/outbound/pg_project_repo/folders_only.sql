-- Limit the recursive walk before checking for filed items. OFFSET 0 keeps
-- each probe keyed by its parent, rather than hashing a whole contents table.
WITH RECURSIVE tree AS (
    SELECT id, "parentId", name, "userId", "uploadPending", 0 AS depth
    FROM "Project"
    WHERE id = $1 AND "deletedAt" IS NULL
    UNION ALL
    SELECT child.id, child."parentId", child.name, child."userId", child."uploadPending", tree.depth + 1
    FROM tree
    CROSS JOIN LATERAL (
        SELECT id, "parentId", name, "userId", "uploadPending", "deletedAt"
        FROM "Project"
        WHERE "parentId" = tree.id
        OFFSET 0
    ) child
    WHERE child."deletedAt" IS NULL
), bounded AS MATERIALIZED (
    SELECT * FROM tree LIMIT $2
)
SELECT f.id AS "id!", f."parentId" AS parent_id, f.name AS "name!",
       f."userId" AS "owner!", f.depth AS "depth!", f."uploadPending" AS "pending!",
       EXISTS (SELECT 1 FROM "Document" d WHERE d."projectId" = f.id OFFSET 0) AS "has_documents!",
       (
           EXISTS (SELECT 1 FROM "Chat" c WHERE c."projectId" = f.id OFFSET 0)
           OR EXISTS (SELECT 1 FROM database_entities d WHERE d.project_id = f.id OFFSET 0)
           OR EXISTS (SELECT 1 FROM forms frm WHERE frm.project_id = f.id OFFSET 0)
           OR EXISTS (SELECT 1 FROM email_threads e WHERE e.project_id = f.id OFFSET 0)
           OR EXISTS (SELECT 1 FROM workspace_sync.folder_files b WHERE b.folder_id = f.id OFFSET 0)
       ) AS "has_other_items!"
FROM bounded f
