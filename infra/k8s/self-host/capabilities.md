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
| Files | Markdown media checks the parent document grant. General folder uploads use a separate versioned RustFS bucket, a 25 MiB limit and download-only responses. List, upload and download check the folder grant. | Integrated multi-user release check, malware scanning or quarantine, larger uploads, thumbnails, transformation and orphan cleanup. Do not automatically pass employee uploads to the trusted-import converter. |
| PDF, Office and previews | The [offline Office Job](conversion/README.md) uses the upstream LibreOfficeKit converter on local files, without AWS or a network connection. | Wire end-user uploads, previews and extraction to Drive, choose an upload sandbox, and qualify [`document_text_extractor`](../../../services/document_text_extractor/) and the DOCX workers. Review fonts and PDF licenses and check conversion fidelity on a company corpus. |
| Search | Bounded PostgreSQL search of note/task text and names, folder names, private conversations and messages. Rechecks live grants, membership and message visibility before returning hits. | Full cross-product ranking, operators, attachment text, facets and backfill. Qualify the combined browser/API build under revocation before rollout. |
| Messages, activity and notifications | DMs, private groups, document discussions and live conversation refresh. Group owners can manage membership and names. An optional private outbox trigger records new direct document shares for a dismissible recipient inbox, without acknowledging hosted delivery. | Presence, typing, team/public channel workflows, mentions, message/folder notifications, email delivery and historical backfill. |
| Mail, contacts and calendar | Private SMTP or explicit [external SMTP submission](proton-submission/README.md) for sign-in codes. [Calendar Files](../../../docs/agent-guide/calendar.md) previews supported events from a local `.ics` file and downloads a titles/dates snapshot without uploading it. | Neither SMTP submission nor local calendar exchange is live inbox/calendar sync. No two-way Proton or Tuta connector, recurring-event reconciliation, contacts, delegation, invitations or scheduled send. |
| Meetings | The optional [meetings profile](meetings/README.md) runs live employee audio/video, invitation links and private STUN/TURN. No calendar account needed. | Qualify corporate networks and media capacity. Scheduling, ringing, recording, local transcription and multi-node failover are not included. |
| AI and agent execution | Optional [text inference](inference/README.md): no model by default, local GGUF, or separately configured hosted HTTPS API. The external action names the recipient before sending the submitted prompt; local requests never fall back to hosted service. | Qualify the chosen model, provider, egress and cost controls. Port conversational context, embeddings, reranking and transcription. Tool execution requires a separate isolation design. |
| Secrets, flags, billing and telemetry | Operator-provided Kubernetes Secrets, a private CA, static self-host browser mode and no hosted browser analytics. | Replace remaining Doppler/KMS/Secrets Manager reads, metering, entitlements and remote flags across upstream services. Operate rotation/recovery and an internal telemetry collector. Verify runtime egress separately from build-time dependency downloads. |
| Automation, retention and operations | The private indexer and document service run as ordinary pods. The [upgrade rehearsal](upgrade/README.md) checks Git history, SQLx versions, data preservation and schema drift. | Port scheduled sends, triggers, retention, DLP, cleanup and batch imports to Jobs/CronJobs or durable workers. Mirror images, packages and models; rehearse application rollback, certificate renewal and coordinated PostgreSQL/RustFS restores. Qualifying two replicas on one node is not an HA test. |

## Remaining implementation order

1. Qualify the combined build, migrations, runtime grants and selected profiles on staging before using employee data.
2. Port database editing, attachment-inclusive exports and safe preview processing. Restore-test the exact referenced object versions.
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
