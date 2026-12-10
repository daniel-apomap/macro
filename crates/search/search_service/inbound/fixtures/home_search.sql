-- Layer on document_titles.sql. Use different modification times across
-- types, including a title/body tie and hits beyond a one-item result page.
UPDATE "Document"
SET "updatedAt" = '2026-01-01'::timestamp + make_interval(hours => right(id, 1)::int)
WHERE right(id, 1) BETWEEN '1' AND '9';
UPDATE "Project" SET name = 'Roadmap folder', "updatedAt" = '2026-01-01 12:00'
WHERE id = 'a1000000-0000-0000-0000-000000000001';
UPDATE comms_channels
SET name = 'Roadmap channel', updated_at = '2026-01-01 11:00+00'
WHERE id = 'c0000000-0000-0000-0000-000000000001';

INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "updatedAt") VALUES
    ('d0000000-0000-0000-0000-00000000000c', 'Quarterly plan', 'macro|owner@example.com', 'md', true, '2026-01-01 12:00'),
    ('d0000000-0000-0000-0000-00000000000d', 'Index still catching up', 'macro|viewer@example.com', 'md', true, '2026-01-01 15:00');

INSERT INTO workspace_sync.rooms (document_id, checkpoint, head, checkpoint_seq)
SELECT id, '\x00', 2, 2 FROM "Document" WHERE right(id, 1) IN ('6', 'c', 'd');
INSERT INTO workspace_sync.search_documents (document_id, wanted, indexed, body) VALUES
    ('d0000000-0000-0000-0000-000000000006', 2, 2, 'Private roadmap for the owner'),
    ('d0000000-0000-0000-0000-00000000000c', 2, 2, 'This roadmap lives in the body, not the title.'),
    ('d0000000-0000-0000-0000-00000000000d', 2, 1, 'This stale roadmap must not match.');

INSERT INTO "Chat" (id, name, "userId", "updatedAt") VALUES
    ('b1000000-0000-0000-0000-000000000001', 'Roadmap chat', 'macro|viewer@example.com', '2026-01-01 10:00');
INSERT INTO agent_session (id, owner_id, bot_id, name, modified_at, model, harness, workspace, for_warming, visibility) VALUES
    ('b2000000-0000-0000-0000-000000000001', 'macro|viewer@example.com', 'b3000000-0000-0000-0000-000000000001',
     'Roadmap agent', '2026-01-01 08:00+00', 'fixture-model', 'fixture-harness', 'fixture-workspace', false, 'listed'),
    ('b2000000-0000-0000-0000-000000000002', 'macro|viewer@example.com', 'b3000000-0000-0000-0000-000000000001',
     'Roadmap hidden', '2026-01-01 13:00+00', 'fixture-model', 'fixture-harness', 'fixture-workspace', false, 'hidden');
INSERT INTO comms_channels (id, name, channel_type, owner_id) VALUES
    ('c0000000-0000-0000-0000-000000000002', 'Roadmap private channel', 'private', 'macro|owner@example.com'),
    ('c0000000-0000-0000-0000-000000000003', 'Roadmap thread-only notifications', 'private', 'macro|owner@example.com');
INSERT INTO comms_channel_participants (channel_id, role, user_id) VALUES
    ('c0000000-0000-0000-0000-000000000003', 'member', 'macro|viewer@example.com'),
    ('c0000000-0000-0000-0000-000000000001', 'owner', 'macro|owner@example.com'),
    ('c0000000-0000-0000-0000-000000000002', 'owner', 'macro|owner@example.com');

-- Viewer participation comes from an authored reply or a mention. A common
-- channel membership, a deleted reply or a mention in a different channel
-- does not qualify. The deleted root also hides its otherwise live reply.
INSERT INTO comms_messages (id, sender_id, parent_entity_type, parent_entity_id,
                            content, created_at, updated_at, deleted_at)
    VALUES
        ('e0000000-0000-0000-0000-000000000001', 'macro|owner@example.com', 'channel', 'c0000000-0000-0000-0000-000000000001', 'Reply to the plan.', '2026-01-01 09:30+00', '2026-01-01 09:30+00', NULL),
        ('e0000000-0000-0000-0000-000000000002', 'macro|owner@example.com', 'channel', 'c0000000-0000-0000-0000-000000000001', 'Mentioned roadmap', '2026-01-01 06:00+00', '2026-01-01 06:00+00', NULL),
        ('e0000000-0000-0000-0000-000000000003', 'macro|owner@example.com', 'channel', 'c0000000-0000-0000-0000-000000000001', 'No-participation roadmap', '2026-01-01 16:00+00', '2026-01-01 16:00+00', NULL),
        ('e0000000-0000-0000-0000-000000000004', 'macro|owner@example.com', 'channel', 'c0000000-0000-0000-0000-000000000002', 'Other-channel roadmap', '2026-01-01 16:00+00', '2026-01-01 16:00+00', NULL),
        ('e0000000-0000-0000-0000-000000000005', 'macro|viewer@example.com', 'channel', 'c0000000-0000-0000-0000-000000000001', 'Removed root', '2026-01-01 16:00+00', '2026-01-01 16:00+00', now());

INSERT INTO comms_messages (id, thread_id, sender_id, parent_entity_type, parent_entity_id,
                            content, created_at, updated_at, deleted_at)
