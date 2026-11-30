-- Apply in MacroDB as its migration owner, after ../grants.sql.
-- Pass -v storage_role=<the same dedicated workspace-storage login>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The first team share attaches a private permission row. Later edits and
-- clearing the team share update its canonical state, not its link settings.
GRANT UPDATE (share_permission_id) ON database_entities TO :"storage_role";
GRANT UPDATE (team_share_access_level, team_share_team_id, team_share_revision, "updatedAt")
    ON "SharePermission" TO :"storage_role";

-- PostgreSQL checks every branch of the shared team-share facts query, even
-- for a database ID. The base role already covers the other branches, and
-- the base data-workflows grants already allow channel and team grant DML.
GRANT SELECT ("documentId", "sharePermissionId") ON "DocumentPermission" TO :"storage_role";
GRANT SELECT ("chatId", "sharePermissionId") ON "ChatPermission" TO :"storage_role";
GRANT SELECT ("threadId", "sharePermissionId") ON "EmailThreadPermission" TO :"storage_role";
GRANT SELECT (id, user_id, share_permission_id) ON call_entities, external_chat TO :"storage_role";
GRANT SELECT (owner_id, share_permission_id) ON agent_session TO :"storage_role";

-- The read handlers share the existing Database row lock and entity_access
-- reads. They do not write requests or read or write the delivery outbox.
GRANT SELECT (id, entity_type, entity_id, requester_id, requested_level, status, revision,
              created_at, updated_at, resolved_at, granted_level, retry_after, requested_by_agent)
    ON entity_access_request TO :"storage_role";
COMMIT;
