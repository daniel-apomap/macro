-- no-transaction
-- Drop an INVALID index before retrying an interrupted concurrent build.
-- Companion to idx_email_messages_link_subject_trgm. Search the synchronized
-- plain text, or the provider snippet if there is no plain text part.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workspace_mail_body_trgm
    ON email_messages USING gin (link_id, (coalesce(body_text, snippet)) gin_trgm_ops);
