-- WebSocket tracking. Run as the private MacroDB owner with
-- psql -X -v gateway_role=<dedicated non-owner gateway login> -f gateway-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT CONNECT ON DATABASE :"DBNAME" TO :"gateway_role";
GRANT USAGE ON SCHEMA public TO :"gateway_role";
-- Admit tracking using the channel membership query, then resolve the live
-- roster before publishing presence. The gateway need not read message bodies.
GRANT SELECT (id) ON comms_channels TO :"gateway_role";
GRANT SELECT (channel_id, user_id, left_at) ON comms_channel_participants TO :"gateway_role";
GRANT SELECT (entity_id, stream_key) ON active_streams TO :"gateway_role";

-- Subscription admission and revalidation use PgAccessRepository, including
-- inherited access through a session's parent and a document's attachments.
GRANT SELECT (user_id, team_id, team_role, crm_access) ON team_user TO :"gateway_role";
GRANT SELECT (id, team_id, owner_user_id) ON bots TO :"gateway_role";
GRANT SELECT (entity_id, entity_type, source_id, access_level) ON entity_access TO :"gateway_role";
GRANT SELECT (database_id) ON database_entities TO :"gateway_role";
GRANT SELECT (id, database_id, audience, trashed_at, responses_visible) ON forms TO :"gateway_role";
-- An artifact opens the database behind it to those who can open the artifact.
GRANT SELECT (database_id, document_id) ON artifacts TO :"gateway_role";
GRANT SELECT (id, owner_id, share_permission_id, thread_id) ON agent_session TO :"gateway_role";
GRANT SELECT (id, "linkShare", "linkShareAccessLevel") ON "SharePermission" TO :"gateway_role";
GRANT SELECT (id, thread_id, parent_entity_type, parent_entity_id, deleted_at) ON comms_messages TO :"gateway_role";
GRANT SELECT (root_id, deleted_at) ON comms_message_threads TO :"gateway_role";
GRANT SELECT (message_id, entity_type, entity_id) ON comms_attachments TO :"gateway_role";
GRANT SELECT (id, owner, "deletedAt") ON "Document" TO :"gateway_role";
GRANT SELECT ("documentId", "sharePermissionId") ON "DocumentPermission" TO :"gateway_role";
GRANT SELECT (document_id, email_attachment_id) ON document_email TO :"gateway_role";
GRANT SELECT (id, message_id) ON email_attachments TO :"gateway_role";
GRANT SELECT (id, thread_id) ON email_messages TO :"gateway_role";
GRANT SELECT (id, link_id) ON email_threads TO :"gateway_role";
GRANT SELECT (id, macro_id) ON email_links TO :"gateway_role";
GRANT SELECT (primary_macro_id, link_id) ON macro_user_links TO :"gateway_role";
GRANT SELECT (id, "userId") ON "Chat" TO :"gateway_role";
GRANT SELECT ("chatId", "sharePermissionId") ON "ChatPermission" TO :"gateway_role";
GRANT SELECT (id, user_id, share_permission_id) ON call_entities TO :"gateway_role";
GRANT SELECT (id, owner_user_id, share_permission_id) ON initiative TO :"gateway_role";
-- A private CRM record (visibility) is open to its member only.
GRANT SELECT (id, team_id, hidden, visibility, user_id) ON crm_companies TO :"gateway_role";
GRANT SELECT (id, team_id, company_id, hidden, visibility, user_id) ON crm_contacts TO :"gateway_role";

-- Record open/ping/close events and, as upstream does in this service,
-- aggregate them into the recently-used scores.
GRANT SELECT, INSERT, UPDATE ON frecency_events, frecency_aggregates TO :"gateway_role";
GRANT USAGE ON SEQUENCE frecency_events_id_seq, frecency_aggregates_id_seq TO :"gateway_role";
GRANT SELECT (id) ON "User" TO :"gateway_role";
GRANT SELECT (user_id, seen_at), INSERT (user_id, seen_at), UPDATE (seen_at)
    ON user_last_seen TO :"gateway_role";
COMMIT;
