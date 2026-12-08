# Pilot gaps and deferred work

This list covers the company web pilot, not every upstream API. The
cluster's `pilot-release-overlay` records what is installed.

## Required for managed employee mail and calendar

The employee form verifies provider access. That alone does not populate
Mail or Calendar.

- **Mail:** upstream now ships an IMAP/SMTP engine (`crates/imap_engine`,
  run by `email_service`). The pilot does not run `email_service`. To use it:
  move its SQS queues to `pg_queue`, replace the KMS credential cipher with
  a cluster-held key behind the engine's `CredentialCipher` port, serve
  attachments without the CloudFront signer, add manifests and grants, and
  let the employee form create the employee's IMAP inbox through an
  internal, admin-authorized connect route.
- **Calendar:** upstream supports Google and Microsoft only. CalDAV needs a
  new provider in `calendar_events` and a deployed `calendar_service`.

Use the existing screens as the release check:

- Receive a message at a test employee's provider inbox, open it in Macro,
  reply from Macro, and confirm the recipient receives it exactly once.
- Create an event at the provider and see it in Macro. Create and edit an
  event in Macro and confirm the changes at the provider. Reopening must not
  duplicate the event or lose its time zone.
- Repeat with a second employee. Neither employee can read the other's
  private messages or events or change their provider credentials. Replacing
  credentials must not let an old sync process continue publishing changes.

## Deliberately deferred

- Macro's password manager (Passwords). Leave the vault, route and browser
  flag off. Workspace sign-in does not use it.
- Contact sync, scheduling, and CRM email ingestion. Ingestion depends on a
  working inbox and is separate from permission to view CRM.
- Desktop and mobile apps, [native and SDK sign-in](../../../../services/workspace-auth/README.md),
  and public MCP with OAuth.
- Operator dashboards, monitoring and alerts (upload failures, queue delays,
  overdue backups).
- AI beyond the Mistral chat agent ([agents component](../../self-host/agents/README.md)):
  - Inline AI editing in notes, Canvas and spreadsheets (upstream runs it as a
    Cloudflare Worker joined to the hosted sync service).
  - General dictation. Call transcription is a separate Voxtral opt-in.
  - Duplicate-task detection (OpenAI embeddings and Cohere reranking);
    Mistral embeddings change the vector size and need a migration.
  - Automatic model choice, routine conditions, email Focus and the memory
    privacy check, which need a separate classification service.
  - Image generation; Mistral has no direct replacement.
- External integrations and coding agents (Slack, imports, connectors,
  Cursor, Codex, hosted teammates, cloud computers).

## Known product gaps

- **Drive and media:** [Office files](../../self-host/storage-api/drive-files/)
  are preview-only and need a parser worker the pilot does not run; no OCR,
  PDF annotation writes or citation extraction.
  [Static attachments](../../self-host/static-files/README.md#gaps) have a
  25 MiB limit and no resized variants, scanning or abandoned-upload cleanup.
  Folder copying and permanent deletion are not available.
- **Document portability:** no importer for hosted editor rooms; Markdown
  export leaves out attachments, comments and edit history.
- **Search:** [PostgreSQL search](../../../../crates/search_service/SELF_HOST_SEARCH.md)
  does not cover call transcripts, chat message bodies, CRM contacts or
  pipelines, recursive folders, or unified results for initiatives, forms and
  databases. Older binary uploads without version receipts are name-only.
- **CRM and workspace switches:** company merge only, no contact merge. CRM
  email policy allows inspection and withdrawal, not authoring. Several
  [upstream feature switches](../../../../docs/agent-guide/self-hosted.md#workspace-feature-flags)
  are not offered in Settings.
- **Agents and notifications:** manual and scheduled routines work; event
  triggers, routine templates and suggestions, web search, prompt image
  attachments and agent-finished notifications do not.
  [In-app notifications](../../self-host/notifications/README.md) have no mail
  digests, mobile push or replay after a missed live update.
- **Identity and calls:** no directory sync, domain auto-join,
  additional team creation or team deletion. The operator bootstraps the first
  login and offboards employees. Offboarding does not disconnect a live call or revoke
  standalone invite links. One media server, capped at 32 per room.

## Still to verify

- Recovery with a checkpoint that references managed file versions.
- Signed-in delivery of opt-in captions and summaries; guest, member and admin
  capture controls on real devices.
- A three-party call over UDP and again with UDP blocked.

## Maintenance follow-ups

- Release the cleanup branch from the cloud runner. `pilot-release-overlay`
  already omits the eight route components it deletes, so render it only
  against that commit; `pilot-release-overlay-a8a82976e3` renders the
  running release for rollback. Dragonfly's snapshot volume and the frecency
  grant are already live.
- Reapply workspace feature settings on OTP completion, before the first
  signed-in route mounts; the startup read can run signed out.
- Refresh Pending invitations when SMTP delivery is unconfirmed.
- Reject an explicitly blank model provider list at startup; keep an unset
  list as the hosted default.
- Make the upstream sync check fail on web flag declarations it cannot parse
  (double-quoted strings are missed).
- Find what the `lexical` renderer in `workspace-documents` keeps after bulk
  work. A large CRM import grew it to 1.4 and 2.3 GiB with no memory limit and
  starved both app nodes (2026-12-08); idle it sits near 115 MiB. Reproduce
  with a bulk import on test data, then fix or bound the cache.
- Add the renderer's memory request and limit (256 MiB / 768 MiB, live in
  `pilot-release-overlay` since 2026-12-08) to the repo's base manifest.

## Accepted operating limits

Revisit these before wider rollout.

- **No high availability.** `workspace-storage`, Kafka, Dragonfly, the
  connection gateway, notifications and LiveKit run one replica each. Only the
  web gateway, `workspace-auth` and `workspace-documents` run two.
- **No telemetry collector.** Services log OTLP export failures; ignore them
  until monitoring adds a collector.
