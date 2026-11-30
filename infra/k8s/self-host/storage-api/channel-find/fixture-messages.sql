-- After data-workflows/fixture-users.sql and fixture-channel.sql.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'feature_macro' THEN
        RAISE EXCEPTION 'This seed requires the disposable feature_macro database';
    END IF;
END
$$;

INSERT INTO comms_channels (id, name, channel_type, owner_id) VALUES
    ('30000000-0000-4000-8000-000000000002', 'Find row budget', 'private', 'macro|table-owner@example.test'),
    ('30000000-0000-4000-8000-000000000003', 'Find text budget', 'private', 'macro|table-owner@example.test');
INSERT INTO comms_channel_participants (channel_id, user_id, role) VALUES
    ('30000000-0000-4000-8000-000000000002', 'macro|table-owner@example.test', 'owner'),
    ('30000000-0000-4000-8000-000000000003', 'macro|table-owner@example.test', 'owner');

-- The newest messages are replies to the oldest root. Deleted and system
-- matches are present in the history but must not affect the count.
INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id, content, kind, created_at, deleted_at) VALUES
    ('e0000000-0000-4000-8000-000000000001', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'Roadmap Plan', 'message', '2026-01-01', NULL),
    ('e0000000-0000-4000-8000-000000000002', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'Deleted roadmap', 'message', '2026-01-02', now()),
    ('e0000000-0000-4000-8000-000000000003', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'New roadmap', 'message', '2026-01-03', NULL),
    ('e0000000-0000-4000-8000-000000000004', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'System roadmap', 'call_root', '2026-01-04', NULL);
INSERT INTO comms_messages (id, thread_id, parent_entity_type, parent_entity_id, sender_id, content, created_at) VALUES
    ('e0000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-000000000001', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-member@example.test', 'roadmap plan', '2026-01-05'),
    ('e0000000-0000-4000-8000-000000000006', 'e0000000-0000-4000-8000-000000000001', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-member@example.test', repeat('x', 17000) || ' roadmap in the late reply', '2026-01-06'),
    ('e0000000-0000-4000-8000-000000000007', 'e0000000-0000-4000-8000-000000000002', 'channel', '30000000-0000-4000-8000-000000000001', 'macro|table-member@example.test', 'Roadmap under a deleted root', '2026-01-07');

INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id, content)
SELECT gen_random_uuid(), 'channel', '30000000-0000-4000-8000-000000000002', 'macro|table-owner@example.test', 'roadmap'
FROM generate_series(1, 2049);
INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id, content)
VALUES (gen_random_uuid(), 'channel', '30000000-0000-4000-8000-000000000003',
        'macro|table-owner@example.test', 'roadmap' || repeat('x', 4194304));
COMMIT;
