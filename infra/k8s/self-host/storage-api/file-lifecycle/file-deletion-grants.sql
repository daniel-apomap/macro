-- Optional only. Apply after runtime, sync, and drive-files grants.
-- Run as the MacroDB owner: psql -X -v storage_role=... -f file-deletion-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The migration installs these disabled. Only activate them on the private
-- installation; keep both active while DSS admits new deletions.
ALTER TABLE comms_messages ENABLE TRIGGER private_drive_discussion_document_ref;
ALTER TABLE comms_attachments ENABLE TRIGGER private_drive_attachment_document_ref;

GRANT SELECT, INSERT (document_id, user_id, file_type, document_version, sha,
                     store_origin, bucket, original_version, preview_version),
      UPDATE (available_at, attempt), DELETE ON private_drive_file_versions TO :"storage_role";

-- The checked delete removes ordinary document metadata in the outbox
-- transaction. "Document" and entity DELETE are already in sync/grants.sql.
-- No additional object, native room, attachment, or folder DML.
GRANT DELETE ON "SharePermission", comms_entity_mentions, entity_properties TO :"storage_role";
COMMIT;
