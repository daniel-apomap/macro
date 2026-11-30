-- Message queues for installations without SQS (crates/pg_queue). Only DSS
-- with DSS_QUEUE_BACKEND=postgres uses them. Everything here is new, so no
-- existing table is locked or scanned.
CREATE SCHEMA workspace_queue;
REVOKE ALL ON SCHEMA workspace_queue FROM PUBLIC;

-- One row per message not yet acknowledged; acknowledging deletes it. The
-- identity orders a group's messages by when the database accepted them, as
-- SQS FIFO does, whatever the senders' clocks say. Only a group's oldest
-- message has a visible_at; the rest wait with none until it is gone.
CREATE TABLE workspace_queue.messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    queue text NOT NULL,
    body text NOT NULL,
    group_key text,
    deduplication_key text,
    receive_count integer NOT NULL DEFAULT 0 CHECK (receive_count >= 0),
    enqueued_at timestamptz NOT NULL DEFAULT now(),
    visible_at timestamptz,
    CHECK (group_key IS NOT NULL OR visible_at IS NOT NULL)
)
-- Every message is updated on receipt and then deleted, and each idle poll
-- walks the dead index entries left in its queue's range until a vacuum
-- removes them. Vacuum after a fixed number of dead rows, not a fraction.
WITH (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 1000);

-- A receive claims one queue's oldest visible messages.
CREATE INDEX messages_visible ON workspace_queue.messages (queue, visible_at, id);

-- Finds a group's oldest message when the one before it goes.
CREATE INDEX messages_group ON workspace_queue.messages (queue, group_key, id)
    WHERE group_key IS NOT NULL;

-- A send whose key matches a message still in its queue is dropped.
CREATE UNIQUE INDEX messages_deduplication ON workspace_queue.messages (queue, deduplication_key)
    WHERE deduplication_key IS NOT NULL;

-- Messages that reached their queue's receive limit, kept for an operator to
-- inspect, replay or delete. Nothing removes them automatically.
CREATE TABLE workspace_queue.dead_letters (
    id bigint PRIMARY KEY,
    queue text NOT NULL,
    body text NOT NULL,
    group_key text,
    deduplication_key text,
    receive_count integer NOT NULL,
    enqueued_at timestamptz NOT NULL,
    dead_lettered_at timestamptz NOT NULL DEFAULT now()
);
