SET LOCAL lock_timeout = '2s';

-- A NULL purpose is an older reservation with no trustworthy binding.
-- Do not infer its audience by looking at places that reposted its ID.
ALTER TABLE workspace_static_files.files
    ADD COLUMN purpose text,
    ADD COLUMN profile_subject uuid,
    ADD COLUMN source_kind text,
    ADD COLUMN source_id text,
    ADD CONSTRAINT static_file_purpose CHECK (purpose IN ('private', 'profile_picture')) NOT VALID,
    ADD CONSTRAINT static_file_source CHECK (
        source_kind IN ('message', 'legacy_chat', 'channel_picture')
        AND (source_kind IS NULL) = (source_id IS NULL)
    ) NOT VALID,
    ADD CONSTRAINT static_file_profile_picture CHECK (
        (purpose IS NOT DISTINCT FROM 'profile_picture') = (profile_subject IS NOT NULL)
        AND (
            profile_subject IS NULL OR (
                source_kind IS NULL
                AND content_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif')
            )
        )
    ) NOT VALID;

CREATE FUNCTION workspace_static_files.bind_message_file()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    file uuid := NEW.entity_id::uuid;
BEGIN
    IF EXISTS (
        SELECT 1 FROM workspace_static_files.files f
        WHERE f.file_id = file AND f.purpose = 'profile_picture'
    ) THEN
        RAISE EXCEPTION 'a profile picture cannot be a message attachment' USING ERRCODE = 'check_violation';
    END IF;

    -- A repost never replaces the source, even if it is by the uploader.
    -- A bot post may bind an upload reserved for its verified acting user.
    UPDATE workspace_static_files.files f
    SET source_kind = 'message', source_id = m.id::text
    FROM public.comms_messages m
    WHERE f.file_id = file AND f.purpose = 'private' AND f.source_kind IS NULL
      AND m.id = NEW.message_id
      AND f.owner_id IN (m.sender_id, m.triggered_by_user_id);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION workspace_static_files.bind_message_file() FROM PUBLIC;

CREATE TRIGGER workspace_static_message_file
    AFTER INSERT OR UPDATE OF entity_id, entity_type, message_id ON public.comms_attachments
    FOR EACH ROW
    WHEN (NEW.entity_type IN ('static/image', 'static/video', 'static/audio')
          AND NEW.entity_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
    EXECUTE FUNCTION workspace_static_files.bind_message_file();
ALTER TABLE public.comms_attachments DISABLE TRIGGER workspace_static_message_file;

CREATE FUNCTION workspace_static_files.bind_legacy_chat_file()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM workspace_static_files.files f
        WHERE f.file_id = NEW.entity_id AND f.purpose = 'profile_picture'
    ) THEN
        RAISE EXCEPTION 'a profile picture cannot be a chat attachment' USING ERRCODE = 'check_violation';
    END IF;

    UPDATE workspace_static_files.files f
    SET source_kind = 'legacy_chat', source_id = NEW.id
    FROM public."Chat" c
    WHERE f.file_id = NEW.entity_id AND f.purpose = 'private' AND f.source_kind IS NULL
      AND c.id = NEW."chatId" AND c."userId" = f.owner_id;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION workspace_static_files.bind_legacy_chat_file() FROM PUBLIC;

CREATE TRIGGER workspace_static_legacy_chat_file
    AFTER INSERT OR UPDATE OF entity_id, entity_type, "chatId", "messageId" ON public."ChatAttachment"
    FOR EACH ROW WHEN (NEW.entity_type = 'static_file')
    EXECUTE FUNCTION workspace_static_files.bind_legacy_chat_file();
ALTER TABLE public."ChatAttachment" DISABLE TRIGGER workspace_static_legacy_chat_file;

CREATE FUNCTION workspace_static_files.bind_channel_picture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- The channel mutation checks that the uploaded picture belongs to the
    -- acting user. A race with posting the file must not change its audience.
    UPDATE workspace_static_files.files
    SET source_kind = 'channel_picture', source_id = NEW.id::text
    WHERE file_id = NEW.profile_picture_id AND purpose = 'private'
      AND source_kind IS NULL AND is_uploaded
      AND (TG_OP <> 'INSERT' OR owner_id = NEW.owner_id);

    -- Do not use a private attachment or a user's profile picture as a
    -- channel picture. Either would have a different audience.
    IF EXISTS (
        SELECT 1 FROM workspace_static_files.files f
        WHERE f.file_id = NEW.profile_picture_id
          AND (f.source_kind, f.source_id) IS DISTINCT FROM ('channel_picture', NEW.id::text)
    ) THEN
        RAISE EXCEPTION 'file cannot be a picture for this channel' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION workspace_static_files.bind_channel_picture() FROM PUBLIC;

CREATE TRIGGER workspace_static_channel_picture
    AFTER INSERT OR UPDATE OF profile_picture_id ON public.comms_channels
    FOR EACH ROW WHEN (NEW.profile_picture_id IS NOT NULL)
    EXECUTE FUNCTION workspace_static_files.bind_channel_picture();
ALTER TABLE public.comms_channels DISABLE TRIGGER workspace_static_channel_picture;
