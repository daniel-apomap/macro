-- A Document FK cascade on PostgreSQL 14 can fire the statement trigger
-- without unlinking anything. Do not require access to the mail queue in
-- that case. Real link removals still run as the caller.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.enqueue_released_email_attachment_documents()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    SECURITY INVOKER
    AS
$$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM released_links) THEN
            RETURN NULL;
        END IF;

        -- A purge deletes the document in the same statement, so it is gone
        -- here and not queued. The transition table has no statistics.
        -- Without the OFFSET fence a statement releasing many links under
        -- stale statistics on "Document" hashed the whole table; fenced, the
        -- check is a probe per id. Rows go in id order: DO UPDATE locks the
        -- queue rows it touches, and two statements touching them in different
        -- orders could deadlock.
        INSERT INTO released_email_attachment_documents (document_id)
        SELECT DISTINCT released.document_id
        FROM released_links released
        WHERE EXISTS (
                SELECT 1
                FROM "Document" d
                WHERE d.id = released.document_id
                OFFSET 0
            )
        ORDER BY released.document_id
        ON CONFLICT (document_id) DO UPDATE SET released_at = EXCLUDED.released_at;

        IF FOUND THEN
            PERFORM pg_notify('email_attachment_documents_released', '');
        END IF;

        RETURN NULL;
    END;
$$;
