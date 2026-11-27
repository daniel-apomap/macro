# What can run entirely inside the company

This is a deployment inventory, not a claim that every upstream route has a
private implementation. The `web/` overlay runs the private browser profile.
The upstream Pulumi stacks and local emulators are not its production dependencies.

| Capability | What the private overlay runs today | What a full installation still needs |
| --- | --- | --- |
| Web and identity | Same-origin Nginx, the built Macro browser, Better Auth, company SMTP, MacroDB users and grants. Operators can enroll or offboard an employee. Auth refresh and document API membership checks reject blocked profiles. | Team administration and directory sync, native/SDK credentials and recovery. Disconnect active RTC participants through the meeting server when offboarding. |
| Documents | Private Home creates, renames, trashes and restores folders, files up to 40 owned documents at once, imports Markdown, exports selected notes as a ZIP and shares notes or folders. A task board groups accessible tasks by status. Tasks support assignees and opt-in team sharing with team task numbers. The desktop editor shows Loro history and can fork a version as a private note. | Port remaining [DSS](../../../services/document_storage_service/) contracts: saved database-backed views and other document types. Markdown export does not include attachments, comments or history. File attachments referenced by a historical fork still require the source document grant. A Markdown room is not a reader for existing Durable Objects. |
| Files | Private RustFS object versions behind per-document ACLs for Markdown media. | General uploads and imports, static files outside notes, thumbnails, transformations and orphan cleanup. Replace the events/queues used by [`static_file_service`](../../../services/static_file_service/) and the document upload finalizer. Qualify large uploads and malicious-file handling before accepting office documents. |
| PDF, Office and previews | The [offline Office Job](conversion/README.md) uses the upstream LibreOfficeKit converter on local files, without AWS or a network connection. | Wire end-user uploads, previews and extraction to Drive, choose an upload sandbox, and qualify [`document_text_extractor`](../../../services/document_text_extractor/) and the DOCX workers. Review fonts and PDF licenses and check conversion fidelity on a company corpus. |
| Search | ACL-filtered literal title and visible-text search for private notes. PostgreSQL workers claim index jobs; no OpenSearch account. | For existing cross-product ranking, operators, facets and backfill semantics, the closest match is company-run OpenSearch and Kafka. [`search_processing_service`](../../../services/search_processing_service/) also has SQS ingestion/replay paths to replace. Compare results across entity types and prove revocations do not leak titles or snippets. |
| Messages, activity and notifications | Employees can open a DM or private group from Home. Conversations and document discussions use the shared messages service, Postgres and a cookie-protected event stream. Refresh the conversation list to discover a new group. Direct share changes write the existing outbox. | Full channel management, presence, typing, mention delivery and durable in-app/SMTP notifications need private event consumers. A live discussion refresh is not a delivered notification. |
| Mail, contacts and calendar | SMTP for login only. It is not an inbox. | [`email_service`](../../../services/email_service/) has Gmail and Microsoft Graph implementations. [`calendar_service`](../../../services/calendar_service/) has provider-specific sync and webhooks. A company mail store needs a new adapter, for example IMAP/JMAP plus SMTP, and CalDAV for calendars. Test delegated mailbox access, moves, replies, recurring events, invitations and downtime catch-up. |
| Meetings | The optional [meetings profile](meetings/README.md) runs live employee audio/video, invitation links and private STUN/TURN. No calendar account needed. | Qualify corporate networks and media capacity. Scheduling, ringing, recording, local transcription and multi-node failover are not included. |
| AI and agent execution | Optional [local text inference](inference/README.md) connects an authenticated form to a company-provided GGUF model. No cloud model key or tool execution. | Qualify the chosen model and hardware. Port conversational context, embeddings, reranking, transcription and tool calling. [`agent_harness_service`](../../../services/agent_harness_service/) and [`firecracker_host`](../../../services/firecracker_host/) need isolation, scoped credentials and egress controls. |
| Secrets, flags, billing and telemetry | Operator-provided Kubernetes Secrets, a private CA, static self-host browser mode and no hosted browser analytics. | Replace remaining Doppler/KMS/Secrets Manager reads, metering, entitlements and remote flags across upstream services. Operate rotation/recovery and an internal telemetry collector. Verify runtime egress separately from build-time dependency downloads. |
| Automation, retention and operations | The private indexer and document service run as ordinary pods. The [upgrade rehearsal](upgrade/README.md) checks Git history, SQLx versions, data preservation and schema drift. | Port scheduled sends, triggers, retention, DLP, cleanup and batch imports to Jobs/CronJobs or durable workers. Mirror images, packages and models; rehearse application rollback, certificate renewal and coordinated PostgreSQL/RustFS restores. Qualifying two replicas on one node is not an HA test. |

## Remaining implementation order

1. Port saved database-backed views and attachment-inclusive exports. Keep task status, ownership
   and assignments in the upstream records.
2. Connect channel administration, presence and durable notification delivery.
   Prove replay and deduplication before using the same transport for indexing.
3. Add general files, office conversion and cross-entity search. Test a format
   corpus, revoked permissions, and restore of the exact referenced object versions.
4. Connect the company mail and calendar systems, without Gmail. Select the
   actual server and supported protocols before implementing sync and scheduling.
5. Qualify local inference, agent isolation, employee provisioning and the
   operational controls listed above. Choose models and capacity on company
   hardware rather than substituting hosted APIs.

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
