-- Select a bounded window before touching message bodies. Each lateral read
-- walks idx_comms_messages_parent_history, including replies. The extra row
-- says whether to resume within this set of conversations.
WITH scanned AS MATERIALIZED (
    SELECT c.id AS channel_id, c.channel_type::text AS channel_type, m.id, m.created_at
    FROM unnest($1::uuid[]) AS candidate(id)
    CROSS JOIN LATERAL (
        SELECT id, channel_type
        FROM comms_channels
        WHERE id = candidate.id AND channel_type IN ('direct_message', 'private')
        OFFSET 0
    ) AS c
    CROSS JOIN LATERAL (
        SELECT 1
        FROM comms_channel_participants
        WHERE channel_id = c.id AND user_id = $2 AND left_at IS NULL
        OFFSET 0
    ) AS p
    CROSS JOIN LATERAL (
        SELECT id, created_at
        FROM comms_messages
        WHERE parent_entity_type = 'channel' AND parent_entity_id = c.id::text
          AND (created_at, id) < (
              COALESCE(CASE WHEN c.id = $3 THEN $4::timestamptz END, 'infinity'::timestamptz),
              COALESCE($5::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
          )
        ORDER BY created_at DESC, id DESC
        LIMIT $6
    ) AS m
    ORDER BY c.id, m.created_at DESC, m.id DESC
    LIMIT $6
)
SELECT scanned.channel_id AS "channel_id!", scanned.channel_type AS "channel_type!",
       scanned.id AS "id!", scanned.created_at AS "created_at!",
       m.updated_at AS "updated_at!", m.sender_id AS "sender_id!", m.thread_id,
       CASE WHEN m.deleted_at IS NULL AND t.root_id IS NOT NULL AND t.deleted_at IS NULL
            AND strpos(CASE WHEN $8 THEN lower(m.content) ELSE m.content END, $7) > 0
            THEN substr(m.content,
                greatest(1, strpos(CASE WHEN $8 THEN lower(m.content) ELSE m.content END, $7) - 100),
                850)
       END AS excerpt
FROM scanned
CROSS JOIN LATERAL (
    SELECT updated_at, sender_id, thread_id, deleted_at, content
    FROM comms_messages WHERE id = scanned.id
    OFFSET 0
) AS m
LEFT JOIN LATERAL (
    SELECT root_id, deleted_at
    FROM comms_message_threads WHERE root_id = COALESCE(m.thread_id, scanned.id)
    OFFSET 0
) AS t ON true
ORDER BY scanned.channel_id, scanned.created_at DESC, scanned.id DESC
