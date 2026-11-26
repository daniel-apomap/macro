-- In addition to web/documents-grants.sql. Use the same non-owner role.
\set ON_ERROR_STOP on
BEGIN;
GRANT SELECT, INSERT, UPDATE ON call_meetings, call_participants, call_entities TO :"documents_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON calls, call_meeting_preparations TO :"documents_role";
GRANT SELECT, INSERT ON call_records, call_record_participants, call_record_guests,
    call_record_transcripts TO :"documents_role";
GRANT SELECT ON call_transcripts, call_guests, call_invitees, macro_user_info TO :"documents_role";
-- The common archival share-facts query reads the owner and permission
-- bindings across entity types. It does not need their content.
GRANT SELECT ("projectId", "sharePermissionId") ON "ProjectPermission" TO :"documents_role";
GRANT SELECT ("chatId", "sharePermissionId") ON "ChatPermission" TO :"documents_role";
GRANT SELECT ("threadId", "sharePermissionId") ON "EmailThreadPermission" TO :"documents_role";
GRANT SELECT (id, owner_user_id, share_permission_id) ON initiative TO :"documents_role";
GRANT SELECT (id, user_id, share_permission_id) ON external_chat TO :"documents_role";
GRANT SELECT (id, owner_id, share_permission_id) ON agent_session TO :"documents_role";
GRANT SELECT (database_id, user_id, share_permission_id) ON database_entities TO :"documents_role";
COMMIT;
