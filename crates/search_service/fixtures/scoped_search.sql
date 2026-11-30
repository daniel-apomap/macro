-- Load after document_titles.sql. Each wrong match holds the same search word.
INSERT INTO "Project" (id, name, "userId", "parentId", "updatedAt") VALUES
    ('a1000000-0000-0000-0000-000000000002', 'Roadmap subfolder', 'macro|owner@example.com',
     'a1000000-0000-0000-0000-000000000001', '2026-01-03');
UPDATE "Project" SET name = 'Roadmap folder', "updatedAt" = '2026-01-01'
WHERE id = 'a1000000-0000-0000-0000-000000000001';
INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "projectId", "updatedAt") VALUES
    ('d0000000-0000-0000-0000-000000000010', 'Roadmap image', 'macro|owner@example.com',
     'png', true, 'a1000000-0000-0000-0000-000000000001', '2026-01-04'),
    ('d0000000-0000-0000-0000-000000000011', 'Roadmap unshared image', 'macro|owner@example.com',
     'png', true, 'a1000000-0000-0000-0000-000000000001', '2026-01-05'),
    ('d0000000-0000-0000-0000-000000000012', 'Roadmap nested image', 'macro|owner@example.com',
     'png', true, 'a1000000-0000-0000-0000-000000000002', '2026-01-06'),
    ('d0000000-0000-0000-0000-000000000013', 'Roadmap shared task', 'macro|owner@example.com',
     'md', true, NULL, '2026-01-07'),
    ('d0000000-0000-0000-0000-000000000014', 'Roadmap other assignee', 'macro|owner@example.com',
     'md', true, NULL, '2026-01-08'),
    ('d0000000-0000-0000-0000-000000000015', 'Roadmap private task', 'macro|owner@example.com',
     'md', true, NULL, '2026-01-09');
UPDATE "Document" SET "updatedAt" = '2026-01-02'
WHERE id IN ('d0000000-0000-0000-0000-000000000009', 'd0000000-0000-0000-0000-000000000003');
UPDATE "Document" SET name = 'Folder note' WHERE id = 'd0000000-0000-0000-0000-000000000003';
INSERT INTO workspace_sync.rooms (document_id, checkpoint, head, checkpoint_seq)
VALUES ('d0000000-0000-0000-0000-000000000003', '\x00', 1, 1);
INSERT INTO workspace_sync.search_documents (document_id, wanted, indexed, body)
VALUES ('d0000000-0000-0000-0000-000000000003', 1, 1, 'A roadmap in the shared folder.');
INSERT INTO document_sub_type (document_id, sub_type) VALUES
    ('d0000000-0000-0000-0000-000000000013', 'task'),
    ('d0000000-0000-0000-0000-000000000014', 'task'),
    ('d0000000-0000-0000-0000-000000000015', 'task');
INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level, granted_from_project_id) VALUES
    ('a1000000-0000-0000-0000-000000000001', 'project', 'macro|viewer@example.com', 'user', 'view', NULL),
    ('a1000000-0000-0000-0000-000000000002', 'project', 'macro|viewer@example.com', 'user', 'view', 'a1000000-0000-0000-0000-000000000001'),
    ('d0000000-0000-0000-0000-000000000010', 'document', 'macro|viewer@example.com', 'user', 'view', 'a1000000-0000-0000-0000-000000000001'),
    ('d0000000-0000-0000-0000-000000000012', 'document', 'macro|viewer@example.com', 'user', 'view', 'a1000000-0000-0000-0000-000000000001'),
    ('d0000000-0000-0000-0000-000000000013', 'document', 'macro|viewer@example.com', 'user', 'view', NULL),
    ('d0000000-0000-0000-0000-000000000014', 'document', 'macro|viewer@example.com', 'user', 'view', NULL);
INSERT INTO property_definitions (id, user_id, display_name, data_type, is_multi_select) VALUES
    ('ba000000-0000-0000-0000-000000000001', 'macro|viewer@example.com', 'Fixture tags', 'TAG', true),
    ('ba000000-0000-0000-0000-000000000002', 'macro|owner@example.com', 'Fixture tags', 'TAG', true);
INSERT INTO property_definitions (id, team_id, display_name, data_type, is_multi_select) VALUES
    ('ba000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'Team fixture tags', 'TAG', true);
INSERT INTO property_options (id, property_definition_id, string_value) VALUES
    ('bb000000-0000-0000-0000-000000000001', 'ba000000-0000-0000-0000-000000000001', 'Visible fixture'),
    ('bb000000-0000-0000-0000-000000000002', 'ba000000-0000-0000-0000-000000000002', 'Private fixture'),
    ('bb000000-0000-0000-0000-000000000003', 'ba000000-0000-0000-0000-000000000001', 'Second fixture'),
    ('bb000000-0000-0000-0000-000000000004', 'ba000000-0000-0000-0000-000000000003', 'Team fixture');
INSERT INTO entity_properties (id, entity_id, entity_type, property_definition_id, "values") VALUES
    ('bc000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000009', 'TASK',
     '00000001-0000-0000-0000-000000000001', '{"type":"EntityReference","value":[{"entity_type":"USER","entity_id":"macro|viewer@example.com"}]}'),
    ('bc000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000013', 'TASK',
     '00000001-0000-0000-0000-000000000001', '{"type":"EntityReference","value":[{"entity_type":"USER","entity_id":"macro|viewer@example.com"}]}'),
    ('bc000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000014', 'TASK',
     '00000001-0000-0000-0000-000000000001', '{"type":"EntityReference","value":[{"entity_type":"USER","entity_id":"macro|owner@example.com"}]}'),
    ('bc000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000015', 'TASK',
     '00000001-0000-0000-0000-000000000001', '{"type":"EntityReference","value":[{"entity_type":"USER","entity_id":"macro|viewer@example.com"}]}'),
    ('bc000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-000000000013', 'TASK',
     '00000001-0000-0000-0000-000000000002', '{"type":"SelectOption","value":["00000001-0000-0000-0002-000000000002"]}'),
    ('bc000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-000000000013', 'TASK',
     '00000001-0000-0000-0000-000000000004', '{"type":"Date","value":"2026-01-20T00:00:00Z"}'),
    ('bc000000-0000-0000-0000-000000000007', 'd0000000-0000-0000-0000-000000000010', 'DOCUMENT',
     'ba000000-0000-0000-0000-000000000001', '{"type":"SelectOption","value":["bb000000-0000-0000-0000-000000000001","bb000000-0000-0000-0000-000000000003"]}'),
    ('bc000000-0000-0000-0000-000000000008', 'd0000000-0000-0000-0000-000000000010', 'DOCUMENT',
     'ba000000-0000-0000-0000-000000000002', '{"type":"SelectOption","value":["bb000000-0000-0000-0000-000000000002"]}'),
    ('bc000000-0000-0000-0000-000000000009', 'a1000000-0000-0000-0000-000000000002', 'PROJECT',
     'ba000000-0000-0000-0000-000000000001', '{"type":"SelectOption","value":["bb000000-0000-0000-0000-000000000001"]}'),
    ('bc000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000010', 'DOCUMENT',
     'ba000000-0000-0000-0000-000000000003', '{"type":"SelectOption","value":["bb000000-0000-0000-0000-000000000004"]}'),
    ('bc000000-0000-0000-0000-00000000000b', 'd0000000-0000-0000-0000-000000000009', 'TASK',
     '00000001-0000-0000-0000-000000000004', 'null');
