# Employee Mail (IMAP/SMTP)

This optional component runs upstream `email_service` as `workspace-email`
(API) and `workspace-email-workers` (`pubsub_workers`: the IMAP engine's
account actors, mailbox sync, sends and projection) in its IMAP-only
self-hosted mode, and routes the app's `/email` prefix to it. Each employee
sees their own company mailbox in Mail. The design and the dependency map are
in [`docs/design/selfhost-imap-mail.md`](../../../../docs/design/selfhost-imap-mail.md).

Owners and admins save an employee's mailbox in **Employees** (see
[workspace-auth](../../../../services/workspace-auth/README.md#invitation-behavior)).
After **Verify and save**, `workspace-auth` calls
`POST /internal/workspace-employees/mail` here; the service reads the saved
row, opens the sealed connection and creates the employee's IMAP inbox, or
reconnects the existing one when the password changed (the old
synchronization is fenced). Employees cannot connect accounts themselves;
Gmail and Outlook stay off.

What replaces the hosted dependencies (`services/email_service/src/selfhost.rs`):

| Hosted | Here |
| --- | --- |
| SQS queues | `EMAIL_QUEUE_BACKEND=postgres`: `workspace_queue` (queue names `email_*`) |
| KMS credential key | `IMAP_CREDENTIAL_CIPHER=sealed`: AES-256-GCM key file `IMAP_CREDENTIAL_KEYS` |
| CloudFront attachment URLs, presigned uploads | `EMAIL_ATTACHMENT_URLS=service`: signed `/email/selfhost/files/…` and `/email/selfhost/uploads/…` on this service, objects in a private bucket |
| PostHog `enable-imap-connections` | not used: links come only from the internal route. `FEATURE_FLAGS_ENABLED` lists `contacts-list-writes`, because the workers read the newer contact messages |
| SQS notification queue | `EMAIL_NOTIFICATION_INGRESS=in_app`: stored in MacroDB and pushed to open apps through the connection gateway, as DSS's in-app notifications |
| deadsimple.email (agent teammates) | `AGENT_MAILBOXES_ENABLED=false`: never called |

**Departures.** When an employee leaves the team, `workspace-auth` calls
`POST /internal/workspace-employees/mail/disconnect`; `node main.mjs offboard`
calls it too when `WORKSPACE_EMAIL_SERVICE_URL` and `INTERNAL_API_KEY` are
set in the operator job (the email service admits only pods labelled
`app: workspace-auth`; without that the call fails with a warning and the
sweep below catches up). Every five minutes the API also disconnects any IMAP
inbox whose owner has no saved connection (team removal deletes it) or whose
address is blocked (offboarded). Disconnecting stops synchronization, removes
the saved password and engine state, then purges the inbox and its
`email_links` row, with everything keyed on it. The provider mailbox is not
touched.

**New-mail notifications** go to the inbox's owner (and anyone the owner
shared the inbox with), stored with the notification service's tables and
shown by the app's notification list (the
[notifications](../notifications/README.md) component) and live through the
connection gateway. The recipient's mutes, unsubscribes and per-type settings
apply. There is no mobile push or email digest.

## Enable

1. Migrations: `create_workspace_queue`, `workspace_managed_employees` and
   upstream's IMAP migrations (all in `crates/macro_db/macro_db_client/migrations`).
