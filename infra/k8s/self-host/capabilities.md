# What can run entirely inside the company

This is a deployment inventory, not a claim that every upstream route has a
private implementation. The `web/` overlay runs the private browser profile.
The upstream Pulumi stacks and local emulators are not its production dependencies.

The table describes backend capabilities, including the earlier private
Home client. It is not a list of working features in the current web build.
Upstream Home, Drive and New folder use DSS GraphQL and domain APIs, not the
legacy Home routes. Treat file transfer, private search, saved filters,
direct-share notifications, conversations and inference as backend evidence
until a corresponding shared screen actually completes the workflow. See
the [cutover gates](../upcloud-workspace/pilot/HANDOFF.md) and
[UI evidence](../../../docs/agent-guide/self-hosted.md).

| Capability | What the private overlay runs today | What a full installation still needs |
| --- | --- | --- |
| Web and identity | Same-origin Nginx, the built Macro browser, Better Auth, company SMTP, MacroDB users and grants. Operators can enroll or offboard an employee. Auth refresh and document API membership checks reject blocked profiles. | Team administration and directory sync, native/SDK credentials and recovery. Disconnect active RTC participants through the meeting server when offboarding. |
| Documents | Private Home supports folder and note sharing, bulk filing, Markdown import/export and history forks. Tasks support status boards, assignees, opt-in team sharing and team numbers. Employees can save and reopen personal folder/search filters in the upstream saved-view tables. | Saved filters are not editable database views. Markdown export excludes attachments, comments and history. A Markdown room is not a reader for existing Durable Objects. |
| Upstream editors | The opt-in [editor cutover](storage-api/sync/README.md) sends native creation to DSS and uses the existing private room transport for Markdown, tasks, spreadsheets and Canvas. | Qualify the combined release and native write grants. The direct editor fixture does not qualify channel sharing or migrate hosted rooms. |
| Files | Markdown media checks the parent document grant. General folder uploads use a separate versioned RustFS bucket, a 25 MiB limit and download-only responses. List, upload and download check the folder grant. The optional [static file component](static-files/README.md) stores chat, canvas, channel and profile pictures with MacroDB metadata and same-origin uploads and downloads, up to 25 MiB. The optional [link preview component](link-previews/README.md) runs link cards and the remote image proxy with public-only egress. | Integrated multi-user release check, malware scanning or quarantine, larger uploads, thumbnails (static files are served at full size), transformation and orphan cleanup. Do not automatically pass employee uploads to the trusted-import converter. |
| PDF, Office and previews | The optional [DSS Drive profiles](storage-api/drive-files/README.md) add PDF and raster uploads without a worker, DOCX and PPTX previews with a qualified worker, and [bounded folder ZIP and on-demand text processing](storage-api/drive-files/processing/README.md) as a separate opt-in. The [offline Office Job](conversion/README.md) is for trusted imports only. | Qualify the node sandbox, exact images, storage and browser together. Review fonts and conversion fidelity. The hosted citation and DOCX-parts workers, OCR, Office editors and broader Office formats are not part of private Drive processing. |
| Search | The [optional DSS PostgreSQL search component](../../../crates/search_service/SELF_HOST_SEARCH.md) reads current Markdown, task, Spreadsheet and Canvas text, Drive names and immediate children, joined-channel messages and CRM company names/domains. Separate opt-ins enable qualified text from PDF, DOCX and PPTX and [in-channel Find](storage-api/channel-find/README.md). Access is checked on fresh reads. | Exact counts for larger channels, bodies without a current projection, and more unified result kinds. Qualify the combined browser and API under revocation before rollout. |
| Messages, activity and notifications | DMs, private groups, document discussions and live conversation refresh. Group owners can manage membership and names. An optional private outbox trigger records new direct document shares for a dismissible recipient inbox, without acknowledging hosted delivery. | Presence, typing, team/public channel workflows, mentions, message/folder notifications, email delivery and historical backfill. |
| Mail, contacts and calendar | Private SMTP or explicit [external SMTP submission](proton-submission/README.md) for sign-in codes. [Calendar Files](../../../docs/agent-guide/calendar.md) previews supported events from a local `.ics` file and downloads a titles/dates snapshot without uploading it. | Neither SMTP submission nor local calendar exchange is live inbox/calendar sync. No two-way Proton or Tuta connector, recurring-event reconciliation, contacts, delegation, invitations or scheduled send. |
| Meetings | The optional [meetings profile](meetings/README.md) runs upstream calls in storage: audio/video, meeting links with guests, channel calls, history and in-call chat, over private STUN/TURN. The recording profile keeps MP4s in the installation's private object store. | Qualify corporate networks and media capacity. Ringing needs the connections component. Transcription and summaries are separate, opt-in Mistral API calls. Calendar scheduling and multi-node failover are not included. |
| AI and agent execution | Optional [text inference](inference/README.md): no model by default, local GGUF, or separately configured hosted HTTPS API. The external action names the recipient before sending the submitted prompt; local requests never fall back to hosted service. The optional [agent harness](agents/README.md) runs upstream chat, cognition and routines with every model call on Mistral; admins choose the models. | Qualify the chosen model, provider, egress and cost controls. Port embeddings, reranking and transcription. Sandboxes, computers, connectors and web search stay off. |
| Passwords | The optional [Passwords profile](storage-api/passwords/README.md) adds the checked employee routes to the upstream human vault in DSS. It uses MacroDB metadata and an existing private OpenBao or the separate single-node profile. | Supply keys and storage, provision teams, and qualify the non-owner role, browser revocation and restore before rollout. Agent vault access is off. |
| Secrets, flags, billing and telemetry | Operator-provided Kubernetes Secrets, a private CA, static self-host browser mode and no hosted browser analytics. | Replace remaining Doppler/KMS/Secrets Manager reads, metering, entitlements and remote flags across upstream services. Operate rotation/recovery and an internal telemetry collector. Verify runtime egress separately from build-time dependency downloads. |
| Automation, retention and operations | The private indexer and document service run as ordinary pods. The [upgrade rehearsal](upgrade/README.md) checks Git history, SQLx versions, data preservation and schema drift. | Port scheduled sends, triggers, retention, DLP, cleanup and batch imports to Jobs/CronJobs or durable workers. Mirror images, packages and models; rehearse application rollback, certificate renewal and coordinated PostgreSQL/RustFS restores. Qualifying two replicas on one node is not an HA test. |

