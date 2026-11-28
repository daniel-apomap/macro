INSERT INTO "Document" (id, name, "fileType", owner, "contentState", "contentLocation", "branchedFromId") VALUES
    ('018f0000-0000-7000-8000-000000000021', 'Workbook', 'spreadsheet', 'macro|owner@example.com', 'pending', 'sync_service', NULL),
    ('018f0000-0000-7000-8000-000000000022', 'Workbook copy', 'spreadsheet', 'macro|owner@example.com', 'pending', NULL, '018f0000-0000-7000-8000-000000000021'),
    ('018f0000-0000-7000-8000-000000000023', 'Canvas', 'canvas', 'macro|owner@example.com', 'pending', 'sync_service', NULL),
    ('018f0000-0000-7000-8000-000000000024', 'Canvas copy', 'canvas', 'macro|owner@example.com', 'pending', NULL, '018f0000-0000-7000-8000-000000000023'),
    ('018f0000-0000-7000-8000-000000000025', 'Legacy canvas', 'canvas', 'macro|owner@example.com', 'ready', 'object_storage', NULL);

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level) VALUES
    ('018f0000-0000-7000-8000-000000000021', 'document', 'macro|owner@example.com', 'user', 'owner'),
    ('018f0000-0000-7000-8000-000000000023', 'document', 'macro|owner@example.com', 'user', 'owner'),
    ('018f0000-0000-7000-8000-000000000025', 'document', 'macro|owner@example.com', 'user', 'owner');
