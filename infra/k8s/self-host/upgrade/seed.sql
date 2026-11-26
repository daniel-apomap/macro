-- Only for the rehearsal's disposable database, never for an installation.
INSERT INTO macro_user(id, username, email, stripe_customer_id) VALUES
('a1111111-1111-1111-1111-111111111111','owner','owner@example.test','fixture-customer'),
('a2222222-2222-2222-2222-222222222222','reader','reader@example.test','fixture-reader');
INSERT INTO "User"(id,email,"stripeCustomerId",macro_user_id) VALUES
('macro|owner@example.test','owner@example.test','fixture-customer','a1111111-1111-1111-1111-111111111111'),
('macro|reader@example.test','reader@example.test','fixture-reader','a2222222-2222-2222-2222-222222222222');
INSERT INTO "Project"(id,name,"userId") VALUES
('f0000000-0000-0000-0000-000000000001','Shared folder','macro|owner@example.test');
INSERT INTO "Document"(id,name,"fileType",owner,"projectId") VALUES
('d0000000-0000-0000-0000-000000000001','Upgrade fixture','md','macro|owner@example.test',
 'f0000000-0000-0000-0000-000000000001');
INSERT INTO entity_access(entity_id,entity_type,source_id,source_type,access_level) VALUES
('d0000000-0000-0000-0000-000000000001','document','macro|owner@example.test','user','owner'),
('f0000000-0000-0000-0000-000000000001','project','macro|owner@example.test','user','owner'),
('f0000000-0000-0000-0000-000000000001','project','macro|reader@example.test','user','view');
INSERT INTO entity_access(entity_id,entity_type,source_id,source_type,access_level,granted_from_project_id)
VALUES ('d0000000-0000-0000-0000-000000000001','document','macro|reader@example.test','user','view',
        'f0000000-0000-0000-0000-000000000001');
-- The old release must already support
-- private rooms, media and search. This is a byte-preservation probe; the
-- browser suite (not this fixture) checks Loro decoding and RustFS reads.
INSERT INTO workspace_sync.rooms(document_id, checkpoint, head)
VALUES ('d0000000-0000-0000-0000-000000000001', '\x00ab01', 1);
INSERT INTO workspace_sync.updates(document_id, seq, delta)
VALUES ('d0000000-0000-0000-0000-000000000001', 1, '\x010203');
INSERT INTO workspace_sync.media(id, document_id, uploader, sha256, content_type, size, object_version)
VALUES ('a0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001',
        'macro|owner@example.test', decode(repeat('ab',32),'hex'), 'image/png', 10, 'fixture-version');
INSERT INTO workspace_sync.search_documents(document_id, wanted, indexed, body)
VALUES ('d0000000-0000-0000-0000-000000000001', 1, 1, 'fixture text');
