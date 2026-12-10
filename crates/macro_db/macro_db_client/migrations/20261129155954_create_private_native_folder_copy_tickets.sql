-- Only the room service writes this table. No runtime role can read seed bytes.
CREATE TABLE workspace_sync.folder_copy_tickets (
    ticket uuid PRIMARY KEY,
    copy_id uuid NOT NULL,
    user_id text NOT NULL,
    subject_id uuid NOT NULL,
    source_root uuid NOT NULL,
    source_document uuid NOT NULL,
    source_folder uuid NOT NULL,
    destination_document uuid NOT NULL UNIQUE,
    source_head bigint NOT NULL CHECK (source_head >= 0),
    seed bytea NOT NULL CHECK (octet_length(seed) BETWEEN 1 AND 262144),
    seed_peer text NOT NULL CHECK (seed_peer ~ '^[0-9]{1,20}$'),
    expires_at timestamptz NOT NULL,
    CHECK (source_document <> destination_document)
);

CREATE INDEX folder_copy_tickets_expiry ON workspace_sync.folder_copy_tickets (expires_at, ticket);

-- DSS may consume a matching ticket in its existing publishing transaction.
-- The function returns no content or revision information. Its caller must
-- already hold the source tree's canonical metadata locks. Taking the room
-- lock NOWAIT avoids inverting the append path's room/Document lock ordering.
CREATE FUNCTION workspace_sync.install_folder_copy_room(
    p_ticket uuid, p_copy uuid, p_user text, p_root uuid, p_source uuid, p_destination uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    staged workspace_sync.folder_copy_tickets%ROWTYPE;
    current_head bigint;
BEGIN
    SELECT * INTO staged
    FROM workspace_sync.folder_copy_tickets
    WHERE ticket = p_ticket AND copy_id = p_copy AND user_id = p_user
      AND source_root = p_root AND source_document = p_source
      AND destination_document = p_destination AND expires_at > clock_timestamp()
    FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;

    -- PostgreSQL applies NOWAIT only to the immediately preceding lock
    -- clause. Use a single NOWAIT mode for both rows.
    SELECT r.head INTO current_head
    FROM workspace_sync.rooms r
    JOIN public."Document" d ON d.id = r.document_id
    WHERE r.document_id = p_source::text AND d.owner = p_user
      AND d."projectId" = staged.source_folder::text
      AND d."fileType" = 'md' AND d."deletedAt" IS NULL
      AND d.uploaded AND d."contentState" = 'ready' AND d."contentLocation" = 'sync_service'
      AND NOT EXISTS (SELECT 1 FROM public.document_sub_type s WHERE s.document_id = d.id)
    FOR UPDATE OF r, d NOWAIT;
    IF NOT FOUND OR current_head <> staged.source_head THEN RETURN false; END IF;

    -- The media FK takes KEY SHARE on the room for new reservations. The
    -- lock above fences that insert even before an upload gets a version.
    IF EXISTS (SELECT 1 FROM workspace_sync.media m WHERE m.document_id = p_source::text)
        THEN RETURN false; END IF;
    PERFORM 1 FROM public."Project" p
    WHERE p.id = p_root::text AND p."userId" = p_user
      AND p."deletedAt" IS NULL AND NOT p."uploadPending"
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public."Project" p
    WHERE p.id = staged.source_folder::text AND p."userId" = p_user
      AND p."deletedAt" IS NULL AND NOT p."uploadPending"
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;

    PERFORM 1 FROM public."User" u
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    JOIN public.macro_user_email_verification v ON v.macro_user_id = m.id AND v.email = u.email
    WHERE u.id = p_user AND m.id = staged.subject_id AND NOT u."isAgent" AND v.is_verified
      AND NOT EXISTS (
          SELECT 1 FROM public."BlockedEmail" b
          WHERE b.email IN (u.email, regexp_replace(u.email, '\+[^@]*@', '@'))
      )
    FOR SHARE OF u, m, v NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;

    PERFORM 1 FROM public.entity_access
    WHERE entity_id = p_root AND entity_type = 'project' AND source_id = p_user
      AND source_type = 'user' AND access_level = 'owner' AND granted_from_project_id IS NULL
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public.entity_access
    WHERE entity_id = p_source AND entity_type = 'document' AND source_id = p_user
      AND source_type = 'user' AND access_level = 'owner' AND granted_from_project_id IS NULL
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;

    -- Allow only a private, pending destination created by this very
    -- transaction. A ticket cannot repair or overwrite an existing room.
    IF NOT EXISTS (
        SELECT 1 FROM public."Document" d
        JOIN public."Project" p ON p.id = d."projectId"
        JOIN public."DocumentPermission" dp ON dp."documentId" = d.id
        JOIN public."SharePermission" sp ON sp.id = dp."sharePermissionId"
        WHERE d.id = p_destination::text AND d.xmin = pg_current_xact_id()::xid
          AND p.xmin = pg_current_xact_id()::xid AND p."userId" = p_user
          AND p."deletedAt" IS NULL AND NOT p."uploadPending"
          AND d.owner = p_user AND d."fileType" = 'md' AND d."deletedAt" IS NULL
          AND NOT d.uploaded AND d."contentState" = 'pending' AND d."contentLocation" IS NULL
          AND sp."linkShare" IS NULL AND sp.team_share_access_level IS NULL
    ) OR staged.expires_at <= clock_timestamp() THEN RETURN false; END IF;

    -- Defaults install head/checkpoint_seq at zero. This is a new history;
    -- do not read or bring over source authors, updates, or object bindings.
    INSERT INTO workspace_sync.rooms (document_id, checkpoint)
    VALUES (p_destination::text, staged.seed);
    INSERT INTO workspace_sync.peers (document_id, peer, author)
    VALUES (p_destination::text, staged.seed_peer, 'system');
    INSERT INTO workspace_sync.search_documents (document_id, wanted)
    VALUES (p_destination::text, 0);
    UPDATE public."Document"
    SET uploaded = true, "contentState" = 'ready', "contentLocation" = 'sync_service'
    WHERE id = p_destination::text;
    DELETE FROM workspace_sync.folder_copy_tickets WHERE ticket = p_ticket;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION workspace_sync.install_folder_copy_room(uuid, uuid, text, uuid, uuid, uuid)
    FROM PUBLIC;
