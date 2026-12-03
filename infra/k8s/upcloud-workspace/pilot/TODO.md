# Pilot gaps and deferred work

This list covers the company web pilot, not every upstream API. See the
[release record](HANDOFF.md#current-pilot-release) for installed components.

External AI models and the [SMTP relay](HANDOFF.md#2-live-state-when-this-was-written)
are approved dependencies. Running an SMTP server is out of scope.

## Deliberately deferred
- Macro's password manager (Passwords). Leave the vault, employee route and browser flag off. Workspace sign-in does not use the vault.
- Email inbox, contacts, calendar sync and scheduling. CRM email ingestion
  depends on the inbox. Local Calendar Files previews `.ics`; it does not sync.
- Desktop and mobile apps, [native and SDK sign-in](../../../../services/workspace-auth/README.md#not-supported),
  and public MCP with OAuth against the private workspace.
- Operator dashboards, health monitoring and alerts for the pilot (including upload failures, queue delays and overdue backups). One-time release checks do not install continuous monitoring.
- AI features beyond the Mistral chat agent ([agents component](agents/)):
  - Inline AI editing in notes, Canvas and spreadsheets. Upstream runs it as a Cloudflare Worker that joins the hosted sync service; it needs a port to the private room service.
  - General dictation. Call transcription is separate: the deployed worker
    uses Voxtral only after an eligible participant opts in.
  - Duplicate-task detection (OpenAI embeddings and Cohere reranking); Mistral embeddings change the vector size and need a migration.
  - Automatic model choice, routine conditions, email Focus and the memory privacy check, which call a separate classification service.
  - Image generation (Gemini today); Mistral has no direct replacement.
- External integrations and coding agents (Slack, SaaS imports and connectors,
  Cursor, Codex, hosted teammates and cloud computers). Keep Cursor and Codex
  disabled.

## Other known product gaps

- **Drive and media:** [Office files](../../self-host/storage-api/drive-files/) are
  preview-only; there is no OCR, PDF annotation write path or hosted citation
  extraction. [Static attachments](../../self-host/static-files/#gaps) have
  a 25 MiB limit, no resized variants, scanning, quarantine or abandoned-upload
  cleanup. [Folder copying and permanent deletion](drive-lifecycle/) have
  implementations but are not enabled in the recorded pilot.
- **Document portability:** no importer for existing hosted editor rooms and
  Markdown export leaves out attachments, comments and edit history.
  These are separate from editing new notes in the private room service.
- **Search:** [PostgreSQL search](../../../../crates/search_service/SELF_HOST_SEARCH.md#search-contract)
  does not cover call transcripts, chat-session message bodies, CRM contacts or
  pipelines, recursive folders, or unified results for initiatives, forms and
  databases. Database row search and in-channel message search are separate
  working paths. The newer typed operator UI and channel sender filter are
  not qualified. Older binary uploads without version receipts are name-only.
- **CRM and workspace switches:** company merge is supported, contact merge
  is not. CRM email policy allows inspection and withdrawal, not authoring.
  Routine icon edits, task Source, channel tags, time tracking and several
  other [upstream feature switches](../../../../docs/agent-guide/self-hosted.md#workspace-feature-flags)
  are not offered in pilot Settings.
- **Agents and notifications:** [manual and scheduled routines](../../self-host/agents/#features-that-stay-off)
  work; event triggers (including task dates), routine templates and
  suggestions, web search, prompt image attachments and agent-finished
  notifications do not. [In-app notifications](../../self-host/notifications/)
  do not provide mail digests, mobile push or automatic replay after a missed
  live update.
- **AI tab on the pilot:** Session creation can fail before the provider call.
  The upstream grant trigger requires temporary tables even though the pilot
  does not read the `source_items` projection. Apply the
  [projection opt-out](../../self-host/upgrade/README.md#optional-soup-listing-projection)
  without widening privileges, then retry a signed-in chat.
- **Identity and calls:** no directory provisioning, domain auto-join,
  additional team creation or team deletion. Enrollment and offboarding are
  operator actions. Offboarding does not disconnect a participant already
  on a call or revoke their standalone invite links. The pilot has no
  automatic media autoscaling or room failover; its cap is 32, not the lab's 100.

## Still to verify, not known missing

- Repeat recovery with a pilot checkpoint that references managed file
  versions. The restored pilot checkpoint contained both databases and the
  document rooms, but no external file references. The isolated RustFS
  rehearsal verified exact attachment bytes before and after upgrading.
- Repeat the [qualified chat check](HANDOFF.md#current-pilot-release) with
  a pilot account and the live model provider. Earlier model-settings `503`
  and session `404` responses did not recur in the isolated browser.
  Investigate either separately if it returns.
- Signed-in pilot delivery of opt-in captions and generated summaries;
  guest, member and admin controls on real devices.
- A three-party call over UDP and again with UDP blocked. The synthetic
  [media tests](HANDOFF.md#combined-pilot-release) did not qualify this path.

## Maintenance follow-ups

- PostgreSQL reached its ordinary connection limit during the AI
  investigation. Set a connection budget across services and leave room for
  auth and operator connections. Investigate any remaining session or model
  settings `503`s separately from chat creation.
- The private connection gateway starts the upstream frecency aggregator, but
  its [database role](../../self-host/connections/gateway-grants.sql) only
  records events. The pilot logs show `frecency_events` permission errors.
  Qualify which service should run the aggregator before granting its
  processing rights. This is separate from the AI reply socket.
- Reapply workspace feature settings on OTP completion, before the first
  signed-in route mounts. The startup read can run signed out and otherwise
  keep the build defaults until reload.
- Refresh Pending invitations when SMTP delivery is unconfirmed. The invite
  is already committed and must stay available for resend.
- Keep an unset model provider list as the hosted default, but reject an
  explicitly blank list at startup. The pilot explicitly sets `mistral`.
- Make the upstream sync check fail on web flag declarations it cannot parse.
  The current checker can miss valid declarations with double-quoted strings.

## Accepted operating limits

The owner accepted these for the pilot. Revisit them before wider rollout.

- **No high availability.** `workspace-storage`, Kafka, Dragonfly, the
  connection gateway, the notification service and LiveKit run one replica
  each; a restart or node drain interrupts them briefly. Only the web gateway,
  `workspace-auth` and `workspace-documents` run two.
- **Dragonfly has no persistence.** It holds live streams, pub/sub and
  counters; a restart drops them, and clients reconnect.
- **No telemetry collector.** Services try to export OTLP traces and log
  export failures; ignore those until monitoring (above) adds a collector, then
  point the exporters at it.

## Never

- Google, Microsoft or other external sign-in. Sign-in stays email OTP,
  invitation only.
