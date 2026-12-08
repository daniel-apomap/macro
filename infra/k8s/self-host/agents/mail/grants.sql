-- Repeatable grants for the agent harness login with agents/mail. Run in
-- MacroDB as the role that owns the tables and runs migrations, after the
-- mail migrations (create_workspace_queue):
--   psql -X "$OWNER_URL" -v agents_role=pilot_agents \
--     -f infra/k8s/self-host/agents/mail/grants.sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- SendEmail and SendConfirmedEmail queue the send on email_scheduled. Send
-- only: no claim, update or delete. The insert's ON CONFLICT reads the
-- deduplication index's columns.
GRANT USAGE ON SCHEMA workspace_queue TO :"agents_role";
GRANT INSERT (queue, body, group_key, deduplication_key, visible_at),
      SELECT (queue, deduplication_key)
    ON workspace_queue.messages TO :"agents_role";

COMMIT;
