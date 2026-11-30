SET LOCAL lock_timeout = '2s';

-- Private deletion needs a reference fence across all message writers. The
-- writer only needs its ordinary comms privileges; the guard locks but never
-- changes Document. Do not enable it on hosted installations.
CREATE FUNCTION public.guard_private_drive_document_reference()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    document_id text;
BEGIN
    IF TG_RELID = 'public.comms_messages'::regclass THEN
        IF TG_OP = 'UPDATE' THEN
            IF NEW.parent_entity_type = OLD.parent_entity_type
               AND NEW.parent_entity_id = OLD.parent_entity_id THEN
                RETURN NEW;
            END IF;
        END IF;
        document_id := NEW.parent_entity_id;
    ELSE
        IF TG_OP = 'UPDATE' THEN
            IF NEW.entity_type = OLD.entity_type AND NEW.entity_id = OLD.entity_id THEN
                RETURN NEW;
            END IF;
        END IF;
        document_id := NEW.entity_id;
    END IF;

    PERFORM 1 FROM public."Document" AS d
    WHERE d.id = document_id AND d."deletedAt" IS NULL
    FOR KEY SHARE;
    IF NOT FOUND THEN
        RAISE foreign_key_violation USING MESSAGE = 'document reference requires a live document';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_private_drive_document_reference() FROM PUBLIC;

CREATE TRIGGER private_drive_discussion_document_ref
BEFORE INSERT OR UPDATE OF parent_entity_type, parent_entity_id ON public.comms_messages
FOR EACH ROW WHEN (NEW.parent_entity_type = 'document')
EXECUTE FUNCTION public.guard_private_drive_document_reference();
ALTER TABLE public.comms_messages DISABLE TRIGGER private_drive_discussion_document_ref;

CREATE TRIGGER private_drive_attachment_document_ref
BEFORE INSERT OR UPDATE OF entity_type, entity_id ON public.comms_attachments
FOR EACH ROW WHEN (NEW.entity_type = 'document')
EXECUTE FUNCTION public.guard_private_drive_document_reference();
ALTER TABLE public.comms_attachments DISABLE TRIGGER private_drive_attachment_document_ref;
