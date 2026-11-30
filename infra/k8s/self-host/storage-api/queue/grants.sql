-- Optional. Apply after the runtime grants and before DSS_QUEUE_BACKEND=postgres.
-- Run in MacroDB as its owner: psql -X -v storage_role=<service login> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Send, claim (SELECT ... FOR UPDATE, then a receive count and visibility
-- update), acknowledge, and move exhausted messages to the dead letters.
-- The identity sequence and the other columns are never written directly.
GRANT USAGE ON SCHEMA workspace_queue TO :"storage_role";
GRANT SELECT,
      INSERT (queue, body, group_key, deduplication_key, visible_at),
      UPDATE (receive_count, visible_at),
      DELETE
    ON workspace_queue.messages TO :"storage_role";
GRANT INSERT (id, queue, body, group_key, deduplication_key, receive_count, enqueued_at)
    ON workspace_queue.dead_letters TO :"storage_role";
COMMIT;
