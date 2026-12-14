-- Apply after the index_abandoned_static_uploads migration, as the MacroDB owner:
--   psql -X -v static_files_role=<service login> -f grants.sql
-- The login must already exist, own nothing and have no other grants. It
-- needs only column reads for the canonical parent access checks.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT CONNECT ON DATABASE :"DBNAME" TO :"static_files_role";

-- Reserve, read, mark uploaded (with the stored bytes' digest) and delete.
-- The id, owner, key and reservation time are never changed after insert.
GRANT USAGE ON SCHEMA workspace_static_files TO :"static_files_role";
GRANT SELECT,
      INSERT (file_id, owner_id, content_type, file_name, extension_data, s3_key,
              content_length, last_accessed, purpose, profile_subject),
      UPDATE (is_uploaded, sha256, cleanup_claimed_at),
      DELETE
    ON workspace_static_files.files TO :"static_files_role";

GRANT USAGE ON SCHEMA public TO :"static_files_role";
GRANT SELECT (id, profile_picture_id) ON public.comms_channels TO :"static_files_role";
GRANT SELECT (channel_id, user_id, left_at) ON public.comms_channel_participants TO :"static_files_role";
GRANT SELECT (id, thread_id, parent_entity_type, parent_entity_id, deleted_at)
    ON public.comms_messages TO :"static_files_role";
GRANT SELECT (root_id, deleted_at) ON public.comms_message_threads TO :"static_files_role";
GRANT SELECT (message_id, entity_type, entity_id) ON public.comms_attachments TO :"static_files_role";
GRANT SELECT (id, "chatId", "messageId", entity_type, entity_id)
    ON public."ChatAttachment" TO :"static_files_role";
GRANT SELECT (id, "chatId") ON public."ChatMessage" TO :"static_files_role";
GRANT SELECT (id, "userId", "deletedAt") ON public."Chat" TO :"static_files_role";
GRANT SELECT (id, owner, "deletedAt") ON public."Document" TO :"static_files_role";

GRANT SELECT (id, email, macro_user_id, "isAgent") ON public."User" TO :"static_files_role";
GRANT SELECT (id, email) ON public.macro_user TO :"static_files_role";
GRANT SELECT (macro_user_id, email, is_verified) ON public.macro_user_email_verification TO :"static_files_role";
GRANT SELECT (macro_user_id, profile_picture) ON public.macro_user_info TO :"static_files_role";
GRANT SELECT (email) ON public."BlockedEmail" TO :"static_files_role";

-- PgAccessRepository's fresh channel, chat and document viewer checks.
GRANT SELECT (user_id, team_id) ON public.team_user TO :"static_files_role";
GRANT SELECT (id, team_id, owner_user_id) ON public.bots TO :"static_files_role";
GRANT SELECT (entity_id, entity_type, source_id, access_level) ON public.entity_access TO :"static_files_role";
GRANT SELECT ("chatId", "sharePermissionId") ON public."ChatPermission" TO :"static_files_role";
GRANT SELECT ("documentId", "sharePermissionId") ON public."DocumentPermission" TO :"static_files_role";
GRANT SELECT (id, "linkShare", "linkShareAccessLevel") ON public."SharePermission" TO :"static_files_role";
GRANT SELECT (document_id, email_attachment_id) ON public.document_email TO :"static_files_role";
GRANT SELECT (id, message_id) ON public.email_attachments TO :"static_files_role";
GRANT SELECT (id, thread_id) ON public.email_messages TO :"static_files_role";
GRANT SELECT (id, link_id) ON public.email_threads TO :"static_files_role";
GRANT SELECT (id, macro_id) ON public.email_links TO :"static_files_role";
GRANT SELECT (primary_macro_id, link_id) ON public.macro_user_links TO :"static_files_role";

-- Hosted writers never activate the triggers. Only these triggers can set a
-- source; the runtime file role cannot write the source columns.
ALTER TABLE public.comms_attachments ENABLE TRIGGER workspace_static_message_file;
ALTER TABLE public."ChatAttachment" ENABLE TRIGGER workspace_static_legacy_chat_file;
ALTER TABLE public.comms_channels ENABLE TRIGGER workspace_static_channel_picture;
COMMIT;
