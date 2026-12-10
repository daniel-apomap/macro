# Pilot gaps and deferred work

This list covers the company web pilot, not every upstream API. The
cluster's `pilot-release-overlay` records what is installed.

## Required for managed employee mail and calendar

The employee form verifies provider access. That alone does not populate
Mail or Calendar.

- **Mail:** the [mail component](../../self-host/mail/README.md) runs
  upstream `email_service` IMAP-only (queues on `pg_queue`, a cluster-held
  credential key, signed same-origin attachment URLs) and the employee form
  creates each employee's inbox. The pilot does not install it yet; its
  remaining gaps are in the
  [design](../../../../docs/design/selfhost-imap-mail.md#what-remains).
- **Mail-fed features without a self-hosted consumer** (deferred; the email
  service keeps their messages in `workspace_queue`):
  - *Contacts:* recipient and people suggestions do not learn from mail
    history; the email `email_contacts` queue (upstream SQS contacts queue)
    needs a self-hosted `contacts_service` consumer.
  - *CRM email history:* companies and contacts do not show mail-derived
    correspondence lists or enriched companies; contact-list writes ride the
    same `email_contacts` queue to `contacts_service`, and company enrichment
    (`crm_enrichment_worker`) needs internet egress. Person population
    (`PopulateCrmContact` on `email_backfill`) already runs in the email
    workers; verify what remains on the CRM screens.
  - *Global mail search:* mail content is not indexed, so search does not
    find messages; the `email_search_event` queue (upstream search event
    queue) needs a consumer that indexes mail into the PostgreSQL search
    (upstream `search_processing_service` does this for OpenSearch).
- **Calendar:** the [calendar component](../../self-host/calendar/README.md)
  runs upstream `calendar_service` with a CalDAV provider (two-way sync,
  invitations, booking pages, team availability; queues on `pg_queue`, a
  cluster-held credential key). [`calendar/`](calendar/) wires it into the
  pilot; it needs the mail component first. The pilot does not install it
  yet. Out-of-office stays unsupported on CalDAV.

Use the existing screens as the release check:

- Receive a message at a test employee's provider inbox, open it in Macro,
  reply from Macro, and confirm the recipient receives it exactly once.
- Create an event at the provider and see it in Macro. Create and edit an
  event in Macro and confirm the changes at the provider. Reopening must not
  duplicate the event or lose its time zone.
- Repeat with a second employee. Neither employee can read the other's
  private messages or events or change their provider credentials. Replacing
  credentials must not let an old sync process continue publishing changes.

Calendar, per provider (`zoho-eu`, `mailbox-org`) with two test employees:

1. Create an event at the provider; it appears in Macro within one poll
   interval. Edit and delete it at the provider; Macro follows.
2. Create a timed, an all-day and a weekly recurring event in Macro; confirm
   them at the provider. Reopen and refresh both sides: no duplicates, same
   time zone (TZID), alarms intact.
3. Edit one occurrence, delete one occurrence, end the series from an
   occurrence, both in Macro and at the provider, and check both sides.
4. Invite the second employee and an outside address from Macro. Each
   receives **exactly one** invitation, which settles the provider's
   `CALDAV_SCHEDULING_MODES` entry. Answer from the second employee in Macro;
   the organizer sees the answer. Answer from the outside client; the
   organizer's Macro copy updates.
5. Receive an invitation from an outside organizer; RSVP from the email card
   and from the event; the organizer receives exactly one reply.
6. Reminders fire in Macro once.
7. A Macro call link added in Macro opens the meeting from the provider's
   copy.
8. Team availability shows the second employee's busy times.
9. Neither employee can read the other's private events or credentials.
10. Replace the calendar password in Employees while a sync is running. The
    old round's changes are not committed (logs show a fence refusal), and
    the next round succeeds with the new password.
11. Revoke the app password at the provider. After two polls the calendar
    shows the "ask your administrator" state. Re-saving restores it.
12. Book a public booking page signed out: the host gets the event and one
    invitation; cancel and reschedule with the receipt link. Repeated
    bookings from one address are refused with 429.

## Deliberately deferred

- Macro's password manager (Passwords). Leave the vault, route and browser
  flag off. Workspace sign-in does not use it.
- Contact sync and CRM email ingestion. Ingestion depends on a working
  inbox and is separate from permission to view CRM.
- Desktop and mobile apps, [native and SDK sign-in](../../../../services/workspace-auth/README.md),
  and public MCP with OAuth.
- Operator dashboards, monitoring and alerts (upload failures, queue delays,
  overdue backups).
- AI beyond the Mistral chat agent ([agents component](../../self-host/agents/README.md)):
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
- **Search:** [PostgreSQL search](../../../../crates/search/search_service/SELF_HOST_SEARCH.md)
  does not cover call transcripts, chat message bodies, CRM contacts or
  pipelines, recursive folders, or unified results for initiatives, forms and
  databases. Older binary uploads without version receipts are name-only.
- **CRM and workspace switches:** company merge only, no contact merge. CRM
  email policy allows inspection and withdrawal, not authoring. Several
  [upstream feature switches](../../../../docs/agent-guide/self-hosted.md#workspace-feature-flags)
  are not offered in Settings.
- **Agents and notifications:** manual and scheduled routines work; event
  triggers, routine templates and suggestions, web page fetching, prompt
  image attachments and agent-finished notifications do not. Web search runs
  on Mistral (`MISTRAL_WEB_SEARCH`) once an image with it is deployed.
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
- Agent mail gaps: mail search from agents (search events are not consumed),
  sending from aliases (the sender lookup calls Gmail), the email service's
  "draft a reply" call into the harness, and agent teammate mailboxes.
- A code-level switch for trace export: mail and calendar log
  `BatchSpanProcessor.ExportError` because the pilot runs no collector.
- `test_spa_redirects_and_deep_links` in `self-host/web/test_request_path.py`
  fails (403/500 for `/app/`) in the gateway test container at least since
  237ce635459; find whether it is the container's file permissions.
- AI editing worker (`self-host/ai-editing`): Markdown reads and Canvas
  renders are verified live; AI edits through Mistral (document, Canvas and
  spreadsheet edits) are not yet. The worker keeps no edit traces.
- `workspace-documents` tests `browser_editors_converge_across_replicas…` and
  `project_description_uses_live_access…` fail (fixture 404 and a database
  grant) on the code before the AI editing change too.
- The `call` crate's tests do not compile (`cargo test -p call --lib`): the
  recording mocks in `domain/ports.rs` and `domain/service/test/recording.rs`
  lag the recording ports (`content_range`, `EgressS3Config::endpoint`,
  `open_recording`'s third parameter).

## Accepted operating limits

Revisit these before wider rollout.

- **No high availability.** `workspace-storage`, Kafka, Dragonfly, the
  connection gateway, notifications and LiveKit run one replica each. Only the
  web gateway, `workspace-auth` and `workspace-documents` run two.
- **No telemetry collector.** Services log OTLP export failures; ignore them
  until monitoring adds a collector.
