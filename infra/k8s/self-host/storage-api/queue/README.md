# PostgreSQL queues for storage

This optional component sets `DSS_QUEUE_BACKEND=postgres`. DSS then keeps the
queues it both produces and consumes in MacroDB's `workspace_queue` schema
([`pg_queue`](../../../../../crates/pg_queue/AGENTS.md)) instead of SQS:

| Queue | Producer | Consumer |
| --- | --- | --- |
| `reminder_dispatch` | the sweep, and DSS's minutely tick | reminder dispatch worker |
| `calendar_reminder_dispatch` | the sweep, and DSS's minutely tick | calendar reminder dispatch worker |
| `webhook_event` | webhook Kafka ingestion | webhook delivery worker |
| `document_delete` | hosted permanent deletion, folder purge, legacy user purge | delete document worker |

Each queue keeps its SQS visibility timeout and receive limit. Webhook events
keep one FIFO group per webhook. Every DSS replica schedules the minutely
dispatch tick that EventBridge sends on AWS; replicas share one tick per
minute. Other queues (notifications, search, contacts, mail) still use SQS.

## Enable

1. Apply the `create_workspace_queue` MacroDB migration as the migration owner.
2. Apply [`grants.sql`](grants.sql) to DSS's dedicated login after the
   [runtime grants](../runtime/grants.sql):
   `psql -X -v storage_role=<login> -f grants.sql`.
3. Add `self-host/storage-api/queue` under `components:` in the release
   overlay and roll `workspace-storage`.

With `DSS_QUEUE_BACKEND=postgres` the reminder, calendar reminder and webhook
workers start even with `DSS_SQS_CONSUMERS_ENABLED=false`. Leave that switch
false in an installation using in-app notifications or the private Drive
upload and lifecycle backends; DSS refuses to start otherwise. Then hosted
permanent deletion stays unavailable and the delete document worker does not
run. Its cleanup lists and deletes unversioned object prefixes, which a
versioned private bucket identity must not allow. Only an installation
without those backends may set it to `true` to run hosted permanent deletion
on this queue.

Related settings:

- `DSS_IN_APP_NOTIFICATIONS_ENABLED=true` (the
  [connections component](../../connections/README.md)) makes reminders
  persist and publish their notifications in-app. Without it they go to the
  SQS notification queue and fail.
- `CALENDAR_REMINDER_DISPATCH_ENABLED=true` delivers calendar reminders.
  Unset, the worker consumes the ticks without sending anything.
- Email reminders and calendar reminders need mail or calendar data. With
  neither connected the sweeps find nothing due.
- The webhook ingestion consumer subscribes to the topics listed in the
  [webhook crate](../../../../../crates/webhook/AGENTS.md); create them or
  allow auto-creation. Deliveries need egress to each webhook's HTTPS
  endpoint, which the base network policy does not grant. Without it every
  attempt fails as retryable until the delivery is exhausted.
- `WEBHOOK_QUEUE_MAX_MESSAGES`, `WEBHOOK_QUEUE_WAIT_TIME_SECONDS`,
  `QUEUE_MAX_MESSAGES` and `QUEUE_WAIT_TIME_SECONDS` size the webhook and
  delete receives on either transport.

## Operate

Each receive claims visible messages; a message left unacknowledged
reappears after its timeout. After its last allowed delivery a message moves
to `workspace_queue.dead_letters`, where it stays until an operator removes
it. As the MacroDB owner:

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

A replayed webhook event leaves its webhook's group, so it can be delivered
out of order; the delivery table still suppresses duplicates. Never set
`visible_at` on a grouped message by hand: a group delivers only the message
DSS made visible.

Back up the schema with the rest of MacroDB. Each worker claims about once a
second while idle, and each claim walks the dead index entries its queue left
since the last vacuum. The table vacuums after every thousand dead rows, but a
long transaction or a running `pg_dump` on MacroDB keeps vacuum from removing
them, so polls slow down for as long as it runs. Watch `n_dead_tup` for
`workspace_queue.messages` in `pg_stat_user_tables` after large bursts.

## Roll back

Remove the component and roll `workspace-storage`. DSS returns to SQS and,
with `DSS_SQS_CONSUMERS_ENABLED=false`, runs none of these workers. Messages
left in `workspace_queue` stay there and are picked up again if the component
returns; reminder firings are re-swept from their reminders either way.
Revoking the grants is optional. Do not drop the schema: the migration owns it.
