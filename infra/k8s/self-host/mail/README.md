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
| PostHog `enable-imap-connections` | not used: links come only from the internal route |

## Enable

1. Migrations: `create_workspace_queue`, `workspace_managed_employees` and
   upstream's IMAP migrations (all in `crates/macro_db_client/migrations`).
2. Login: a dedicated non-owner login (for example `pilot_email`). With
   `ENVIRONMENT=prod` the pools are fixed upstream: the API holds up to 34
   connections (20 service, 10 engine, 4 queue) and the workers up to 54
   (15 shared, 25 backfill, 10 engine, 4 queue); minimums are 3 + 3 + 3.
   Check the managed database's connection limit before installing. Run the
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
   key and two unused placeholder files). Keep `IMAP_CREDENTIAL_KEYS` with the
   database recovery material: without it saved mailbox passwords cannot be
   read and every employee must be saved again.
5. Image: build [`email.Dockerfile`](email.Dockerfile) (both binaries) and
   pin its digest for both Deployments; set `replicas: 1` on each.
6. Overlay: add `self-host/mail` under `components:` with `storage-api`,
   `storage-api/browser-graphql`, `storage-deps` and `connections`. Add both pods (`app in (workspace-email,
   workspace-email-workers)`) to the installation's database and
   object-storage egress policies. The component adds Dragonfly, Kafka, DSS
   and connection-gateway peers, the gateway and auth callers, and
   [provider egress](provider-egress.yaml) to the four mail hosts.
7. Web: build the self-hosted bundle with `VITE_ENABLE_SELF_HOST_MAIL=true`.
8. Existing saved connections: open each employee's **Mail and calendar** and
   save again, or have an operator call the internal route once per employee.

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

## Gaps

- **No new-mail notifications** (`NOTIFICATIONS_ENABLED=false`): upstream
  sends them over the SQS notification queue, which has no consumer here.
- **Contacts, CRM contact lists and mail search** are not fed: their queues
  (`email_contacts`, `email_search_event`) keep messages in
  `workspace_queue` without a consumer. CRM company enrichment has no
  internet egress.
- **Open attachment as document** (Drive copy) is not qualified.
- **Removing a connection or offboarding** does not disconnect the inbox yet.
- **Calendar** (CalDAV) is separate work.

## Operate

Queue backlog, as the MacroDB owner:

```sql
SELECT queue, count(*), min(enqueued_at) FROM workspace_queue.messages
WHERE queue LIKE 'email\_%' GROUP BY queue;
-- Messages kept for consumers this installation does not run.
DELETE FROM workspace_queue.messages
WHERE queue IN ('email_contacts', 'email_search_event', 'email_notification_ingress');
```

## Rollback

Remove the component and roll the gateway and auth. Scale both email
Deployments to zero; inboxes, mail and engine state stay in MacroDB and the
bucket. Revoke the login's grants before dropping it.
