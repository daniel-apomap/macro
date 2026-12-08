-- Repeatable grants for the agent harness login with agents/calendar. Run in
-- MacroDB as the role that owns the tables and runs migrations, after the
-- *caldav* migrations:
--   psql -X "$OWNER_URL" -v agents_role=pilot_agents \
--     -f infra/k8s/self-host/agents/calendar/grants.sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Calendar reads and booking pages find the user's inboxes with a calendar
-- through this join (owned_inboxes in calendar_events). Which link has one
-- and its addresses only, never the sealed credential or sync state.
GRANT SELECT (link_id, calendar_user_addresses)
    ON calendar_caldav_credentials TO :"agents_role";

COMMIT;
