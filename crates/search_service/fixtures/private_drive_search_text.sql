-- Apply after document_titles.sql. Both documents have verified publications.
INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "contentState", "contentLocation") VALUES
    ('f1000000-0000-0000-0000-000000000001', 'Fixture PDF', 'macro|owner@example.com', 'pdf', true, 'ready', 'object_storage'),
    ('f1000000-0000-0000-0000-000000000002', 'Fixture DOCX', 'macro|owner@example.com', 'docx', true, 'ready', 'converted_pdf');

WITH pdf AS (
    INSERT INTO "DocumentInstance" ("documentId", sha)
    VALUES ('f1000000-0000-0000-0000-000000000001', repeat('a', 64))
    RETURNING "documentId", id, sha
), docx AS (
    INSERT INTO "DocumentBom" ("documentId")
    VALUES ('f1000000-0000-0000-0000-000000000002')
    RETURNING "documentId", id
)
INSERT INTO private_drive_file_versions
    (document_id, user_id, file_type, document_version, sha, store_origin, bucket, original_version, preview_version)
SELECT "documentId", 'macro|owner@example.com', 'pdf', id, sha,
       'https://objects.example.test', 'fixture', 'pdf-original-v1', NULL FROM pdf
UNION ALL
SELECT "documentId", 'macro|owner@example.com', 'docx', id, repeat('b', 64),
       'https://objects.example.test', 'fixture', 'docx-original-v1', 'preview-v1' FROM docx;

INSERT INTO private_drive_search_text
    (document_id, store_origin, bucket, document_version, original_version, preview_version,
     next_attempt_at, body)
SELECT document_id, store_origin, bucket, document_version, original_version, preview_version,
       NULL, 'Search body fixturetoken'
FROM private_drive_file_versions;

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level) VALUES
    ('f1000000-0000-0000-0000-000000000001', 'document', 'macro|owner@example.com', 'user', 'owner'),
    ('f1000000-0000-0000-0000-000000000002', 'document', 'macro|owner@example.com', 'user', 'owner');
