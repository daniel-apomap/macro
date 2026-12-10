-- Run as the MacroDB owner after migrations. Pass the unprivileged runtime
-- role to psql with -v documents_role=... . Do not run as that role.
\set ON_ERROR_STOP on
BEGIN;
-- Document and task writes fire source_items_prepare(), which creates
-- session-local tables even when TEMPORARY has been revoked from PUBLIC.
GRANT TEMPORARY ON DATABASE :"DBNAME" TO :"documents_role";
GRANT USAGE ON SCHEMA public, workspace_sync TO :"documents_role";
-- Reads used by Macro's member, permission, team, document and sharing
-- queries, including paths inherited through messages or email attachments.
GRANT SELECT ON
    "User", "Document", "DocumentInstance", "DocumentBom", "BomPart",
    "DocumentInstanceModificationData", "DocumentPermission", "SharePermission",
    "Project", "Chat", "UserHistory", "UserDocumentViewLocation", "ItemLastAccessed",
    bots, team_user, macro_user_links, entity, entity_access, entity_access_request,
    entity_access_request_event, document_sub_type, document_email,
    email_attachments, email_links, email_messages, email_threads,
    comms_attachments, comms_channel_participants, comms_message_threads, comms_messages,
    source_items, source_items_control, source_items_mutex
TO :"documents_role";
GRANT INSERT, UPDATE ON "Document", "UserHistory", "ItemLastAccessed", entity,
    entity_access, source_items, source_items_mutex TO :"documents_role";
GRANT INSERT ON "DocumentInstance", "DocumentPermission", "SharePermission",
    entity_access_request_event TO :"documents_role";
-- The project writer and the canonical project grant/descendant queries.
GRANT SELECT, INSERT ON "ProjectPermission" TO :"documents_role";
GRANT INSERT, UPDATE ON "Project" TO :"documents_role";
GRANT SELECT (id, default_link_share) ON team TO :"documents_role";
GRANT SELECT (database_id, project_id) ON database_entities TO :"documents_role";
GRANT SELECT (id, project_id) ON forms TO :"documents_role";
-- Recursive folder trash/restore changes visibility but cannot purge file bytes.
GRANT SELECT ("pinnedItemId"), DELETE ON "Pin" TO :"documents_role";
GRANT DELETE ON "UserHistory" TO :"documents_role";
GRANT UPDATE ("deletedAt") ON "Chat" TO :"documents_role";
GRANT UPDATE (project_id, updated_at) ON forms,database_entities TO :"documents_role";
-- The upstream messages repository owns text, thread state and reactions.
GRANT INSERT,UPDATE ON comms_messages,comms_message_threads TO :"documents_role";
GRANT SELECT,INSERT,DELETE ON comms_reactions,comms_entity_mentions TO :"documents_role";
GRANT INSERT,DELETE ON comms_attachments TO :"documents_role";
GRANT SELECT ON migrated_comment_id,migrated_comment_thread_id TO :"documents_role";
GRANT SELECT (macro_user_id,first_name,last_name) ON macro_user_info TO :"documents_role";
GRANT SELECT (id,email) ON macro_user TO :"documents_role";
GRANT SELECT (macro_user_id,email,is_verified) ON macro_user_email_verification TO :"documents_role";
GRANT SELECT (email) ON "BlockedEmail" TO :"documents_role";
GRANT SELECT, INSERT ON comms_channels TO :"documents_role";
GRANT INSERT ON comms_channel_participants TO :"documents_role";
-- The upstream channel patch names all five columns even for rename-only
-- requests. The private route rejects team conversions and auto-join.
GRANT UPDATE (name,channel_type,team_id,auto_join_team,updated_at) ON comms_channels TO :"documents_role";
GRANT UPDATE (role,joined_at,left_at), DELETE ON comms_channel_participants TO :"documents_role";
GRANT INSERT ON comms_activity TO :"documents_role";
GRANT SELECT (id,entity_type,entity_id,actor_id,occurred_at,action,action_payload) ON activity_events TO :"documents_role";
GRANT SELECT (channel_id,kind,user_id,bot_id) ON comms_channel_agents TO :"documents_role";
GRANT INSERT ON document_sub_type TO :"documents_role";
-- Creating a task binds its completion catalog (trigger on document_sub_type)
-- and completing one checks its blockers and the owner's or team's policy;
-- those triggers run as the writing login.
GRANT SELECT, INSERT ON task_catalog_bindings TO :"documents_role";
GRANT SELECT ON task_catalog_binding_backfill, task_dependency_edges TO :"documents_role";
GRANT SELECT (prevent_completing_blocked_tasks) ON team TO :"documents_role";
-- Team numbering and the canonical managed team share use the same transaction.
GRANT SELECT, INSERT ON team_task,team_task_counter TO :"documents_role";
GRANT UPDATE (last_task_num,updated_at) ON team_task_counter TO :"documents_role";
GRANT UPDATE (team_share_access_level,team_share_team_id,team_share_revision,"updatedAt") ON "SharePermission" TO :"documents_role";
GRANT SELECT ("chatId","sharePermissionId") ON "ChatPermission" TO :"documents_role";
GRANT SELECT ("threadId","sharePermissionId") ON "EmailThreadPermission" TO :"documents_role";
GRANT SELECT (id,user_id,share_permission_id) ON call_entities,external_chat TO :"documents_role";
GRANT SELECT (id,owner_user_id,share_permission_id) ON initiative TO :"documents_role";
GRANT SELECT (id,owner_id,share_permission_id) ON agent_session TO :"documents_role";
GRANT SELECT (user_id,share_permission_id) ON database_entities TO :"documents_role";
GRANT SELECT ON property_definitions,property_options,entity_properties TO :"documents_role";
GRANT INSERT, UPDATE ON entity_properties TO :"documents_role";
-- PostgreSQL requires UPDATE privilege on a column for option validation's
-- FOR KEY SHARE. The application has no definition/option-management routes.
GRANT UPDATE (id) ON property_definitions,property_options TO :"documents_role";
GRANT DELETE ON entity_access, source_items TO :"documents_role";
GRANT USAGE ON SEQUENCE "DocumentInstance_id_seq", entity_access_id_seq TO :"documents_role";
GRANT SELECT, INSERT, UPDATE ON workspace_sync.rooms, workspace_sync.media,
    workspace_sync.search_documents TO :"documents_role";
GRANT SELECT, INSERT, DELETE ON workspace_sync.updates TO :"documents_role";
GRANT SELECT, INSERT ON workspace_sync.peers TO :"documents_role";
-- The in-app projection runs as the outbox writer, in the grant transaction.
-- It never acknowledges hosted delivery. This service writes no share events.
SET LOCAL lock_timeout = '2s';
CREATE OR REPLACE TRIGGER workspace_direct_document_share
    AFTER INSERT ON public.entity_access_request_event
    FOR EACH ROW
    WHEN (NEW.request_id IS NULL AND NEW.payload #>> '{entity,entityType}' = 'document')
    EXECUTE FUNCTION workspace_sync.capture_direct_document_share();
-- Saved-view revision writes and the upstream deletion tombstone trigger.
GRANT SELECT, INSERT, DELETE ON saved_view TO :"documents_role";
GRANT UPDATE (name, config, shared_team_id, revision, updated_at) ON saved_view TO :"documents_role";
GRANT SELECT ON saved_view_position TO :"documents_role";
GRANT SELECT, INSERT ON saved_view_tombstone TO :"documents_role";
COMMIT;
