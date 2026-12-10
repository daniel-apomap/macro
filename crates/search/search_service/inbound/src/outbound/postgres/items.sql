-- One primary window of live discovery grants and active channel memberships.
WITH requested AS MATERIALIZED (
    SELECT kind, mask, array_remove(ARRAY[
        CASE WHEN mask & 1 <> 0 THEN 'unseen'::notification_state END,
        CASE WHEN mask & 2 <> 0 THEN 'seen'::notification_state END,
        CASE WHEN mask & 4 <> 0 THEN 'done'::notification_state END
    ], NULL) AS states
    FROM unnest($4::text[], $5::smallint[]) AS r(kind, mask)
), memberships AS MATERIALIZED (
    SELECT cp.channel_id
    FROM comms_channel_participants cp
    WHERE cp.user_id = $1 AND cp.left_at IS NULL
    ORDER BY cp.channel_id
    LIMIT $7
), sources AS MATERIALIZED (
    SELECT $1::text AS id, 'user'::entity_access_source_type AS kind
    UNION ALL
    SELECT team_id::text, 'team' FROM team_user WHERE user_id = $1
    UNION ALL
    SELECT channel_id::text, 'channel' FROM memberships
), scope AS MATERIALIZED (
    SELECT count(*) > $7 AS too_many_sources,
           -- Divide the raw grant budget across source/type pairs before any
           -- index reads. Keep the full per-source window for narrow viewers.
           least($6, 16384 / greatest(1, count(*) *
               (SELECT count(*) FROM requested WHERE kind <> 'channel'))) AS per_source
    FROM sources
), grant_windows AS MATERIALIZED (
    SELECT r.kind, s.kind AS source_kind, grants.ids, grants.source_types
    FROM sources s CROSS JOIN requested r
    CROSS JOIN LATERAL (
        SELECT array_agg(g.entity_id ORDER BY g.entity_id) AS ids,
               array_agg(g.source_type ORDER BY g.entity_id) AS source_types
        FROM (
            SELECT g.entity_id, g.source_type
            FROM entity_access g
            WHERE g.source_id = s.id AND g.entity_type = r.kind
              AND g.entity_id > $2 AND g.entity_id <= $3
            ORDER BY g.entity_id
            LIMIT (SELECT per_source FROM scope)
        ) g
    ) grants
    WHERE r.kind <> 'channel' AND NOT (SELECT too_many_sources FROM scope)
), boundary AS MATERIALIZED (
    -- Stop at the earliest saturated source. Beyond it that source may have
    -- unseen ids. Limit raw grants before deduplication and the source-type
    -- check, so even grants to a different kind with the same id are bounded.
    SELECT min(ids[(SELECT per_source FROM scope)]::text COLLATE "C")::uuid AS id
    FROM grant_windows
), raw_keys AS MATERIALIZED (
    SELECT g.kind, k.id
    FROM grant_windows g CROSS JOIN LATERAL unnest(g.ids, g.source_types) AS k(id, source_type)
    WHERE k.source_type = g.source_kind
    UNION ALL
    SELECT r.kind, m.channel_id
    FROM memberships m JOIN requested r ON r.kind = 'channel'
    WHERE m.channel_id > $2 AND m.channel_id <= $3
      AND NOT (SELECT too_many_sources FROM scope)
), window_ids AS MATERIALIZED (
    SELECT DISTINCT id
    FROM raw_keys
    WHERE id <= COALESCE((SELECT id FROM boundary), $3)
    ORDER BY id
    LIMIT $6
), bounds AS MATERIALIZED (
    SELECT
        greatest(
            (SELECT max(id::text COLLATE "C")::uuid
             FROM (SELECT id FROM window_ids ORDER BY id LIMIT ($6 - 1)) kept),
            CASE WHEN (SELECT count(*) FROM window_ids) < $6 THEN (SELECT id FROM boundary) END
        ) AS through,
        ((SELECT count(*) FROM window_ids) = $6
         OR (SELECT id FROM boundary) IS NOT NULL) AS more
), keys AS MATERIALIZED (
    SELECT DISTINCT k.kind, k.id
    FROM raw_keys k JOIN window_ids w USING (id)
    WHERE k.id <= (SELECT through FROM bounds)
), item_rows AS MATERIALIZED (
    SELECT k.kind, k.id, meta.*, r.states
    FROM keys k JOIN requested r USING (kind)
    CROSS JOIN LATERAL (
        SELECT d.name, d.owner, d."projectId" AS project_id, d."fileType" AS file_type,
               d."createdAt" AT TIME ZONE 'UTC' AS created_at,
               d."updatedAt" AT TIME ZONE 'UTC' AS updated_at,
               st.sub_type, NULL::uuid AS bot_id, NULL::text AS channel_type
        FROM "Document" d
        LEFT JOIN LATERAL (
            SELECT sub_type FROM document_sub_type WHERE document_id = d.id OFFSET 0
        ) st ON true
        WHERE k.kind = 'document' AND d.id = k.id::text AND d."deletedAt" IS NULL AND d.uploaded
          AND ($8::boolean IS NULL OR $8 = EXISTS (
              SELECT 1 FROM document_email WHERE document_id = d.id OFFSET 0
          ))
        UNION ALL
        SELECT c.name, c."userId", c."projectId", NULL,
               c."createdAt" AT TIME ZONE 'UTC', c."updatedAt" AT TIME ZONE 'UTC',
               NULL, NULL, NULL
        FROM "Chat" c
        WHERE k.kind = 'chat' AND c.id = k.id::text AND c."deletedAt" IS NULL
        UNION ALL
        SELECT p.name, p."userId", p."parentId", NULL,
               p."createdAt" AT TIME ZONE 'UTC', p."updatedAt" AT TIME ZONE 'UTC',
               NULL, NULL, NULL
        FROM "Project" p
        WHERE k.kind = 'project' AND p.id = k.id::text AND p."deletedAt" IS NULL AND NOT p."uploadPending"
        UNION ALL
        SELECT a.name, a.owner_id, NULL, NULL, a.created_at, a.modified_at,
               NULL, a.bot_id, NULL
        FROM agent_session a
        WHERE k.kind = 'agent_session' AND a.id = k.id AND a.visibility <> 'hidden'
        UNION ALL
        SELECT c.name, c.owner_id, NULL, NULL, c.created_at, c.updated_at,
               NULL, NULL, c.channel_type::text
        FROM comms_channels c
        WHERE k.kind = 'channel' AND c.id = k.id AND c.name IS NOT NULL
        OFFSET 0
    ) meta
), visible AS MATERIALIZED (
    SELECT i.*, COALESCE(channel_state.exhausted AND NOT channel_state.matched, false) AS exhausted
    FROM item_rows i
    LEFT JOIN LATERAL (
        -- Channel-level notifications exclude notifications about specific
        -- threads. Check a bounded set; if inconclusive, fail rather than
        -- treating thread notes as channel activity or silently losing hits.
        SELECT count(*) = $9 AS exhausted,
               bool_or(n.secondary_event_item_type IS DISTINCT FROM 'channel_message') AS matched
        FROM (
            SELECT un.notification_id
            FROM user_notification un
            WHERE i.kind = 'channel' AND cardinality(i.states) <> 0
              AND un.user_id = $1 AND un.event_item_type = 'channel'
              AND un.event_item_id = i.id::text AND un.state = ANY(i.states)
              AND un.deleted_at IS NULL
            LIMIT $9
        ) candidate
        CROSS JOIN LATERAL (
            SELECT secondary_event_item_type FROM notification WHERE id = candidate.notification_id OFFSET 0
        ) n
    ) channel_state ON i.kind = 'channel'
    WHERE cardinality(i.states) = 0
       OR CASE WHEN i.kind = 'channel' THEN channel_state.matched OR channel_state.exhausted
          ELSE EXISTS (
              SELECT 1 FROM user_notification un
              WHERE un.user_id = $1 AND un.event_item_type = i.kind
                AND un.event_item_id = i.id::text AND un.state = ANY(i.states)
                AND un.deleted_at IS NULL
              OFFSET 0
          )
          END
)
SELECT scope.too_many_sources AS "too_many_sources!", bounds.through AS "through?", bounds.more AS "more!",
       v.id AS "id?", v.kind AS "kind?", v.name AS "name?", v.owner AS "owner?",
       v.project_id AS "project_id?", v.file_type AS "file_type?",
       v.created_at AS "created_at?", v.updated_at AS "updated_at?",
       v.sub_type AS "sub_type?: DocumentSubType", v.bot_id AS "bot_id?", v.channel_type AS "channel_type?",
       COALESCE(v.exhausted, false) AS "notification_scope_exhausted!"
FROM scope CROSS JOIN bounds LEFT JOIN visible v ON true
