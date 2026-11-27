-- A private search hit needs a current discovery grant. Do not use the
-- upstream cache of a viewer's team and channel source IDs for this check.
WITH hits AS (
    SELECT id, 'document'::text AS kind FROM unnest($1::uuid[]) AS document(id)
    UNION ALL
    SELECT id, 'project'::text AS kind FROM unnest($2::uuid[]) AS project(id)
)
SELECT hits.id AS "id!", hits.kind AS "kind!"
FROM hits
CROSS JOIN LATERAL (
    SELECT 1
    FROM entity_access AS grant_row
    WHERE grant_row.entity_type = hits.kind
      AND grant_row.entity_id = hits.id
      AND CASE grant_row.source_type
          WHEN 'user' THEN grant_row.source_id = $3
          WHEN 'team' THEN EXISTS (
              SELECT 1 FROM team_user AS membership
              WHERE membership.user_id = $3
                AND membership.team_id = grant_row.source_id::uuid
              OFFSET 0
          )
          WHEN 'channel' THEN EXISTS (
              SELECT 1 FROM comms_channel_participants AS participant
              WHERE participant.user_id = $3
                AND participant.channel_id = grant_row.source_id::uuid
                AND participant.left_at IS NULL
              OFFSET 0
          )
          ELSE false
      END
    LIMIT 1
) AS live_grant
WHERE CASE hits.kind
    WHEN 'document' THEN EXISTS (
        SELECT 1 FROM "Document" AS document
        WHERE document.id = hits.id::text AND document."deletedAt" IS NULL
        OFFSET 0
    )
    ELSE EXISTS (
        SELECT 1 FROM "Project" AS project
        WHERE project.id = hits.id::text
          AND project."deletedAt" IS NULL
          AND NOT project."uploadPending"
        OFFSET 0
    )
END
UNION ALL
SELECT m.id, 'channel_message'
FROM unnest($4::uuid[]) AS hit(id)
CROSS JOIN LATERAL (
    SELECT id, thread_id, deleted_at
    FROM comms_messages WHERE id = hit.id
    OFFSET 0
) AS m
CROSS JOIN LATERAL (
    SELECT 1
    FROM comms_message_threads
    WHERE root_id = COALESCE(m.thread_id, m.id) AND deleted_at IS NULL
    OFFSET 0
) AS thread
WHERE m.deleted_at IS NULL
