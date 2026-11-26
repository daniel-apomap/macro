SELECT d.id, d.name, d.owner, u.macro_user_id, r.head, encode(r.checkpoint,'hex'),
       t.seq, encode(t.delta,'hex'), m.id, m.object_version, encode(m.sha256,'hex'),
       s.wanted, s.indexed, s.body
FROM "Document" d
JOIN "User" u ON u.id=d.owner
JOIN workspace_sync.rooms r ON r.document_id=d.id
JOIN workspace_sync.updates t ON t.document_id=d.id
JOIN workspace_sync.media m ON m.document_id=d.id
JOIN workspace_sync.search_documents s ON s.document_id=d.id
WHERE d.id='d0000000-0000-0000-0000-000000000001'
ORDER BY t.seq, m.id;
SELECT p.id, p.name, p."userId", d.id
FROM "Project" p JOIN "Document" d ON d."projectId"=p.id
WHERE d.id='d0000000-0000-0000-0000-000000000001';
SELECT entity_id, entity_type, source_type, source_id, access_level, granted_from_project_id
FROM entity_access WHERE entity_id IN ('d0000000-0000-0000-0000-000000000001','f0000000-0000-0000-0000-000000000001')
ORDER BY entity_id, entity_type, source_type, source_id, access_level, granted_from_project_id;
