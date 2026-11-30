INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "contentState", "contentLocation") VALUES
    ('d0000000-0000-0000-0000-000000000051', 'Workbook fixture', 'macro|owner@example.com', 'spreadsheet', true, 'ready', 'sync_service'),
    ('d0000000-0000-0000-0000-000000000052', 'Canvas fixture', 'macro|owner@example.com', 'canvas', true, 'ready', 'sync_service');

INSERT INTO workspace_sync.rooms (document_id, checkpoint, head, checkpoint_seq) VALUES
    ('d0000000-0000-0000-0000-000000000051', '\x00', 9, 8),
    ('d0000000-0000-0000-0000-000000000052', '\x00', 64, 64);

INSERT INTO workspace_sync.search_documents (document_id, wanted, indexed, body) VALUES
    ('d0000000-0000-0000-0000-000000000051', 9, 9, 'Synthetic cell marker'),
    ('d0000000-0000-0000-0000-000000000052', 64, 64, 'Synthetic canvas marker');

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level) VALUES
    ('d0000000-0000-0000-0000-000000000051', 'document', 'macro|viewer@example.com', 'user', 'view'),
    ('d0000000-0000-0000-0000-000000000052', 'document', 'macro|viewer@example.com', 'user', 'view');
