-- Native editor writer. Apply after ../runtime/grants.sql, as the MacroDB owner:
-- psql -X -v storage_role=<non-owner DSS login> -f grants.sql
-- Apply only in a dedicated self-host database. Keep room DML on the
-- workspace-documents login and DSS permanent deletion disabled.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Native creators use the ordinary document/version, share and history writes.
GRANT INSERT (id, owner, name, "fileType", "projectId", "createdAt", "updatedAt"),
      UPDATE (name, "uploaded", "contentState", "contentLocation", "updatedAt")
    ON "Document" TO :"storage_role";
GRANT INSERT ("documentId", sha, "createdAt", "updatedAt"), SELECT ("createdAt")
    ON "DocumentInstance" TO :"storage_role";
GRANT USAGE ON SEQUENCE "DocumentInstance_id_seq" TO :"storage_role";
GRANT SELECT, INSERT ON "DocumentPermission" TO :"storage_role";
GRANT INSERT (item_id, item_type, last_accessed), UPDATE (last_accessed),
      SELECT (item_id, item_type)
    ON "ItemLastAccessed" TO :"storage_role";

-- The shared document metadata query references the BOM, modification data
-- and view location even for a native room.
GRANT SELECT (id, "documentBomId", sha, path) ON "BomPart" TO :"storage_role";
GRANT SELECT ("documentInstanceId", "modificationData")
    ON "DocumentInstanceModificationData" TO :"storage_role";
GRANT SELECT (user_id, document_id, location) ON "UserDocumentViewLocation" TO :"storage_role";

-- The canonical document access check references inherited email and
-- discussion grants even when the room has no such attachments.
GRANT SELECT (document_id, email_attachment_id) ON document_email TO :"storage_role";
GRANT SELECT (id, message_id) ON email_attachments TO :"storage_role";
GRANT SELECT (id, thread_id) ON email_messages TO :"storage_role";
GRANT SELECT (entity_type, entity_id, message_id) ON comms_attachments TO :"storage_role";

-- Native creators also check team numbering on non-task documents.
GRANT SELECT (document_id, team_id, task_num), INSERT (team_id, document_id, task_num)
    ON team_task TO :"storage_role";
GRANT INSERT (document_id, sub_type) ON document_sub_type TO :"storage_role";
GRANT SELECT (team_id, last_task_num), INSERT (team_id, last_task_num),
      UPDATE (last_task_num, updated_at)
    ON team_task_counter TO :"storage_role";
GRANT UPDATE (team_share_access_level, team_share_team_id, team_share_revision, "updatedAt")
    ON "SharePermission" TO :"storage_role";
-- The guarded team-share statement references these branches even when
-- it is called for a task. This grants no writes on them.
GRANT SELECT ("chatId", "sharePermissionId") ON "ChatPermission" TO :"storage_role";
GRANT SELECT ("threadId", "sharePermissionId") ON "EmailThreadPermission" TO :"storage_role";
GRANT SELECT (id, user_id, share_permission_id) ON call_entities, external_chat TO :"storage_role";
GRANT SELECT (owner_id, share_permission_id) ON agent_session TO :"storage_role";
GRANT SELECT (database_id, user_id, share_permission_id) ON database_entities TO :"storage_role";

-- Attach or set only task property values. Option validation takes row
-- locks; PostgreSQL needs UPDATE privilege on at least one column to do so.
GRANT INSERT (id, entity_id, entity_type, property_definition_id, "values"),
      UPDATE ("values", updated_at)
    ON entity_properties TO :"storage_role";
GRANT SELECT ON property_options TO :"storage_role";
GRANT UPDATE (id) ON property_definitions, property_options TO :"storage_role";

-- Share's existing owner-only mutation writes both link columns. Switching
-- to Off or Team also clears the document's standalone non-owner user grants.
GRANT UPDATE ("linkShare", "linkShareAccessLevel")
    ON "SharePermission" TO :"storage_role";
GRANT DELETE ON entity_access TO :"storage_role";

-- Compensate a failed creation using the existing staged document cleanup.
-- DELETE is a table privilege. Do not expose a general purge route or grant
-- DELETE on workspace_sync; the Document foreign key cleans up the room.
GRANT DELETE ON "Document", entity TO :"storage_role";
COMMIT;
