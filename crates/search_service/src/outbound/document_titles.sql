-- Build the discovery sources and read their grants in one primary snapshot.
-- Read up to the source cap from each index. The viewer's own source makes
-- any excess a refusal, not an arbitrary subset of the viewer's grants.
WITH sources AS MATERIALIZED (
    SELECT $1::text AS id, 'user'::entity_access_source_type AS kind
    UNION ALL
    (SELECT team_id::text, 'team' FROM team_user
     WHERE user_id = $1 ORDER BY team_id LIMIT $4)
    UNION ALL
    (SELECT channel_id::text, 'channel' FROM comms_channel_participants
     WHERE user_id = $1 AND left_at IS NULL ORDER BY channel_id LIMIT $4)
), scope AS MATERIALIZED (
    SELECT count(*) > $4 AS too_many_sources FROM sources
), grant_windows AS MATERIALIZED (
    SELECT ARRAY(
        SELECT g.entity_id
        FROM entity_access g
        WHERE g.source_id = s.id AND g.entity_type = 'document'
          AND g.entity_id > $2 AND g.source_type = s.kind
        ORDER BY g.entity_id
        LIMIT $3
    ) AS ids
    FROM sources s
    WHERE NOT (SELECT too_many_sources FROM scope)
), boundary AS MATERIALIZED (
    -- Cap raw rows before deduplication: an entity can have many inherited
    -- grants. Merge through the earliest saturated source's last id, since
    -- beyond it that source can have unseen ids.
    SELECT min(ids[$3]::text COLLATE "C")::uuid AS id FROM grant_windows
), document_window AS MATERIALIZED (
    SELECT DISTINCT grants.id
    FROM grant_windows
    CROSS JOIN LATERAL unnest(ids) AS grants(id)
    WHERE grants.id <= COALESCE((SELECT id FROM boundary), 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
    ORDER BY grants.id
    LIMIT $3
)
SELECT scope.too_many_sources AS "too_many_sources!",
       boundary.id IS NOT NULL AS "more_grants!",
       document_window.id AS "id?", doc.name AS "name?", doc.owner AS "owner?",
       doc.file_type AS "file_type?", doc.project_id AS "project_id?",
       doc.created_at AS "created_at?", doc.updated_at AS "updated_at?",
       doc.sub_type AS "sub_type?: DocumentSubType"
FROM scope CROSS JOIN boundary
LEFT JOIN document_window ON true
LEFT JOIN LATERAL (
    SELECT d.name, d.owner, d."fileType" AS file_type, d."projectId" AS project_id,
           d."createdAt" AS created_at, d."updatedAt" AS updated_at, subtype.sub_type
    FROM "Document" d
    LEFT JOIN LATERAL (
        SELECT sub_type FROM document_sub_type WHERE document_id = d.id OFFSET 0
    ) subtype ON true
    WHERE d.id = document_window.id::text AND d."deletedAt" IS NULL AND d.uploaded
      AND ($5::boolean IS NULL OR $5 = EXISTS (
          SELECT 1 FROM document_email WHERE document_id = d.id OFFSET 0
      ))
    OFFSET 0
) doc ON true
ORDER BY document_window.id
