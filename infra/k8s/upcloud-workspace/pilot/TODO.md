# Pilot gaps and deferred work

This list covers the company web pilot, not every upstream API. Start with
the [engineering handoff](HANDOFF.md) for the candidate commits, outstanding
implementation details and release steps. The cluster's `pilot-release-overlay`
and running image digests, not this list, establish what is installed.

## Active pilot work

Mail processing and calendar use have been reported on the pilot. Do not
reprovision employee connections on that basis. Compare the installed
components with the candidate before rolling forward.

- **Mail:** the [mail component](../../self-host/mail/README.md) runs
  upstream `email_service` IMAP-only (queues on `pg_queue`, a cluster-held
  credential key, signed same-origin attachment URLs) and the employee form
  creates the in-app inbox for an existing provider mailbox. Creating the
  external mailbox is a separate provider integration.
- **Contacts and drafts:** the candidate embeds the upstream `email_contacts`
  and outbox consumers in the mail workers and connects the draft writer
  through `agents/mail`. Do not replay old mail until deleted contacts can
  be distinguished from absent contacts and disconnected links are fenced.
- **Global and agent mail search:** qualify the mailbox-scoped text indexes
  and chronological fallback. Single-page tools can still miss common terms.
  Keep `email_search_event`
  intact until the replacement and backlog handling are qualified.
- **CRM:** qualify correspondence history after opt-in and withdrawal, and
  [isolated homepage enrichment](../../self-host/mail/crm-enrichment/README.md).
  Do not grant the mail workers general internet access.
- **Calendar:** the [calendar component](../../self-host/calendar/README.md)
  runs upstream `calendar_service` with a CalDAV provider (two-way sync,
  invitations, booking pages, team availability; queues on `pg_queue`, a
  cluster-held credential key). [`calendar/`](calendar/) wires it into the
  pilot; it needs the mail component first. Out-of-office stays unsupported
  on CalDAV.
- **Employee administration:** use the built-in company roster. Verify the
  [offboarding job](../../self-host/auth/offboard/) grants, retry after a
  partial failure and a live call disconnect. Team removal is not offboarding.

External directory sync and additional sending aliases are out of scope.

## Operator acceptance reference

Use the existing screens when a provider or workflow changes. This is not
a request to repeat a full browser walkthrough for each release.

- Receive a message at a test employee's provider inbox, open it in Macro,
  reply from Macro, and confirm the recipient receives it exactly once.
- Create an event at the provider and see it in Macro. Create and edit an
  event in Macro and confirm the changes at the provider. Reopening must not
  duplicate the event or lose its time zone.
- Repeat with a second employee. Neither employee can read the other's
  private messages or events or change their provider credentials. Replacing
  credentials must not let an old sync process continue publishing changes.

Calendar, with two Zoho EU test employees:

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
- Desktop and mobile apps, [native and SDK sign-in](../../../../services/workspace-auth/README.md),
  and public MCP with OAuth.
- Operator dashboards, monitoring and alerts (upload failures, queue delays,
  overdue backups).
- AI outside the current [agents component](../../self-host/agents/README.md):
  - General dictation. Call transcription is a separate Voxtral opt-in.
  - Automatic model choice, routine conditions, email Focus and the memory
    privacy check, which need a separate classification service.
  - Image generation through a third party behind Mistral's image tool.
- External integrations and coding agents (Slack, imports, connectors,
  Cursor, Codex, hosted teammates, cloud computers).

## Known product gaps

- **Drive and media:** [Office files](../../self-host/storage-api/drive-files/)
  are preview-only and need the private conversion worker; no OCR,
  PDF annotation writes or citation extraction.
  [Static attachments](../../self-host/static-files/README.md#gaps) have a
  25 MiB limit and no resized variants or scanning. Apply the cleanup
  migrations and grants before rolling out the reservation sweeper.
  Folder copying and permanent deletion are not available.
- **Document portability:** no importer for hosted editor rooms; Markdown
  export leaves out attachments, comments and edit history.
- **Search:** [PostgreSQL search](../../../../crates/search/search_service/SELF_HOST_SEARCH.md)
  does not cover call transcripts, chat message bodies, CRM contacts or
  pipelines, recursive folders, or unified results for initiatives, forms and
  databases. Older binary uploads without version receipts are name-only.
- **CRM and workspace switches:** qualify standalone contact merges with the
  same admin permissions and consent checks as company merges. The
  optional [worker profile](../../self-host/storage-api/data-workflows/crm-email-workers/README.md)
  adds policy authoring. The basic profile only allows inspection and withdrawal. Several
  [upstream feature switches](../../../../docs/agent-guide/self-hosted.md#workspace-feature-flags)
  are not offered in Settings.
- **Agents and notifications:** the candidate adds event routines, templates,
  suggestions, session notifications and duplicate-task matching. Verify
  worker delivery, the web build flags and the existing embedding corpus
  before rollout. Web page fetching and prompt image attachments remain
  separate from Mistral web search (`MISTRAL_WEB_SEARCH`).
  [Notification digests](../../self-host/notifications/README.md#optional-daily-digest)
  require explicit opt-in and a schedule. No mobile push or missed-event replay.
- **Identity and calls:** no directory sync, domain auto-join,
  additional team creation or team deletion. The operator bootstraps the first
  login and handles interrupted cleanup. Candidate offboarding cancels standalone
  links and removes the current participant, but cannot revoke an already
  issued RTC token. One media server, capped at 32 per room.

## Still to verify

- Recovery with a checkpoint that references managed file versions.
- Signed-in delivery of opt-in captions and summaries; guest, member and admin
  capture controls on real devices.
- A three-party call over UDP and again with UDP blocked.

## Maintenance follow-ups

- Qualify and roll out the candidate on the actual release overlay. It
  includes the OTP and workspace flag refresh, pending invitation refresh,
  Home retry feedback, stricter flag checks, the renderer memory bounds and
  task-writer and mail network regression checks. Do not assume a historical
  rollback overlay matches the current release.
- Verify startup rejects blank provider settings in the built images.
- Rebuild the Lexical image with the snapshot mirror and document cleanup.
  Verify memory during a bulk import under the pod limit before rollout.
- A code-level switch for trace export: mail and calendar log
  `BatchSpanProcessor.ExportError` because the pilot runs no collector.
- `test_spa_redirects_and_deep_links` in `self-host/web/test_request_path.py`
  fails (403/500 for `/app/`) in the gateway test container at least since
  237ce635459; find whether it is the container's file permissions.
- AI editing worker (`self-host/ai-editing`): the worker keeps no edit
  traces. Investigate specific regressions rather than repeating the entire
  document, Canvas and spreadsheet workflow.
- `workspace-documents` tests `browser_editors_converge_across_replicas…` and
  `project_description_uses_live_access…` fail (fixture 404 and a database
  grant) on the code before the AI editing change too.

## Accepted operating limits

Revisit these before wider rollout.

- **No high availability.** `workspace-storage`, Kafka, Dragonfly, the
  connection gateway, notifications and LiveKit run one replica each. Only the
  web gateway, `workspace-auth` and `workspace-documents` run two.
- **No telemetry collector.** Services log OTLP export failures; ignore them
  until monitoring adds a collector.
