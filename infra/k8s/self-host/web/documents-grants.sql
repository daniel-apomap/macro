-- Run as the MacroDB owner after migrations. Pass the unprivileged runtime
-- role to psql with -v documents_role=... . Do not run as that role.
\set ON_ERROR_STOP on
BEGIN;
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
GRANT DELETE ON entity_access, source_items TO :"documents_role";
GRANT USAGE ON SEQUENCE "DocumentInstance_id_seq", entity_access_id_seq TO :"documents_role";
GRANT SELECT, INSERT, UPDATE ON workspace_sync.rooms, workspace_sync.media,
    workspace_sync.search_documents TO :"documents_role";
GRANT SELECT, INSERT, DELETE ON workspace_sync.updates TO :"documents_role";
GRANT SELECT, INSERT ON workspace_sync.peers TO :"documents_role";
COMMIT;
