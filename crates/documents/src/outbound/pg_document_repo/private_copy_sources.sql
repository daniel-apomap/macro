-- Include unsupported documents so a private copy cannot silently skip them.
-- Bound both the total reads and the probe under any one folder.
-- The subtype probe must use the document ID, not hash the subtype table.
SELECT d.id AS "id!", d."projectId" AS "project_id!", d.name AS "name!", v.file_type,
       v.document_version, v.sha, v.original_version, v.preview_version,
       COALESCE(d.owner = $2 AND d."fileType" = 'md' AND d."deletedAt" IS NULL
           AND d.uploaded AND d."contentState" = 'ready' AND d."contentLocation" = 'sync_service'
           AND NOT EXISTS (SELECT 1 FROM document_sub_type s WHERE s.document_id = d.id OFFSET 0),
           false) AS "native_candidate!"
FROM unnest($1::text[]) AS f(id)
CROSS JOIN LATERAL (
    SELECT id, "projectId", name, owner, "fileType", "deletedAt", uploaded,
           "contentState", "contentLocation"
    FROM "Document"
    WHERE "projectId" = f.id
    LIMIT $5
) d
LEFT JOIN LATERAL (
    SELECT v.file_type, v.document_version, v.sha, v.original_version, v.preview_version
    FROM private_drive_file_versions v
    WHERE v.document_id = d.id AND v.user_id = $2
      AND v.store_origin = $3 AND v.bucket = $4 AND v.available_at IS NULL
      AND d.owner = v.user_id AND d."fileType" = v.file_type
      AND d."deletedAt" IS NULL AND d.uploaded AND d."contentState" = 'ready'
      AND NOT EXISTS (SELECT 1 FROM workspace_sync.rooms r WHERE r.document_id = d.id)
      AND CASE WHEN v.file_type = 'docx' THEN
          d."contentLocation" = 'converted_pdf'
          AND (
              SELECT count(*) = 1 AND bool_and(b.id = v.document_version)
              FROM (SELECT id FROM "DocumentBom" WHERE "documentId" = d.id LIMIT 2) b
          )
          AND NOT EXISTS (SELECT 1 FROM "BomPart" p WHERE p."documentBomId" = v.document_version)
          AND NOT EXISTS (SELECT 1 FROM "DocumentInstance" i WHERE i."documentId" = d.id)
      ELSE
          d."contentLocation" = CASE v.file_type WHEN 'pptx' THEN 'converted_pdf' ELSE 'object_storage' END
          AND (
              SELECT count(*) = 1 AND bool_and(i.id = v.document_version AND i.sha = v.sha)
              FROM (SELECT id, sha FROM "DocumentInstance" WHERE "documentId" = d.id LIMIT 2) i
          )
          AND NOT EXISTS (SELECT 1 FROM "DocumentBom" b WHERE b."documentId" = d.id)
      END
    OFFSET 0
) v ON true
LIMIT $5
