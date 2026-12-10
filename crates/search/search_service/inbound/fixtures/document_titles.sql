INSERT INTO macro_user (id, username, email, stripe_customer_id) VALUES
    ('a0000000-0000-0000-0000-000000000001', 'viewer', 'viewer@example.com', 'fixture-viewer'),
    ('a0000000-0000-0000-0000-000000000002', 'owner', 'owner@example.com', 'fixture-owner');
INSERT INTO "User" (id, email, macro_user_id) VALUES
    ('macro|viewer@example.com', 'viewer@example.com', 'a0000000-0000-0000-0000-000000000001'),
    ('macro|owner@example.com', 'owner@example.com', 'a0000000-0000-0000-0000-000000000002');
INSERT INTO team (id, name, owner_id) VALUES
    ('b0000000-0000-0000-0000-000000000001', 'Fixture team', 'macro|owner@example.com');
INSERT INTO team_user (user_id, team_id, team_role) VALUES
    ('macro|viewer@example.com', 'b0000000-0000-0000-0000-000000000001', 'member'),
    ('macro|owner@example.com', 'b0000000-0000-0000-0000-000000000001', 'owner');
INSERT INTO comms_channels (id, channel_type, owner_id) VALUES
    ('c0000000-0000-0000-0000-000000000001', 'private', 'macro|owner@example.com');
INSERT INTO comms_channel_participants (channel_id, role, user_id) VALUES
    ('c0000000-0000-0000-0000-000000000001', 'member', 'macro|viewer@example.com');
INSERT INTO "Project" (id, name, "userId") VALUES
    ('a1000000-0000-0000-0000-000000000001', 'Fixture folder', 'macro|owner@example.com');

INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "deletedAt", "projectId") VALUES
    ('d0000000-0000-0000-0000-000000000001', 'Roadmap owned', 'macro|viewer@example.com', 'md', true, NULL, NULL),
    ('d0000000-0000-0000-0000-000000000002', 'Roadmap direct', 'macro|owner@example.com', 'md', true, NULL, NULL),
    ('d0000000-0000-0000-0000-000000000003', 'Roadmap inherited', 'macro|owner@example.com', 'md', true, NULL, 'a1000000-0000-0000-0000-000000000001'),
    ('d0000000-0000-0000-0000-000000000004', 'Roadmap team', 'macro|owner@example.com', 'md', true, NULL, NULL),
    ('d0000000-0000-0000-0000-000000000005', 'Roadmap channel', 'macro|owner@example.com', 'md', true, NULL, NULL),
    ('d0000000-0000-0000-0000-000000000006', 'Roadmap unshared', 'macro|owner@example.com', 'md', true, NULL, NULL),
    ('d0000000-0000-0000-0000-000000000007', 'Roadmap trashed', 'macro|viewer@example.com', 'md', true, now(), NULL),
    ('d0000000-0000-0000-0000-000000000008', 'Roadmap pending', 'macro|viewer@example.com', 'md', false, NULL, NULL),
    ('d0000000-0000-0000-0000-000000000009', 'Roadmap task', 'macro|viewer@example.com', 'md', true, NULL, NULL),
    ('d0000000-0000-0000-0000-00000000000a', 'Roadmap draft', 'macro|viewer@example.com', 'pdf', true, NULL, NULL),
    ('d0000000-0000-0000-0000-00000000000b', 'Roadmap wrong source type', 'macro|owner@example.com', 'md', true, NULL, NULL);

INSERT INTO document_sub_type (document_id, sub_type) VALUES
    ('d0000000-0000-0000-0000-000000000009', 'task');

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level, granted_from_project_id) VALUES
    ('d0000000-0000-0000-0000-000000000001', 'document', 'macro|viewer@example.com', 'user', 'owner', NULL),
    ('d0000000-0000-0000-0000-000000000002', 'document', 'macro|viewer@example.com', 'user', 'view', NULL),
    ('d0000000-0000-0000-0000-000000000003', 'document', 'macro|viewer@example.com', 'user', 'view', 'a1000000-0000-0000-0000-000000000001'),
    ('d0000000-0000-0000-0000-000000000004', 'document', 'b0000000-0000-0000-0000-000000000001', 'team', 'view', NULL),
    ('d0000000-0000-0000-0000-000000000004', 'document', 'c0000000-0000-0000-0000-000000000001', 'channel', 'view', NULL),
    ('d0000000-0000-0000-0000-000000000005', 'document', 'c0000000-0000-0000-0000-000000000001', 'channel', 'comment', NULL),
    ('d0000000-0000-0000-0000-000000000006', 'document', 'macro|owner@example.com', 'user', 'owner', NULL),
    ('d0000000-0000-0000-0000-000000000007', 'document', 'macro|viewer@example.com', 'user', 'owner', NULL),
    ('d0000000-0000-0000-0000-000000000008', 'document', 'macro|viewer@example.com', 'user', 'owner', NULL),
    ('d0000000-0000-0000-0000-000000000009', 'document', 'macro|viewer@example.com', 'user', 'owner', NULL),
    ('d0000000-0000-0000-0000-00000000000a', 'document', 'macro|viewer@example.com', 'user', 'owner', NULL),
    ('d0000000-0000-0000-0000-00000000000b', 'document', 'b0000000-0000-0000-0000-000000000001', 'channel', 'view', NULL);
