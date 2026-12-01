-- The caller already holds the Document write lock. Accept only the original
-- private revision, with no alternate content store or shared attachment.
-- Fence the ID lookup so stale owner statistics cannot drive a tenant scan.
WITH document AS MATERIALIZED (
    SELECT id, owner, "fileType", "deletedAt", uploaded, "contentState", "contentLocation"
    FROM "Document"
    WHERE id = $1
)
UPDATE private_drive_file_versions v
SET available_at = now()
FROM document d
WHERE v.document_id = $1
  AND v.user_id = $2
  AND v.store_origin = $3
  AND v.bucket = $4
  AND v.available_at IS NULL
  AND d.id = v.document_id
  AND d.owner = v.user_id
  AND d."fileType" = v.file_type
  AND d."deletedAt" IS NOT NULL
  AND d.uploaded
  AND d."contentState" = 'ready'
  -- Without both writer guards, a stale access check can leave references
  -- behind after this transaction commits.
  AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.comms_messages'::regclass
      AND tgname = 'private_drive_discussion_document_ref'
      AND tgenabled IN ('O', 'A')
  )
  AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.comms_attachments'::regclass
      AND tgname = 'private_drive_attachment_document_ref'
      AND tgenabled IN ('O', 'A')
  )
  AND NOT EXISTS (SELECT 1 FROM workspace_sync.rooms r WHERE r.document_id = d.id)
  AND NOT EXISTS (SELECT 1 FROM document_email a WHERE a.document_id = d.id)
  AND NOT EXISTS (
    SELECT 1 FROM comms_attachments a
    WHERE a.entity_type = 'document' AND a.entity_id = d.id
  )
  -- Thread state has a composite FK to a root message with this same parent.
  AND NOT EXISTS (
    SELECT 1 FROM comms_messages m
    WHERE m.parent_entity_type = 'document' AND m.parent_entity_id = d.id
  )
  AND CASE WHEN v.file_type = 'docx' THEN
      d."contentLocation" = 'converted_pdf'
      -- Two rows are sufficient to reject an edited file. Do not scan all revisions.
      AND (
        SELECT count(*) = 1 AND bool_and(b.id = v.document_version)
        FROM (SELECT id FROM "DocumentBom" WHERE "documentId" = d.id LIMIT 2) b
      )
      AND NOT EXISTS (
        SELECT 1 FROM "BomPart" p WHERE p."documentBomId" = v.document_version
      )
      AND NOT EXISTS (SELECT 1 FROM "DocumentInstance" i WHERE i."documentId" = d.id)
    ELSE
      d."contentLocation" = CASE v.file_type WHEN 'pptx' THEN 'converted_pdf' ELSE 'object_storage' END
      AND (
        SELECT count(*) = 1 AND bool_and(i.id = v.document_version AND i.sha = v.sha)
        FROM (SELECT id, sha FROM "DocumentInstance" WHERE "documentId" = d.id LIMIT 2) i
      )
      AND NOT EXISTS (SELECT 1 FROM "DocumentBom" b WHERE b."documentId" = d.id)
    END
