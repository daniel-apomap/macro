# Self-hosted employee mail (IMAP/SMTP)

Status: in progress (fork-only). Owner decisions: [self-hosted fork](../architecture/self-hosted.md).

## Goal

Each employee sees their own company mailbox (an EU provider reached over
IMAP and SMTP with an application password) in the existing Mail views:
threads, read state, reply, compose, send and attachments. The workspace
owner or an admin saves the connection in **Employees**; employees never
connect accounts themselves. No third-party cloud service is involved: no
SQS, KMS, CloudFront, Doppler, PostHog, Google or Microsoft.

Upstream already ships the engine (`crates/imap_engine`, run in process by
`email_service`) and the web UI already renders `provider: 'IMAP'` links. The
work is to run upstream `email_service` in an IMAP-only self-hosted mode and
to create each employee's link from the connection the admin saved.

## Runtime dependency map (IMAP links only)

What `email_service` (API) and `pubsub_workers` touch at startup or on an
IMAP path, and what replaces it here. "Constructed only" means a client is
built at startup but never called for IMAP links.

| Dependency | Where | IMAP use | Self-hosted replacement |
| --- | --- | --- | --- |
| PostgreSQL (MacroDB) | everywhere | links, mailbox work, projection, engine tables (`imap_*`) | Managed PostgreSQL; dedicated `pilot_email` login, [`grants.sql`](../../infra/k8s/self-host/mail/grants.sql). |
| SQS producers: link manager (interactive, maintenance), scheduled, backfill (CRM contact population), contacts, notification ingress, search events, Gmail queues | `sqs_client::SQS`, `SqsContactsQueue`, `SqsNotificationIngress` | Disconnect/purge (`DeleteMailbox` → link manager), send wake-ups, projection effects (contacts, CRM backfill) | `EMAIL_QUEUE_BACKEND=postgres`: every SQS client in the two processes is built with an in-process connector that serves the SQS JSON protocol from `pg_queue` (`crates/sqs_pg_connector`). Projection effects must not fail, or entity FIFO stalls. |
| SQS consumers (`sqs_worker::SQSWorker`) | `pubsub_workers` | link manager, scheduled, backfill | Same connector; the workers are unchanged. |
| Contacts, notifications and search | projection, thread reindex | contacts and search side effects | `pubsub_workers` embeds the contacts and outbox workers. `EMAIL_NOTIFICATION_INGRESS=in_app` routes new mail to in-app delivery. [PostgreSQL search](../../crates/search/search_service/SELF_HOST_SEARCH.md) reads synced mail directly. It does not consume `email_search_event`. |
| KMS (`KmsCipher`) | engine credential port | encrypts saved IMAP/SMTP passwords | `IMAP_CREDENTIAL_CIPHER=sealed`: AES-256-GCM (`sealed_credentials`) with a cluster-held key file from the Secret volume, same associated context (purpose, link, owner digest), behind the engine's `CredentialCipher` port. |
| S3 attachment bucket | attachment cache, draft uploads, draft transfer | downloads, compose attachments | UpCloud object storage (private bucket), unchanged S3 API. |
| CloudFront signer | `MailAttachmentFiles::url` | attachment download URLs | `EMAIL_ATTACHMENT_URLS=service`: HMAC-signed same-origin URLs served by email_service (`/email/selfhost/files`), plus a signed upload route replacing the browser's presigned S3 PUT. |
| Redis | API and workers connect at startup; Gmail/Graph request gates, calendar rate limit, Outlook health | none for IMAP (the engine has its own Postgres leases) | Dragonfly (`workspace-dragonfly`), required at startup. |
| Kafka | `MacroEventBrokerService` | `macro.email` events (sent, deleted, labels) for activity and search | `workspace-kafka`; the topic is created with the others. |
| Connection gateway | projection refresh | live inbox refresh in open browsers | `workspace-connection-gateway:8080` (installed). |
| Secrets Manager | `LocalOrRemoteSecret`, JWT key | secrets | `MACRO_SECRETS_DIRECTORY` flat Secret volume. |
| Doppler | `email_service_doppler_config` binary only | none | Not used; config is plain env. |
| PostHog | Outlook flags, contacts list writes, `enable-imap-connections`, mailbox action chunks | IMAP enrollment flag (public connect) | The PostgreSQL queue profile explicitly enables list-aware contact writes. Public connect stays off; employee links come only from the internal route, which does not read the user flag. |
| Google (Gmail API, Pub/Sub topic, Calendar, push keys) | constructed only | none | Endpoints pointed at a closed local port; `OVERRIDE_*` URLs. |
| Microsoft Graph, auth service (OAuth tokens) | constructed only | none | Closed port. |
| deadsimple.email (agent mailboxes) | startup webhook check, reconciler | none | `AGENT_MAILBOXES_ENABLED=false`: the check, relay, reconciler and walker never start. |
| SQS notification ingress | projection new-mail and reconnect notifications | new mail | `EMAIL_NOTIFICATION_INGRESS=in_app` ([below](#notifications)). |
| Thunderbird autoconfig, MX hints | engine discovery | public discovery only | Not reached: the internal route supplies fixed hosts. |
| DSS / SFS clients | contact photos | none for opening attachments | The browser uses the signed Mail download and the [private Drive upload](../../infra/k8s/self-host/storage-api/drive-files/README.md). Contact photos are Gmail/Outlook only. |
| Mail servers | engine transport (`egress_guard`) | IMAP 993, SMTP 465 | Cilium FQDN egress to Zoho EU's two mail hosts only. |

## Design

### Settings (env; the default keeps upstream behaviour)

Read in `services/email_service/src/config.rs`; composed in
`services/email_service/src/selfhost.rs`.

- `EMAIL_QUEUE_BACKEND` = `sqs` (default) | `postgres`.
- `IMAP_CREDENTIAL_CIPHER` = `kms` (default) | `sealed`; `sealed` reads the
  key file named by `IMAP_CREDENTIAL_KEYS` (a secret reference resolved
  through `MACRO_SECRETS_DIRECTORY`).
- `EMAIL_ATTACHMENT_URLS` = `cloudfront` (default) | `service`; `service`
  needs `EMAIL_PUBLIC_ORIGIN` (the workspace's https origin).
- `WORKSPACE_EMPLOYEE_MAIL` = `false` (default) | `true` enables the internal
  employee connect route and needs `WORKSPACE_EMPLOYEE_CREDENTIAL_KEY` (a
  secret reference to the key `workspace-auth` seals connections with).

### Queues

The SQS calls go through `aws_sdk_sqs::Client` in many upstream types
(`sqs_client::SQS`, `SQSWorker`, contacts and notification adapters, and type
aliases in the API context). Wrapping each as DSS does would touch dozens of
upstream signatures. Instead `crates/sqs_pg_connector` implements the AWS
SDK's own HTTP connector extension point for the SQS JSON protocol
(`SendMessage`, `SendMessageBatch`, `ReceiveMessage`, `DeleteMessage`,
`DeleteMessageBatch`, `ChangeMessageVisibility`) on `pg_queue`. Composition
builds the SQS clients of both processes with it; every queue URL the
processes use maps to a fixed `pg_queue` name with the SQS queue's visibility
timeout and receive limit. Unknown queue URLs answer `QueueDoesNotExist`, so
nothing silently reaches AWS. Message attributes are not stored (only Gmail
paths read them).

### Credential cipher

`crates/sealed_credentials` (shared with the calendar work, each service with
its own key file `{"current":1,"keys":{"1":"<base64 32 bytes>"}}`):
AES-256-GCM, random 96-bit nonce, AAD
`"macro-sealed-v1\0" || purpose || "\0" || object_id || "\0" ||
hex(sha256(owner))`. A sealed value is `key_id || version || nonce ||
ciphertext+tag`; rotation adds a key and switches `current`.
`imap_engine::outbound::crypto::SealedCredentialCipher` adapts it to the
engine's `CredentialCipher` port with purpose `imap-credentials-v1`. Every
failure is `CredentialsUnavailable` (transient): a local key mismatch is a
configuration incident, never one user's damaged credential, so accounts are
never parked for reconnect.

### Attachments

`MailAttachmentFiles` signs `{origin}/email/selfhost/files/{key}?e=&s=` (the
object key as one base64url segment, since the gateway refuses escaped
delimiters in paths) with
HMAC-SHA256 (subkey derived from `INTERNAL_API_KEY`); the route checks expiry
and signature and streams the private S3 object with the same
`Content-Disposition` rules. Draft uploads get
`{origin}/email/selfhost/uploads/{key}?…` carrying size, SHA-256, content type
and expiry; the route verifies the bytes, then writes them with the digest
as user metadata (`x-amz-meta-sha256`), and `verify_upload` compares size and
that metadata. This does not rely on the store's support for S3 additional
checksums (`x-amz-checksum-sha256`), which is unconfirmed for UpCloud object
storage; only this service writes the private bucket's draft keys. The
gateway still requires a signed-in session for both (the media session check
for downloads).

### Employee connection

`POST /internal/workspace-employees/mail` (internal key; only
`workspace-auth` is admitted by NetworkPolicy) takes `{userId, teamId}`.
email_service reads `workspace_employees.account` for that user and team,
opens the sealed connection (JWE `dir`/`A256GCM`) with the shared key, checks
the sealed `subject` and `team` match the row, maps `provider` to the fixed
hosts (the pilot allows only Zoho EU: `imappro.zoho.eu:993` and
`smtppro.zoho.eu:465`, implicit TLS) and calls the
upstream `ImapConnectionService::connect` with:

- actor `macro|<address>` and credential owner = the row's `subject`;
- `request_id` derived from the user and the sealed bytes, so retries of the
  same save are idempotent and a new save is a new attempt;
- `link_id` = the user's existing IMAP link, so a credential change is an
  upstream reconnect: generations advance and the old sync generation is
  fenced (engine invariant), the link and its mail are kept.

It answers `{linkId, syncGeneration, grantGeneration}`. The enrollment port
for this service instance always admits; the public routes keep the
PostHog-backed one (off). `workspace-auth` calls the route
after **Verify and save** succeeds (create and update) and reports a failure
without undoing the saved connection; the admin can save again.

### Web

The self-host bundle already hides Gmail/Outlook connect offers
(`workspaceManagedConnections`). Built with `VITE_ENABLE_SELF_HOST_MAIL=true`
it also runs the email links, health and labels queries
(`emailServiceAvailable` in `lib/core/email-link/workspace-managed.ts`), so the
admin-created IMAP inbox appears.

## Interfaces for the calendar work

The CalDAV plan (`docs/design/selfhost-caldav-calendar.md`, section 3) relies
on these:

| # | Status | Where |
| --- | --- | --- |
| I1 internal connect route | Done. Idempotent per saved connection; returns `{linkId, syncGeneration, grantGeneration}`. A password change is an upstream reconnect and advances both generations (the engine fences the old synchronization); custody does not change. | `services/email_service/src/selfhost/employee_mail.rs` |
| I2 link lifecycle | Done. `POST /internal/workspace-employees/mail/disconnect {userId}` (idempotent; called by `workspace-auth` on team removal and by `offboard`) and a five-minute reconciliation in the API disconnect every IMAP inbox whose owner has no saved connection or a blocked address, through upstream `InboxLifecycleService::remove`: `disconnect_requested_at`, engine teardown, then `deleting_at` and deletion of the `email_links` row. | `services/email_service/src/selfhost/employee_mail.rs` |
| I3 shared cipher | Done. Mail uses purpose `imap-credentials-v1` and key file `IMAP_CREDENTIAL_KEYS`; calendar uses its own purpose and key file. | `crates/sealed_credentials` |
| I4 scheduling mail route | Done behind `CALDAV_ITIP_QUEUE=true`. `POST /internal/links/{linkId}/scheduling-messages` with `{idempotencyKey, userId, to, subject, textBody, method, ics}` (`to`: addresses or `{email, name}`; `method`: `REQUEST`, `CANCEL` or `REPLY`, which the ICS must declare) answers `202 {messageId}`. The link must be the user's active IMAP inbox. The key binds the message row (a server-derived draft client binding), so a retry answers the first message. The send is upstream's: undo delay, the engine's exactly-once submission, the Sent copy, no signature. Implemented in the service rather than `crates/email`. | `services/email_service/src/selfhost/scheduling_mail.rs` |
| I5 received iTIP queue | Done behind `CALDAV_ITIP_QUEUE=true`. The projection's new defaulted `received_calendar_parts` effect (received mail only) queues each inline part whose `METHOD` is `REQUEST`, `REPLY`, `CANCEL` or `COUNTER` on an IMAP inbox to `pg_queue` queue `calendar_caldav_itip` (60 s, five receives) as `{link_id, message_id, sender, ics_base64}`, deduplicated by `message_id:part_id` (`message_id:#index` without a part id). It does not check for a CalDAV account; the consumer does. Parts the provider did not include inline are skipped. | `services/email_service/src/selfhost/itip.rs` |
| I6 separate credential health | Holds: mail health stays in the IMAP engine and `email_links`; nothing here writes calendar state. | — |
| I7 web links query | Done behind `VITE_ENABLE_SELF_HOST_MAIL`. | `apps/web/src/lib/queries/email/link.ts` |

## What remains

See the [pilot handoff](../../infra/k8s/upcloud-workspace/pilot/HANDOFF.md)
for the candidate and outstanding integrations.

- Qualify historical contact list coverage and consent-based CRM correspondence.
  [CRM homepage enrichment](../../infra/k8s/self-host/mail/crm-enrichment/README.md)
  uses the isolated preview service, not direct worker internet egress.
- Qualify the preserved search event backlog and bound its growth before rollout.
- Qualify [opening an attachment in Drive](../agent-guide/email.md) on the
  installed gateway and converter. The browser does not use the internal
  email service import or link the upload to the source message.
- Mobile push and email notifications (in-app only).
- Install the [calendar component](../../infra/k8s/self-host/calendar/README.md)
  before enabling scheduling messages.

## Notifications

`EMAIL_NOTIFICATION_INGRESS=in_app` gives the projection DSS's in-app ingress
(`selfhost/notifications.rs`): stored in MacroDB and published through the
connection gateway and Kafka realtime, with the notification service's mute,
unsubscribe and per-type filtering. Hosted mail marks only Focus "signal"
mail for the gateway and leaves the rest to the queued notification service,
which does not run here, so the adapter sends every new-mail notification to
the gateway.

## Connection budget

Every pool has a self-hosted cap (`EMAIL_DB_MAX_CONNECTIONS`,
`EMAIL_BACKFILL_DB_MAX_CONNECTIONS`, `IMAP_ENGINE_DB_MAX_CONNECTIONS`,
`EMAIL_QUEUE_DB_MAX_CONNECTIONS`; 0 keeps upstream's). The additional CRM
population pool uses `max(CRM_POPULATION_QUEUE_WORKERS, 1)`. The component
uses up to 6 connections for the API and 10 for the workers. See the
[mail budget](../../infra/k8s/self-host/mail/README.md#connection-budget)
before rolling out either deployment.