2. Login: a dedicated non-owner login (for example `pilot_email`) with
   `CONNECTION LIMIT 32` for simultaneous rollout overlap (see below). Run the
   [compatibility bootstrap](../upgrade/README.md#public-runtime-grants) for
   the new login, then as the migration owner:

   ```sh
   psql -X "$OWNER_URL" -v email_role=pilot_email -v owner_role="$MIGRATION_OWNER" \
     -f infra/k8s/self-host/mail/grants.sql
   ```

3. Bucket: a private, unversioned bucket for attachment copies and draft
   uploads, no public access or CORS, and an identity limited to
   `GetObject`, `PutObject`, `DeleteObject` and `HeadObject` on it.
4. Secrets (create with the installation's secret manager):

   | Secret | Key | Value |
   | --- | --- | --- |
   | `workspace-email-config` | `DATABASE_URL` | MacroDB as the login above, `sslmode=verify-full&sslrootcert=/trust/ca.crt` |
   | | `ATTACHMENT_BUCKET` | The bucket above |
   | | `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | The object endpoint (HTTPS) and the bucket identity |
   | `workspace-email-secrets` | `IMAP_CREDENTIAL_KEYS` | `{"current":1,"keys":{"1":"<32 random bytes, standard base64>"}}` |
   | `workspace-employee-credentials` (existing) | `encryption-key` | The key `workspace-auth` already seals connections with |

   The pods also read `workspace-auth-config` (JWT secret, issuer,
   audience), `workspace-storage-config` (`INTERNAL_API_KEY`,
   `MACRO_API_TOKEN_ISSUER`) and `workspace-storage-secrets` (token public
   key and two unused placeholder files), and their certificate for
   [internal gRPC](../internal-rpc/README.md) from
   `workspace-internal-rpc-email`. Keep `IMAP_CREDENTIAL_KEYS` with the
   database recovery material: without it saved mailbox passwords cannot be
   read and every employee must be saved again.
5. Image: build [`email.Dockerfile`](email.Dockerfile) (both binaries) and
   pin its digest for both Deployments; set `replicas: 1` on each.
6. Overlay: add `self-host/mail` under `components:` with `storage-api`,
   `storage-api/browser-graphql`, `storage-deps` and `connections`. Add both pods (`app in (workspace-email,
   workspace-email-workers)`) to the installation's database and
   object-storage egress policies. The component adds Dragonfly, Kafka, DSS
   and connection-gateway peers, the gateway and auth callers, and
   [provider egress](provider-egress.yaml) to Zoho EU's IMAP and SMTP hosts.
   With the [agents](../agents/README.md#mail-and-calendar) component, add
   `self-host/agents/mail` so agents can read and send mail.
7. Web: build the self-hosted bundle with `VITE_ENABLE_SELF_HOST_MAIL=true`.
8. Existing saved connections: open each employee's **Mail and calendar** and
   save again, or have an operator call the internal route once per employee.

## Connection budget

Upstream sizes its pools for many replicas (with `ENVIRONMENT=prod` up to
34 connections for the API and 54 for the workers). The component caps each
pool per Deployment; `0` or unset keeps the upstream size:

| Pool | Setting | API | Workers |
| --- | --- | --- | --- |
| Service (workers: shared by every worker loop) | `EMAIL_DB_MAX_CONNECTIONS` | 3 | 3 |
| Backfill (CRM contact population) | `EMAIL_BACKFILL_DB_MAX_CONNECTIONS` | — | 1 |
| Dedicated CRM population | `CRM_POPULATION_QUEUE_WORKERS` | — | 2 |
| IMAP engine | `IMAP_ENGINE_DB_MAX_CONNECTIONS` | 2 | 3 |
| Postgres queues | `EMAIL_QUEUE_DB_MAX_CONNECTIONS` | 1 | 1 |
| **Total** | | **6** | **10** |

One API and one worker can use all 16 connections. Two of each need 32.
Check the login limit and the database's total capacity before a rollout.
The population pool has a minimum maximum of one even with no consumers.

The worker engine needs at least 3: one held by LISTEN, one for account
state loads (the engine sizes its load slots from the pool) and one for
heartbeats, saves and cleanup. Fewer risks lost account leases. The worker
loops (sync, drafts, commands, projection, lifecycle with four claims,
settings, catch-up, parked-work recovery, CRM) each hold a connection only
for one claim or write and then wait; with three connections they queue for
up to sqlx's 30-second acquire timeout and retry on the next tick. Only one
backfill and no Gmail or Outlook consumers run (`*_QUEUE_WORKERS`). The
queue pool also serves the population consumers alongside the link-manager,
scheduled, backfill and stored-file delete pollers. Raise the shared pool if
logs show pool acquire timeouts; a rollout briefly runs two pods of each.

## What the gateway does

- `/email/…` reads use the read verifier, writes need the exact `Origin`;
  only the checked cookie and an allowlist of headers reach the service.
- `GET /email/selfhost/files/{key}` (signed downloads) passes the
  [media session check](../media-session/README.md), so images and opened
  downloads work without an `Origin`.
- `PUT /email/selfhost/uploads/{key}` (signed draft uploads) needs the
  exact `Origin`; bodies up to 26 MiB.
- Service-key routes (`/internal`), Gmail and Outlook webhooks, agent
  teammates' mail, read-receipt pixels, Swagger and health answer 404.

## Check

Render an overlay with this component, extract the
`workspace-gateway-nginx` and `workspace-meeting-routes` ConfigMaps and run
[`test_gateway.py`](test_gateway.py) in a Linux container with Nginx (see
its docstring). Rust: `cargo test -p sqs_pg_connector -p sealed_credentials`
and `cargo test -p email_service --lib selfhost` against a migrated
database.

Release check (from the pilot gap list): receive a message at a test
employee's provider inbox, open it in Mail, reply, and confirm the
recipient gets it exactly once; repeat with a second employee and confirm
neither sees the other's mail; replace one employee's password and confirm
the old synchronization stops.

With [Drive files](../storage-api/drive-files/README.md), open a PDF
attachment by clicking its filename. Check that the signed Mail download,
Drive reservation and private PUT stay on the workspace origin. Verify the
viewer opens the copy in **My Files** under the reader's normal Drive
permissions. The separate download button must not create another copy.

## Gaps

- **No mobile push or email notifications**; in-app only.
- **Contacts:** the PostgreSQL profile runs the upstream contacts and
  outbox workers in the mail worker process. They share its database pool,
  consume `email_contacts` and publish directory invalidations. Deploy the
  worker before the API. Existing legacy messages do not reconstruct prior
  list membership. Monitor queue age and dead letters during catch-up.
- **Mail search:** [unified search](../../../../crates/search/search_service/SELF_HOST_SEARCH.md)
  reads mail directly. Apply `self_host_search_grants.sql` to the storage
  role. Keep `email_search_event` for rollback and monitor its growth.
- **CRM:** [policy authoring](../storage-api/data-workflows/crm-email-workers/README.md)
  and [company enrichment](crm-enrichment/README.md) are separate opt-ins.
  Neither requires general internet access for the workers.
- **Attachment previews** follow the Drive file type, size and converter
  limits. Qualify the browser upload path above before rollout.
- **Calendar** (CalDAV) is separate work. For it, `CALDAV_ITIP_QUEUE=true`
  enables `POST /internal/links/{linkId}/scheduling-messages` (send an iMIP
  invitation, cancellation or reply from the employee's inbox) and queues
  received `REQUEST`, `REPLY`, `CANCEL` and `COUNTER` messages on
  `calendar_caldav_itip`. Keep it off until the calendar consumes that queue.

## Operate

Queue backlog, as the MacroDB owner:

```sql
SELECT queue, count(*), min(enqueued_at) FROM workspace_queue.messages
WHERE queue LIKE 'email\_%' GROUP BY queue;
-- Do not discard queued events; they are needed for catch-up.
SELECT queue, count(*) FROM workspace_queue.dead_letters
WHERE queue LIKE 'email\_%' GROUP BY queue;
```

## Rollback

Remove the component and roll the gateway and auth. Scale both email
Deployments to zero; inboxes, mail and engine state stay in MacroDB and the
bucket. Revoke the login's grants before dropping it.
