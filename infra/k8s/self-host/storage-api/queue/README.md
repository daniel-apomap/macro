# PostgreSQL queues for storage

Sets `DSS_QUEUE_BACKEND=postgres`, so DSS keeps the queues it both produces
and consumes in MacroDB's `workspace_queue` schema
([`pg_queue`](../../../../../crates/pg_queue/AGENTS.md)) instead of SQS:
`reminder_dispatch`, `calendar_reminder_dispatch`, `webhook_event` and
`document_delete`. Each keeps its SQS visibility timeout and receive limit;
webhook events keep one FIFO group per webhook. Replicas share one minutely
dispatch tick. Other queues still use SQS.

## Enable

1. Apply the `create_workspace_queue` migration as the migration owner.
2. Apply [`grants.sql`](grants.sql) as the owner:
   `psql -X -v storage_role=<DSS login> -f grants.sql`.
3. Add `self-host/storage-api/queue` to the overlay and roll `workspace-storage`.

The reminder, calendar reminder and webhook workers start even with
`DSS_SQS_CONSUMERS_ENABLED=false`. Keep that switch off with in-app
notifications or the private Drive backends (DSS refuses to start
otherwise); the delete worker then does not run, because it deletes
unversioned prefixes.

- `DSS_IN_APP_NOTIFICATIONS_ENABLED=true` ([connections](../../connections/README.md))
  keeps reminder notifications in-app; without it they fail on SQS.
- `CALENDAR_REMINDER_DISPATCH_ENABLED=true` sends calendar reminders.
- Webhook delivery needs the [webhook crate's](../../../../../crates/webhook/AGENTS.md)
  Kafka topics and egress to each endpoint; without egress, attempts fail
  until exhausted.

## Operate

An unacknowledged message reappears after its timeout. After its last
delivery it moves to `workspace_queue.dead_letters` until an operator acts.
As the MacroDB owner:

```sql
SELECT queue, count(*), min(enqueued_at) FROM workspace_queue.messages GROUP BY queue;
SELECT queue, count(*), max(dead_lettered_at) FROM workspace_queue.dead_letters GROUP BY queue;

-- Requeue one dead letter after fixing its cause, outside any group.
WITH replay AS (
    DELETE FROM workspace_queue.dead_letters WHERE id = :id
    RETURNING queue, body
)
INSERT INTO workspace_queue.messages (queue, body, visible_at)
SELECT queue, body, now() FROM replay;
```

A replayed webhook event can arrive out of order; deliveries stay
deduplicated. Never set `visible_at` on a grouped message by hand. A long
transaction or `pg_dump` delays vacuum and slows polls; watch `n_dead_tup`
for `workspace_queue.messages`.

## Roll back

Remove the component and roll `workspace-storage`. Messages stay in
`workspace_queue` and resume if the component returns; reminders are
re-swept either way. Do not drop the schema.
