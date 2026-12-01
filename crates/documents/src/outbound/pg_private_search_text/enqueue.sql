-- The publisher has just written the canonical receipt in this transaction.
INSERT INTO private_drive_search_text (
    document_id, store_origin, bucket, document_version, original_version, preview_version
)
SELECT document_id, store_origin, bucket, document_version, original_version, preview_version
FROM private_drive_file_versions
WHERE document_id = $1 AND available_at IS NULL AND file_type IN ('pdf', 'docx', 'pptx')
