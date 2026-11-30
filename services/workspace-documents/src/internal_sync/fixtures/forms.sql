INSERT INTO databases (id) VALUES ('018f0000-0000-7000-8000-000000000021');

INSERT INTO database_tables (id, database_id, name, position) VALUES
    ('018f0000-0000-7000-8000-000000000022', '018f0000-0000-7000-8000-000000000021', 'New', 'a'),
    ('018f0000-0000-7000-8000-000000000023', '018f0000-0000-7000-8000-000000000021', 'Hosted', 'b');

INSERT INTO forms (id, database_id, table_id, name, owner_id, layout_draft_enabled, audience) VALUES
    ('018f0000-0000-7000-8000-000000000024', '018f0000-0000-7000-8000-000000000021',
     '018f0000-0000-7000-8000-000000000022', 'New form', 'macro|owner@example.com', false, 'public'),
    ('018f0000-0000-7000-8000-000000000025', '018f0000-0000-7000-8000-000000000021',
     '018f0000-0000-7000-8000-000000000023', 'Hosted form', 'macro|owner@example.com', true, 'members');

INSERT INTO collab_surfaces (id, parent_entity_type, parent_entity_id, state) VALUES
    ('018f0000-0000-7000-8000-000000000024', 'form', '018f0000-0000-7000-8000-000000000024', 'pending'),
    ('018f0000-0000-7000-8000-000000000025', 'form', '018f0000-0000-7000-8000-000000000025', 'ready');

INSERT INTO comms_channels (id, name, channel_type, owner_id)
VALUES ('018f0000-0000-7000-8000-000000000026', 'Editors', 'private', 'macro|owner@example.com');

INSERT INTO comms_channel_participants (channel_id, user_id, role) VALUES
    ('018f0000-0000-7000-8000-000000000026', 'macro|owner@example.com', 'owner'),
    ('018f0000-0000-7000-8000-000000000026', 'macro|reader@example.com', 'member');

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level) VALUES
    ('018f0000-0000-7000-8000-000000000024', 'form', 'macro|owner@example.com', 'user', 'owner'),
    ('018f0000-0000-7000-8000-000000000024', 'form', '018f0000-0000-7000-8000-000000000026', 'channel', 'view');