## Remaining implementation order

1. Qualify the combined build, migrations, runtime grants and selected profiles on staging before using employee data.
2. Port database editing and attachment-inclusive exports. Qualify the selected Drive preview and processing profiles and restore-test the exact referenced object versions.
3. Extend durable notifications beyond direct document shares, and add presence and typing.
4. Select a supported mail/calendar interface for live sync, scheduling and delegation. Keep any hosted provider explicitly optional.
5. Qualify inference, agent isolation, directory provisioning and operational controls for the installation.

Carry the [upgrade gates](upgrade/README.md) through each step. Keep the
real-device meeting check separate; an HTTPS preview cannot qualify media.

## What "all functionality" cannot mean offline

The company can own an inbox and calendar. It cannot read **live changes in a
Gmail or Microsoft 365 account** without contacting that provider. The same
distinction applies to live WhatsApp, SaaS connectors, and stock iOS/Android
push through APNs/FCM. Shipping a webhook handler, an emulator or an API key
does not remove that dependency. Keep these paths unavailable in a
disconnected build. If equivalents are required, name the company-owned
system on the other end and implement against its protocol.

For the next upstream services, prefer running the existing domain logic with
private adapters over recreating one screen at a time. Accept a feature only
after two enrolled users exercise it through the built app under denied egress,
including an authorization failure and recovery after restarting the stateful
part of that feature.
