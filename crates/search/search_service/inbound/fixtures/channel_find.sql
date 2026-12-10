-- Load after document_titles.sql. Message order deliberately differs from thread
-- order: the oldest root has the newest reply.
INSERT INTO comms_channels (id, name, channel_type, owner_id) VALUES
    ('c0000000-0000-0000-0000-000000000002', 'Private fixture', 'private', 'macro|owner@example.com'),
    ('c0000000-0000-0000-0000-000000000003', 'Empty fixture', 'private', 'macro|owner@example.com');
INSERT INTO comms_channel_participants (channel_id, user_id, role) VALUES
    ('c0000000-0000-0000-0000-000000000003', 'macro|viewer@example.com', 'member');

INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id,
                            content, kind, created_at, deleted_at)
VALUES
    ('e0000000-0000-0000-0000-000000000001', 'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|owner@example.com', 'Roadmap Plan', 'message', '2026-01-01', NULL),
    ('e0000000-0000-0000-0000-000000000002', 'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|owner@example.com', 'Older root removed', 'message', '2026-01-02', now()),
    ('e0000000-0000-0000-0000-000000000003', 'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|owner@example.com', 'Removed thread roadmap', 'message', '2026-01-03', NULL),
    ('e0000000-0000-0000-0000-000000000004', 'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|owner@example.com', 'Newer RoadMap %_ [.*]', 'message', '2026-01-04', NULL),
    ('e0000000-0000-0000-0000-000000000009', 'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|viewer@example.com', 'System roadmap', 'call_root', '2026-01-05', NULL),
    ('e0000000-0000-0000-0000-00000000000a', 'channel', 'c0000000-0000-0000-0000-000000000002',
     'macro|owner@example.com', 'Private roadmap', 'message', '2026-01-06', NULL),
    ('e0000000-0000-0000-0000-00000000000b', 'document', 'd0000000-0000-0000-0000-000000000001',
     'macro|owner@example.com', 'Document discussion roadmap', 'message', '2026-01-06', NULL);

INSERT INTO comms_messages (id, thread_id, parent_entity_type, parent_entity_id, sender_id,
                            content, created_at, deleted_at)
VALUES
    ('e0000000-0000-0000-0000-000000000005', 'e0000000-0000-0000-0000-000000000001',
     'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|viewer@example.com', 'roadmap plan', '2026-01-10', NULL),
    ('e0000000-0000-0000-0000-000000000006', 'e0000000-0000-0000-0000-000000000001',
     'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|viewer@example.com', repeat('x', 17000) || ' roadmap in the late reply', '2026-01-11', NULL),
    ('e0000000-0000-0000-0000-000000000007', 'e0000000-0000-0000-0000-000000000002',
     'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|viewer@example.com', 'Reply to a deleted root referencing the roadmap', '2026-01-12', NULL),
    ('e0000000-0000-0000-0000-000000000008', 'e0000000-0000-0000-0000-000000000001',
     'channel', 'c0000000-0000-0000-0000-000000000001',
     'macro|viewer@example.com', 'Deleted reply about the roadmap', '2026-01-13', now());

UPDATE comms_message_threads SET deleted_at = now()
WHERE root_id = 'e0000000-0000-0000-0000-000000000003';
