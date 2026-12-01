SET LOCAL lock_timeout = '2s';

-- Widen the existing receipt constraints without scanning under the exclusive lock.
ALTER TABLE public.private_drive_file_versions
    DROP CONSTRAINT private_drive_file_versions_file_type_check,
    DROP CONSTRAINT private_drive_file_versions_check,
    ADD CONSTRAINT private_drive_file_versions_file_type_check
        CHECK (file_type IN ('pdf', 'docx', 'pptx', 'png', 'jpg', 'jpeg', 'gif', 'webp')) NOT VALID,
    ADD CONSTRAINT private_drive_file_versions_rendition_check
        CHECK ((file_type IN ('docx', 'pptx')) = (preview_version IS NOT NULL)) NOT VALID;

-- PowerPoint uses a DocumentInstance, not a Word BOM. The same proof gates
-- claim, completion and search. Keep the existing function's invoker ACL.
CREATE OR REPLACE FUNCTION public.private_drive_search_source(target_id text, include_trashed boolean)
RETURNS TABLE (user_id text, file_type text, document_version bigint, sha text, object_version text)
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
    SELECT v.user_id, v.file_type, v.document_version, v.sha,
           coalesce(v.preview_version, v.original_version)
    FROM public.private_drive_search_text p
    CROSS JOIN LATERAL (
        SELECT v.user_id, v.file_type, v.document_version, v.sha, v.original_version, v.preview_version
        FROM public.private_drive_file_versions v
        WHERE v.document_id = p.document_id AND v.available_at IS NULL
          AND v.store_origin = p.store_origin AND v.bucket = p.bucket
          AND v.document_version = p.document_version
          AND v.original_version = p.original_version
          AND v.preview_version IS NOT DISTINCT FROM p.preview_version
        OFFSET 0
    ) v
    CROSS JOIN LATERAL (
        SELECT 1
        FROM public."Document" d
        WHERE d.id = p.document_id AND d.owner = v.user_id AND d."fileType" = v.file_type
          AND d.uploaded AND d."contentState" = 'ready'
          AND (include_trashed OR d."deletedAt" IS NULL)
          AND NOT EXISTS (SELECT 1 FROM workspace_sync.rooms r WHERE r.document_id = d.id OFFSET 0)
          AND NOT EXISTS (SELECT 1 FROM public.document_email e WHERE e.document_id = d.id OFFSET 0)
          AND CASE
            WHEN v.file_type IN ('pdf', 'pptx') THEN
              d."contentLocation" = CASE v.file_type WHEN 'pptx' THEN 'converted_pdf' ELSE 'object_storage' END
              AND (SELECT count(*) = 1 AND bool_and(i.id = v.document_version AND i.sha = v.sha)
                   FROM (SELECT id, sha FROM public."DocumentInstance" WHERE "documentId" = d.id LIMIT 2) i)
              AND NOT EXISTS (SELECT 1 FROM public."DocumentBom" b WHERE b."documentId" = d.id OFFSET 0)
            WHEN v.file_type = 'docx' THEN
              d."contentLocation" = 'converted_pdf'
              AND (SELECT count(*) = 1 AND bool_and(b.id = v.document_version)
                   FROM (SELECT id FROM public."DocumentBom" WHERE "documentId" = d.id LIMIT 2) b)
              AND NOT EXISTS (SELECT 1 FROM public."BomPart" b WHERE b."documentBomId" = v.document_version OFFSET 0)
              AND NOT EXISTS (SELECT 1 FROM public."DocumentInstance" i WHERE i."documentId" = d.id OFFSET 0)
            ELSE false
          END
        OFFSET 0
    ) live
    WHERE p.document_id = target_id
$$;
