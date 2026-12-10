SET LOCAL lock_timeout = '2s';

-- The version journal must survive document removal; its derived text must not.
-- An old journal row never creates a projection on its own.
CREATE TABLE private_drive_search_text (
    document_id text PRIMARY KEY
        REFERENCES "Document" (id) ON DELETE CASCADE
        REFERENCES private_drive_file_versions (document_id) ON DELETE CASCADE,
    store_origin text NOT NULL,
    bucket text NOT NULL,
    document_version bigint NOT NULL,
    original_version text NOT NULL CHECK (original_version NOT IN ('', 'null')),
    preview_version text CHECK (preview_version NOT IN ('', 'null')),
    next_attempt_at timestamptz DEFAULT now(),
    attempt bigint NOT NULL DEFAULT 0,
    lease_id uuid,
    body text CHECK (octet_length(body) BETWEEN 1 AND 65536),
    CHECK (next_attempt_at IS NULL OR body IS NULL),
    CHECK (next_attempt_at IS NOT NULL OR lease_id IS NULL)
);

CREATE INDEX private_drive_search_text_due
    ON private_drive_search_text (store_origin, bucket, next_attempt_at, document_id)
    WHERE next_attempt_at IS NOT NULL;

-- A source proof, not an access grant. Readers must also admit the document in
-- the current user's primary search window. The worker can finish work while
-- a file is in Trash, but only search of a live document can see the text.
CREATE FUNCTION private_drive_search_source(target_id text, include_trashed boolean)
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
          AND CASE v.file_type
            WHEN 'pdf' THEN
              d."contentLocation" = 'object_storage'
              AND (SELECT count(*) = 1 AND bool_and(i.id = v.document_version AND i.sha = v.sha)
                   FROM (SELECT id, sha FROM public."DocumentInstance" WHERE "documentId" = d.id LIMIT 2) i)
              AND NOT EXISTS (SELECT 1 FROM public."DocumentBom" b WHERE b."documentId" = d.id OFFSET 0)
            WHEN 'docx' THEN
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

REVOKE ALL ON FUNCTION private_drive_search_source(text, boolean) FROM PUBLIC;