VALUES
    ('e0000000-0000-0000-0000-000000000011', 'e0000000-0000-0000-0000-000000000001', 'macro|owner@example.com',
     'channel', 'c0000000-0000-0000-0000-000000000001', 'This roadmap is in a reply.', '2026-01-01 10:30+00', '2026-01-01 10:30+00', NULL),
    ('e0000000-0000-0000-0000-000000000012', 'e0000000-0000-0000-0000-000000000001', 'macro|viewer@example.com',
     'channel', 'c0000000-0000-0000-0000-000000000001', 'I joined this thread.', '2026-01-01 10:31+00', '2026-01-01 10:31+00', NULL),
    ('e0000000-0000-0000-0000-000000000013', 'e0000000-0000-0000-0000-000000000003', 'macro|viewer@example.com',
     'channel', 'c0000000-0000-0000-0000-000000000001', 'Deleted participation', '2026-01-01 17:00+00', '2026-01-01 17:00+00', now()),
    ('e0000000-0000-0000-0000-000000000014', 'e0000000-0000-0000-0000-000000000005', 'macro|viewer@example.com',
     'channel', 'c0000000-0000-0000-0000-000000000001', 'Removed thread roadmap', '2026-01-01 17:00+00', '2026-01-01 17:00+00', NULL);

INSERT INTO comms_entity_mentions (id, source_entity_type, source_entity_id, entity_type, entity_id)
VALUES
    ('e0000000-0000-0000-0000-000000000021', 'message', 'e0000000-0000-0000-0000-000000000002', 'user', 'macro|viewer@example.com'),
    ('e0000000-0000-0000-0000-000000000022', 'message', 'e0000000-0000-0000-0000-000000000004', 'user', 'macro|viewer@example.com');

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level) VALUES
    ('a1000000-0000-0000-0000-000000000001', 'project', 'macro|viewer@example.com', 'user', 'view'),
    ('b1000000-0000-0000-0000-000000000001', 'chat', 'macro|viewer@example.com', 'user', 'owner'),
    ('b2000000-0000-0000-0000-000000000001', 'agent_session', 'macro|viewer@example.com', 'user', 'owner'),
    ('b2000000-0000-0000-0000-000000000002', 'agent_session', 'macro|viewer@example.com', 'user', 'owner'),
    ('d0000000-0000-0000-0000-00000000000c', 'document', 'macro|viewer@example.com', 'user', 'view'),
    ('d0000000-0000-0000-0000-00000000000d', 'document', 'macro|viewer@example.com', 'user', 'owner');

-- Include notifications that are done, soft-deleted, for a different user,
-- attached to inaccessible items, or about a channel's thread only.
WITH notifications AS (
    INSERT INTO notification (id, event_item_type, event_item_id, notification_event_type,
                              service_sender, secondary_event_item_id, secondary_event_item_type)
    SELECT ('f0000000-0000-0000-0000-0000000000' || position)::uuid, item_type, item_id,
           'fixture', 'fixture', secondary_id,
           CASE WHEN secondary_id IS NOT NULL THEN 'channel_message' END
    FROM (VALUES
        ('01', 'document', 'd0000000-0000-0000-0000-000000000001', NULL),
        ('02', 'document', 'd0000000-0000-0000-0000-000000000002', NULL),
        ('03', 'document', 'd0000000-0000-0000-0000-000000000003', NULL),
        ('04', 'document', 'd0000000-0000-0000-0000-000000000004', NULL),
        ('05', 'document', 'd0000000-0000-0000-0000-000000000005', NULL),
        ('06', 'document', 'd0000000-0000-0000-0000-000000000006', NULL),
        ('07', 'document', 'd0000000-0000-0000-0000-000000000007', NULL),
        ('08', 'document', 'd0000000-0000-0000-0000-000000000008', NULL),
        ('09', 'document', 'd0000000-0000-0000-0000-000000000009', NULL),
        ('0a', 'document', 'd0000000-0000-0000-0000-00000000000a', NULL),
        ('0b', 'document', 'd0000000-0000-0000-0000-00000000000a', NULL),
        ('0c', 'document', 'd0000000-0000-0000-0000-00000000000c', NULL),
        ('0d', 'document', 'd0000000-0000-0000-0000-00000000000d', NULL),
        ('10', 'project', 'a1000000-0000-0000-0000-000000000001', NULL),
        ('11', 'chat', 'b1000000-0000-0000-0000-000000000001', NULL),
        ('12', 'channel', 'c0000000-0000-0000-0000-000000000001', NULL),
        ('13', 'channel', 'c0000000-0000-0000-0000-000000000002', NULL),
        ('14', 'channel', 'c0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001'),
        ('15', 'document', 'd0000000-0000-0000-0000-000000000006', NULL)
    ) AS fixture(position, item_type, item_id, secondary_id)
    RETURNING id, event_item_type, event_item_id, notification_event_type
)
INSERT INTO user_notification (user_id, notification_id, event_item_type, event_item_id,
                               notification_event_type, state, deleted_at)
SELECT CASE WHEN right(id::text, 2) = '15' THEN 'macro|owner@example.com' ELSE 'macro|viewer@example.com' END,
       id, event_item_type, event_item_id, notification_event_type,
       CASE right(id::text, 2)
           WHEN '02' THEN 'seen' WHEN '09' THEN 'seen' WHEN '12' THEN 'seen'
           WHEN '0a' THEN 'done' ELSE 'unseen'
       END::notification_state,
       CASE WHEN right(id::text, 2) = '0b' THEN now() END
FROM notifications;
