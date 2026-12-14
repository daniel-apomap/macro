-- no-transaction
-- Drop an INVALID index before retrying an interrupted concurrent build.
-- Resolve current sender names without copying them onto every message.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workspace_mail_sender_trgm
    ON email_contacts USING gin
        (link_id, (coalesce(name, '') || ' ' || email_address) gin_trgm_ops);
