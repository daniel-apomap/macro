# pg_queue

## What it is

Self-hosting infrastructure: a PostgreSQL message queue with the SQS
semantics Macro's queue workers rely on (visibility timeout, receive limit
and dead letters, delay, FIFO groups, deduplication), for installations
without SQS. No database extension is needed.

## Start here

- `src/lib.rs`: `PgQueue` and the claim query. The crate docs state the
  delivery semantics.
- `crates/macro_db/macro_db_client/migrations/*_create_workspace_queue.sql`: the
  `workspace_queue` schema.

## Scope

- Owns: the transport over `workspace_queue.messages` and
  `workspace_queue.dead_letters`.
- Not here: message formats and port adapters. Each consumer wraps a
  `PgQueue` behind its domain's queue port, next to its SQS adapter
  (`services/document_storage_service/src/outbound/queues.rs`).

## Boundaries

- Depends on: `sqlx` only; never a domain crate.
- Used by: `document_storage_service` with `DSS_QUEUE_BACKEND=postgres`.

## Checks

- `cargo test -p pg_queue` (`SQLX_OFFLINE` unset, migrated MacroDB).

## Gotchas

- A receipt names one delivery. A message delivered again after its
  visibility timeout no longer answers to the older receipt, so a delete or
  visibility change with it returns `false` instead of touching the message.
- Only a group's oldest message has a `visible_at`; claims never read the
  rest. Every statement that adds or removes grouped messages runs under the
  group's advisory lock and then promotes the oldest (`promote_group_heads`);
  a new path that skips either strands the group. A grouped message's delay
  is ignored, as in SQS FIFO.
- Deduplication holds only while the matching message is in the queue,
  not for a fixed window as in SQS.
- Dead letters are kept until an operator deletes them; the
  [queue component](../../infra/k8s/self-host/storage-api/queue/README.md)
  shows how to inspect and replay them.
