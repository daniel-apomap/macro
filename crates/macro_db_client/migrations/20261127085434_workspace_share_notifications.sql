-- The private workspace grants script installs the outbox trigger. Applying
-- this migration alone does not change hosted outbox writers or dispatch.
SET LOCAL lock_timeout = '2s';

CREATE TABLE workspace_sync.share_notifications (
    user_id text NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
    document_id text NOT NULL REFERENCES workspace_sync.rooms(document_id) ON DELETE CASCADE,
    event_id uuid NOT NULL,
    dismissed_at timestamptz,
    PRIMARY KEY (user_id, document_id)
);

CREATE INDEX share_notifications_document ON workspace_sync.share_notifications (document_id);
CREATE INDEX share_notifications_inbox ON workspace_sync.share_notifications (user_id, event_id DESC)
    WHERE dismissed_at IS NULL;

CREATE FUNCTION workspace_sync.capture_direct_document_share() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    shared_document_id text := NEW.payload #>> '{entity,entityId}';
    recipient_id text;
BEGIN
    -- RequestEvent::affected_users contains the reviewers plus the direct
    -- recipient. Only the latter can have an inbox entry for this change.
    SELECT affected.user_id INTO recipient_id
    FROM jsonb_array_elements_text(NEW.payload -> 'affected_users') AS affected(user_id)
    WHERE NOT (NEW.payload -> 'reviewers' ? affected.user_id)
      AND affected.user_id <> NEW.payload ->> 'actor'
    LIMIT 1;

    IF recipient_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM workspace_sync.rooms WHERE document_id = shared_document_id
    ) THEN
        RETURN NEW;
    END IF;

    -- A direct event also represents removal. The grant writer holds the
    -- entity lock and has already applied the change in this transaction.
    IF EXISTS (
        SELECT 1 FROM public.entity_access
        WHERE entity_id = shared_document_id::uuid AND entity_type = 'document'
          AND source_id = recipient_id AND source_type = 'user'
          AND granted_from_project_id IS NULL AND access_level <> 'owner'
    ) THEN
        INSERT INTO workspace_sync.share_notifications (user_id, document_id, event_id)
        SELECT id, shared_document_id, NEW.id
        FROM public."User"
        WHERE id = recipient_id AND NOT "isAgent"
        -- Editing the level or retrying a grant must not reset dismissal.
        ON CONFLICT (user_id, document_id) DO NOTHING;
    ELSE
        DELETE FROM workspace_sync.share_notifications
        WHERE user_id = recipient_id AND document_id = shared_document_id;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION workspace_sync.capture_direct_document_share() FROM PUBLIC;
