-- Use the latest key per active channel before merging a fixed window.
-- A window's end does not depend on whether its messages match.
WITH memberships AS MATERIALIZED (
    -- A named channel is a point lookup even for viewers who exceed the
    -- global membership budget. Neither requested ID list grants access.
    (
        SELECT channel_id
        FROM comms_channel_participants
        WHERE cardinality($6::uuid[]) = 0 AND cardinality($7::uuid[]) = 0
          AND user_id = $1 AND left_at IS NULL
        ORDER BY channel_id
        LIMIT ($15::bigint + 1)
    )
    UNION ALL
    SELECT active.channel_id
    FROM (
        SELECT DISTINCT id
        FROM unnest(CASE WHEN cardinality($6::uuid[]) = 0 THEN $7::uuid[] ELSE $6::uuid[] END) AS ids(id)
    ) wanted
    CROSS JOIN LATERAL (
        SELECT channel_id FROM comms_channel_participants
        WHERE channel_id = wanted.id AND user_id = $1 AND left_at IS NULL
          AND (cardinality($7::uuid[]) = 0 OR channel_id = ANY($7))
        OFFSET 0
    ) active
), scope AS MATERIALIZED (
    SELECT count(*) > $15 AS too_many_channels FROM memberships
), channels AS MATERIALIZED (
    SELECT c.channel_id, c.channel_type, ARRAY(
        SELECT p.user_id
        FROM unnest($11::text[]) p(user_id)
        WHERE EXISTS (
            SELECT 1 FROM comms_channel_participants cp
            WHERE cp.channel_id = c.channel_id AND cp.user_id = p.user_id AND cp.left_at IS NULL
            OFFSET 0
        )
    ) AS participants
    FROM memberships m
    CROSS JOIN LATERAL (
        SELECT id AS channel_id, channel_type::text AS channel_type
        FROM comms_channels
        WHERE id = m.channel_id
          AND (cardinality($8::text[]) = 0 OR channel_type::text = ANY($8))
        OFFSET 0
    ) c
    WHERE NOT (SELECT too_many_channels FROM scope)
), scanned AS MATERIALIZED (
    SELECT c.*, m.id, m.created_at
    FROM channels c
    CROSS JOIN LATERAL (
        SELECT id, created_at
        FROM comms_messages
        WHERE parent_entity_type = 'channel' AND parent_entity_id = c.channel_id::text
          AND (created_at, id) < (
              COALESCE($2::timestamptz, 'infinity'), COALESCE($3::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff')
          )
          AND (created_at, id) >= (
              COALESCE($4::timestamptz, '-infinity'), COALESCE($5::uuid, '00000000-0000-0000-0000-000000000000')
          )
        ORDER BY created_at DESC, id DESC
        LIMIT $16
    ) m
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT $16
), selected AS MATERIALIZED (
    SELECT * FROM scanned ORDER BY created_at DESC, id DESC LIMIT ($16 - 1)
), matched AS MATERIALIZED (
    SELECT w.*, m.updated_at, m.sender_id, m.thread_id,
           substr(m.content, greatest(1, hit.pos - 80), 350) AS excerpt
    FROM selected w
    CROSS JOIN LATERAL (
        SELECT updated_at, sender_id, thread_id, left(content, $18) AS content
        FROM comms_messages
        WHERE id = w.id AND deleted_at IS NULL AND kind = 'message'
          AND (cardinality($19::uuid[]) = 0 OR COALESCE(thread_id, id) = ANY($19))
          AND (cardinality($20::text[]) = 0 OR sender_id = ANY($20))
        OFFSET 0
    ) m
    CROSS JOIN LATERAL (SELECT CASE WHEN $14::boolean THEN m.content ELSE lower(m.content) END AS content) folded
    CROSS JOIN LATERAL (
        SELECT min(pos) AS pos
        FROM unnest($12::text[]) term
        CROSS JOIN LATERAL (SELECT strpos(folded.content, term) AS pos) found
        HAVING bool_and(pos > 0)
    ) hit
    WHERE (cardinality($11::text[]) = 0 OR cardinality(w.participants) <> 0)
      AND NOT EXISTS (SELECT 1 FROM unnest($13::text[]) term WHERE strpos(folded.content, term) > 0)
      AND (cardinality($21::text[]) = 0 OR EXISTS (
          SELECT 1 FROM comms_entity_mentions em
          WHERE em.source_entity_type = 'message' AND em.source_entity_id = w.id::text
            AND em.entity_type = 'user' AND em.entity_id = ANY($21)
          OFFSET 0
      ))
), rooted AS MATERIALIZED (
    SELECT m.*, r.id AS root_id, r.sender_id AS root_sender, r.kind AS root_kind
    FROM matched m
    CROSS JOIN LATERAL (
        SELECT id, sender_id, kind FROM comms_messages
        WHERE id = COALESCE(m.thread_id, m.id) AND thread_id IS NULL AND deleted_at IS NULL
          AND parent_entity_type = 'channel' AND parent_entity_id = m.channel_id::text
          AND (cardinality($9::uuid[]) = 0 OR id = ANY($9))
          AND (cardinality($10::text[]) = 0 OR sender_id = ANY($10))
        OFFSET 0
    ) r
    CROSS JOIN LATERAL (
        SELECT 1 FROM comms_message_threads WHERE root_id = r.id AND deleted_at IS NULL OFFSET 0
    ) live
), participating AS MATERIALIZED (
    SELECT r.*, (cardinality($11::text[]) = 0
                OR (r.root_kind = 'message' AND r.root_sender = ANY(r.participants))
                OR EXISTS (
                    SELECT 1 FROM comms_entity_mentions em
                    WHERE em.source_entity_type = 'message' AND em.source_entity_id = r.root_id::text
                      AND em.entity_type = 'user' AND em.entity_id = ANY(r.participants)
                    OFFSET 0
                )) AS root_matches
    FROM rooted r
), visible AS MATERIALIZED (
    SELECT r.*, COALESCE(replies.exhausted AND NOT replies.matched, false) AS exhausted
    FROM participating r
    LEFT JOIN LATERAL (
        SELECT count(*) = $17 AS exhausted,
               bool_or(
                   (reply.kind = 'message' AND reply.sender_id = ANY(r.participants))
                   OR EXISTS (
                       SELECT 1 FROM comms_entity_mentions em
                       WHERE em.source_entity_type = 'message' AND em.source_entity_id = reply.id::text
                         AND em.entity_type = 'user' AND em.entity_id = ANY(r.participants)
                       OFFSET 0
                   )
               ) AS matched
        FROM (
            SELECT id, sender_id, kind
            FROM comms_messages
            WHERE NOT r.root_matches AND thread_id = r.root_id AND deleted_at IS NULL
            ORDER BY created_at DESC
            LIMIT $17
        ) reply
    ) replies ON true
    WHERE r.root_matches OR replies.matched OR replies.exhausted
)
SELECT scope.too_many_channels AS "too_many_channels!",
       last.id AS "bound_id?", last.created_at AS "bound_time?",
       (SELECT count(*) FROM scanned) = $16 AS "more!",
       v.id AS "id?", v.channel_id AS "channel_id?", v.channel_type AS "channel_type?",
       v.sender_id AS "sender_id?", v.created_at AS "created_at?", v.updated_at AS "updated_at?",
       v.thread_id AS "thread_id?", v.excerpt AS "excerpt?",
       COALESCE(v.exhausted, false) AS "participant_scope_exhausted!"
FROM scope
LEFT JOIN LATERAL (SELECT id, created_at FROM selected ORDER BY created_at, id LIMIT 1) last ON true
LEFT JOIN visible v ON true
