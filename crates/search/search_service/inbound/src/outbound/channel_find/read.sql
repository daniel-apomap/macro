WITH channel AS MATERIALIZED (
    SELECT c.id, c.owner_id, c.channel_type::text AS channel_type, c.created_at, c.updated_at
    FROM comms_channel_participants member
    CROSS JOIN LATERAL (
        SELECT id, owner_id, channel_type, created_at, updated_at
        FROM comms_channels WHERE id = member.channel_id OFFSET 0
    ) c
    WHERE member.user_id = $1 AND member.channel_id = $2 AND member.left_at IS NULL
), scanned AS MATERIALIZED (
    -- Read one key past the budget before any text work. Deleted and system
    -- rows count toward the budget, not the result count.
    SELECT m.*
    FROM channel c
    CROSS JOIN LATERAL (
        SELECT id, thread_id, kind, deleted_at, sender_id, created_at, updated_at
        FROM comms_messages
        WHERE parent_entity_type = 'channel' AND parent_entity_id = c.id::text
        ORDER BY created_at DESC, id DESC
        LIMIT ($7::bigint + 1)
    ) m
), scope AS MATERIALIZED (
    SELECT count(*) AS rows FROM scanned
), live AS MATERIALIZED (
    -- Same channel and active-root rule as unified channel search. A live
    -- reply under a removed root does not count. octet_length(text) reads
    -- the stored size without fetching out-of-line text.
    SELECT m.*, COALESCE(m.thread_id, m.id) AS root_id, size.bytes
    FROM scanned m
    CROSS JOIN LATERAL (
        SELECT 1 FROM comms_message_threads
        WHERE root_id = COALESCE(m.thread_id, m.id) AND deleted_at IS NULL OFFSET 0
    ) thread
    CROSS JOIN LATERAL (
        SELECT octet_length(content) AS bytes FROM comms_messages WHERE id = m.id OFFSET 0
    ) size
    WHERE (SELECT rows FROM scope) <= $7 AND m.deleted_at IS NULL AND m.kind = 'message'
      AND (m.thread_id IS NULL OR EXISTS (
          -- A named root is a point lookup. Fence it before checking the
          -- parent so stale statistics cannot pick a repeated channel scan.
          SELECT 1
          FROM (
              SELECT thread_id, deleted_at, parent_entity_type, parent_entity_id
              FROM comms_messages WHERE id = m.thread_id OFFSET 0
          ) root
          WHERE root.thread_id IS NULL AND root.deleted_at IS NULL
            AND root.parent_entity_type = 'channel' AND root.parent_entity_id = $2::uuid::text
      ))
), budget AS MATERIALIZED (
    SELECT rows, COALESCE((SELECT sum(bytes) FROM live), 0) AS bytes FROM scope
), matched AS MATERIALIZED (
    SELECT m.id, m.root_id, m.thread_id, m.sender_id, m.created_at, m.updated_at, hit.term
    FROM live m
    CROSS JOIN LATERAL (
        -- The q option treats the entire pattern as literal punctuation and
        -- text. Get the original spelling so even the insensitive excerpt
        -- uses offsets in the stored text, not its case-converted form.
        SELECT substring(content FROM
            (CASE WHEN $4::boolean THEN '(?q)' ELSE '(?iq)' END || $3::text)
        ) AS term
        FROM comms_messages
        WHERE id = m.id AND (SELECT bytes FROM budget) <= $8::bigint
        OFFSET 0
    ) hit
    WHERE hit.term IS NOT NULL
), page AS MATERIALIZED (
    -- The cap above bounds this sort. Count all matches before seeking into
    -- the page, even if the cursor is past the last current match.
    SELECT *
    FROM matched
    WHERE $5::uuid IS NULL OR (root_id, id) < ($5, $6::uuid)
    ORDER BY root_id DESC, id DESC
    LIMIT $9
), excerpts AS (
    SELECT p.*,
           substr(body.content, greatest(1, pos.at - 70), least(70, pos.at - 1)) ||
           '<macro_em>' || p.term || '</macro_em>' ||
           substr(body.content, pos.at + char_length(p.term), 70) AS excerpt
    FROM page p
    CROSS JOIN LATERAL (SELECT content FROM comms_messages WHERE id = p.id OFFSET 0) body
    CROSS JOIN LATERAL (SELECT strpos(body.content, p.term) AS at) pos
)
SELECT c.owner_id AS "owner_id!", c.channel_type AS "channel_type!",
       c.created_at AS "channel_created_at!", c.updated_at AS "channel_updated_at!",
       b.rows AS "channel_rows!", b.bytes AS "channel_bytes!",
       (b.rows > $7 OR b.bytes > $8) AS "over_limit!",
       (SELECT count(*) FROM matched) AS "total_count!",
       e.id AS "message_id?", e.thread_id AS "thread_id?", e.sender_id AS "sender_id?",
       e.created_at AS "created_at?", e.updated_at AS "updated_at?", e.excerpt AS "excerpt?"
FROM channel c CROSS JOIN budget b LEFT JOIN excerpts e ON true
ORDER BY e.root_id DESC, e.id DESC
