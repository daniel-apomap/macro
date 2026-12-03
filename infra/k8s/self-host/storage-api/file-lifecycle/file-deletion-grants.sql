-- Optional permanent file deletion. Run as the MacroDB owner in a quiet
-- window: enabling the triggers briefly locks both tables against writes.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The migration installs these disabled. Keep both active while DSS admits
-- new deletions; DSS refuses deletion if either is disabled.
ALTER TABLE comms_messages ENABLE TRIGGER private_drive_discussion_document_ref;
ALTER TABLE comms_attachments ENABLE TRIGGER private_drive_attachment_document_ref;
COMMIT;
