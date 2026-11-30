-- Add to the existing DSS grants, as MacroDB's owner. Use the same non-owner
-- service role: psql -X -v storage_role=<service login> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT SELECT (id, "isAgent") ON "User" TO :"storage_role";
GRANT SELECT (id, name, owner_id) ON team TO :"storage_role";
GRANT SELECT (team_id, user_id, team_role) ON team_user TO :"storage_role";
-- Postgres requires UPDATE on at least one ordinary column for FOR KEY SHARE.
-- Stage and favorite lock real team/membership rows. Grant only seat accounting
-- columns, not the identity, role, CRM permission, or plan columns.
GRANT UPDATE (seat_count) ON team TO :"storage_role";
GRANT UPDATE (seat_included) ON team_user TO :"storage_role";

GRANT SELECT, INSERT, DELETE,
      UPDATE (metadata, version, grants, deleting, revision, totp_key_id, cleanup_due_at, deleted_at)
    ON password_item_entities TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (name, parent_id) ON password_folders TO :"storage_role";
GRANT SELECT, INSERT, DELETE ON password_item_favorites, password_import_activity TO :"storage_role";
GRANT SELECT, INSERT ON password_activity, password_team_lifecycle TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (completed_at) ON password_write_intents TO :"storage_role";
GRANT SELECT, INSERT, UPDATE (state, cleanup_after, cleanup_started_at, erased_at, cleanup_retry_after)
    ON password_totp_enrollments TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (retry_after) ON password_totp_cleanup_candidates TO :"storage_role";
GRANT SELECT, UPDATE (team_id, key_id) ON password_totp_cleanup_cursor TO :"storage_role";

-- The existing cleanup task still checks the outbox. Do not grant new agent
-- requests, approvals or outbox insertion in the human-only profile.
GRANT SELECT, UPDATE (delivered_at, attempts, retry_after) ON password_agent_access_events TO :"storage_role";
COMMIT;
