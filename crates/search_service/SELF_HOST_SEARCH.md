# Self-hosted PostgreSQL search

DSS's existing `POST /dss/search` accepts the upstream
[Home Signal body](fixtures/home_signal_request.json) and the
[company-only CRM body](fixtures/crm_company_request.json). The same route
handles workspace Search, [Drive folder search](fixtures/drive_folder_search_request.json)
and [My Tasks](fixtures/my_tasks_search_request.json). Search is partial by
entity type. The response has no field for unsupported kinds; mixed requests
return the supported kinds. OpenSearch mode and the legacy
`workspace-documents` endpoint are unchanged.

## Search contract

| Source | Available matches and filters | Omitted |
| --- | --- | --- |
| Documents and tasks | Uploaded, non-trashed titles, current private Markdown, Spreadsheet and Canvas room text, and optional text from version-pinned private PDF, DOCX and PPTX files. Live direct, inherited, team and channel grants; exact viewer notification states; IDs, owners, file types, attachment presence, task subtype and direct folder scope. Task filters cover assignees, status, priority, project references and start/due dates. Task hits include those properties. Documents and tasks support explicit tag options (`any`/`all`). | Other body formats, jumps inside the editor, favorites and typed tag names. |
| Folders | Non-trashed projects that are not upload-pending. Title, owner, notification state and explicit tag options under live grants. `project_ids` matches immediate children; `include_root` also matches the selected folders. | Recursive search and other folder properties. |
| Chats | Non-trashed granted chat names, chat IDs, owners and notification states. | Chat message text, role and folder filtering. |
| Folded agent sessions | Granted, listed session names, IDs and owners. Home does not send a notification state for this source. | Hidden sessions and folded messages. |
| Channels | Stored channel names for active members, channel IDs, channel types and viewer notification states. Thread notifications do not match channel-level filters. | Derived names for unnamed channels/DMs and non-participant scope. |
| Channel messages | Root and reply text hits in workspace Search for active members. Apply channel, sender, mention and thread filters. Home additionally sends `channel_thread_filters`, which can match an active participant who posted the live root or a reply, or was mentioned there. Return the message ID and the reply's root ID. In-channel [Find](#in-channel-find) is a separate opt-in. | No separate thread entity result. Channel-name notification state does not filter message results. |
| CRM companies | The company-only unified `name` or `name_content` request with `include_crm`. Matches custom names, directory names and domain strings. Only current allowed members of the owning team can see results. Archived-only requests require admin/owner. | No CRM companies in mixed-source requests or `/search/simple`. No CRM contact, pipeline or company content search. |
| Emails, calendar events and calls | Not searched in this mode. | Email and calendar sync and delegation are deferred. Calendar Files is client-only. Meeting rooms do not supply a searchable recording or transcript. |
| Initiatives, databases and forms | Projects searches initiative titles through its scoped Soup operation. Drive lists accessible databases and forms through their own APIs and filters their names. Database row search uses its own GraphQL query. | No unified response variants. Initiative titles and database or form names need authorized providers and result types for workspace Search. Rows and form responses need separate content and access rules. |
| Foreign entities and Passwords | Not searched. | No access to external integration or vault content in this adapter. |

A notification must belong to the viewer, apply to that entity and not be
deleted. `["unseen", "seen"]` excludes `done` and items with no notification.
The filter is optional when the state list is empty. A notification or
request-supplied ID never grants access. Link-only sharing is not discoverable.
The adapter takes a new primary read-only snapshot on each page; it does not
cache access, notification states or hits.

Structured property filters perform an AND across clauses and an OR across
options and references within a clause. Date ranges use inclusive starts and
exclusive ends. The adapter probes the requested definitions and six system
task definitions. Named tag option IDs can resolve only to the viewer's
personal or current team's tag definitions. Private, database-owned and other
inaccessible definitions cannot match, even through `has_date: false`. Typed
`status:`, `priority:`, `assignee:` and `author:` on tasks use these same live
facts. Typed `from:` on channel searches matches message senders, not channel
names. Typed `tag:`, `in:#` and inbox names are not resolved by this adapter.

The PostgreSQL match is literal substring (`partial` ignores case; `exact`
does not). All positive terms must match the same field or message, and a
minus excludes a matching name or body in the searched fields. Quoted phrases
stay together. This is not OpenSearch scoring, stemming, DSL or dynamic
term matching. Private room bodies must have `indexed = wanted = rooms.head`.
Search uses the first 65,536 characters. Room excerpts have no editor node ID,
so the current web mapper does not render them as content jump targets.
Channel message matching uses the first 16,000 characters.

The native worker reads only explicitly supported registers from the current
private room, with no external call. Spreadsheet projection includes live sheet
names and literal cells. It omits hidden sheets, rows and columns, deleted or
retained-only sheets, formulas, custom number formats and cells containing
the editor's `<m-` mention marker. Sheets with merges, filters, or current
table entries contribute names only; ambiguous table ownership suppresses
cell text. Canvas projection includes text and
rectangle, ellipse and connector labels in the live scene. It omits decorators,
links' URLs, artifacts, unknown kinds, comments and saved editor metadata.
Native projection limits each room read to 8 MiB of checkpoint and deltas, and
the searchable output to 64 KiB.

[Optional private Drive attachment search](../../infra/k8s/self-host/storage-api/drive-files/processing/README.md#optional-attachment-search)
matches up to 64 KiB of extracted text against the same terms and exclusions.
It runs only on the human-session unified endpoint, not `/search/simple`.
It looks up only IDs admitted by the same primary candidate window and omits
text whose revision or exact object receipt no longer matches. Previously
uploaded files are not backfilled. On-demand text and attachment search
have separate switches.

Metadata windows read up to 257 grant rows per source and type, with a total
budget of 16,384 grants across up to 128 sources, and inspect at most 256
distinct entity IDs. A folder scope narrows those keys after access; it does
not read the whole folder tree. Property reads run only on authorized text
hits. The request can specify up to 16 property clauses and 32 tag option IDs,
which resolve to at most two visible tag definitions. Channel messages take up
to 129 timeline keys per active channel, up to 128 channels, and read text for
at most 128 messages in the merged window. Explicit channel IDs probe those
memberships directly. If a potentially matching channel
notification or thread participant cannot be decided inside its 129-row probe,
the service returns 503. Each PostgreSQL statement runs with a 2-second
statement timeout. Every result page sorts the current windows by
`updated_at` descending, with stable type and UUID ties. This is not a global
relevance or recency sort across windows. Follow `next_cursor` even after an
empty page. Workspace Search offers **More Results** when there is no row to
scroll to. Reuse a cursor only with the same query and filters. Search does not
promise stable ordering across edits between page requests. `/search/simple`
has no cursor in its response.

The company-only request matches case-insensitive literal substrings, like
upstream CRM, and preserves `(last_interaction DESC, id DESC)` across pages.
It inspects up to 256 companies and fetches at most 129 domain keys for any
one inspected company. A company over the domain cap returns 503 instead of
an incomplete match. Membership, CRM access and the archive role are read on
the primary in the same statement as the result and its cursor. A company
cursor is scoped to its team and distinct from the mixed-search cursor.
Keep reading it across a sparse page.

## Stage and deploy

1. Apply the existing MacroDB migrations, including `workspace_document_search`
   and the notification entity projection/index migrations. Search uses the
   existing `workspace-documents` projection worker. Deploy the new room
   binary to all replicas. New, edited and copied native rooms enqueue at
   their committed revision; no deployment-time backfill scans old rooms.
   The optional [operator backfill](../../infra/k8s/self-host/storage-api/sync/README.md#optional-backfill-for-older-spreadsheets-and-canvas)
   queues at most 64 rooms per page without moving `wanted` backwards.
   Install the optional Drive projection only after qualifying its sandbox
   and exact-version object access.
2. Apply the standard
   [DSS route-all grants](../../infra/k8s/self-host/upgrade/README.md#public-runtime-grants).
   As the MacroDB owner, also apply [`self_host_search_grants.sql`](self_host_search_grants.sql)
   for the non-owner login used by DSS `DATABASE_URL`.
   For example, run `psql -X -v storage_role=YOUR_DSS_ROLE -f crates/search_service/self_host_search_grants.sql`
   with the database owner's connection to the private MacroDB. Keep the
   login private. Reapply this file for the room-head read, CRM company and
   tag option lookups. The room grant covers only `document_id` and `head`.
   Never grant sync updates, room checkpoints or the Better Auth database.
3. Build `document_storage_service` from this revision with
   [`infra/k8s/self-host/web/storage.Dockerfile`](../../infra/k8s/self-host/web/storage.Dockerfile).
   Pin the image digest in the storage overlay. Keep
   `DSS_SEARCH_BACKEND=postgres` and omit `OPENSEARCH_*`.
4. On a disposable installation, send the fixture body as two authenticated
   users to `/dss/search?page_size=100`. Revoke a direct grant, team membership
   or channel membership and repeat with a fresh request and a prior cursor.
   This validates the DSS route. To switch the browser request, include
   [`self-host/storage-api/search`](../../infra/k8s/self-host/storage-api/search/kustomization.yaml)
   after `browser-graphql`. It checks the live session and forwards exactly
   `POST /dss/search`, including both PostgreSQL cursor formats.
   Remove the component to route search back to the previous handler before
   rolling DSS back. Restart in-flight searches without their cursors. If an
   older room writer saves a native edit without enqueuing it, a fresh DSS
   search omits that body until a new writer enqueues a current revision. When
   rolling the room worker back, keep search on the DSS reader or close
   `/dss/search`. Do not send traffic to a pre-projection `workspace-documents`
   search handler while native projection rows exist. The new legacy handler
   still returns only Markdown.

## In-channel Find

The [separate gateway component](../../infra/k8s/self-host/storage-api/channel-find/README.md)
selects `DSS_SEARCH_BACKEND=postgres_with_channel_find`. This mode keeps unified
search unchanged and implements the [browser request](fixtures/channel_find_request.json)
at `POST /dss/search/channel`. It requires a personal session and current
membership in the named channel, including for every continuation. It does not
enable channel-name lookup, search across channels, or programmatic callers.

Find matches one literal substring of the stored message text. `partial`
ignores case; `exact` matches case and spacing. It does not tokenize the
query or parse Markdown, links or attachments as the hosted index does. It
counts matching messages, not occurrences, and sorts by
`(COALESCE(thread_id, id) DESC, id DESC)` so replies stay with their root.
Both membership and message visibility come from the same primary statement
snapshot. Deleted messages, deleted roots/threads and system roots do not
count. The `pg-find-v1` cursor includes the channel ID and last sort key.
Use it only with the same query and matching mode. Every response returns
the exact count at its own snapshot, even if its page has no remaining hits.
Edits between requests can change that count; the browser keeps the first
page's count for the current search.

Find checks at most 2,049 timeline rows and searches at most 4 MiB of live
message text without truncating individual messages. A channel with more
than 2,048 stored rows or 4 MiB of live text returns 503 without hits or a
count. Deleted and system rows still count toward the row budget. A
non-member gets 403 without a history probe. The statement has a 2-second
timeout and the request takes the existing app search lane.

PostgreSQL 18.7 plans used 402,000 messages and 125,000 memberships, including a
60,000-message channel and a 2,048-row, 4 MiB channel split between roots and
replies. Fresh and stale statistics in custom and generic prepared plans
used point reads for membership and roots and `idx_comms_messages_parent_history`
for the bounded timeline. The largest admitted query used 87 ms and at most
29,000 shared buffers over 72 local runs. The row-cap refusal read 2,049 keys
but no message text; the non-member plan read no message key. These are
synthetic PostgreSQL measurements, not live latency or throughput.

For larger channels, a channel-scoped trigram index and a separate index
for thread order would speed selective terms. In a disposable 60,000-row
channel, a composite trigram index found a rare match in 0.5 ms, but a
common term and a one-character term still visited all 60,000 rows for an
exact count, even before checking live roots. A production design needs a
current visibility projection and a decision on indexing and maintaining
exact common-term counts or changing the count contract. Keep the capped
path rather than substitute a recent subset or an approximate count.

## Regression fixture

Run `cargo test -p search_service` against a disposable migrated MacroDB with
`SQLX_OFFLINE` unset. `home_signal_filters_and_pages_over_current_access`
uses the real router and data, including:

- A title hit, a private Markdown body-only hit, a task hit, and a folder
  hit. The other user's private document, stale body, trashed/unuploaded
  documents and done/deleted notifications do not leak. The seen-only and
  task-only requests narrow the results.
- A notified chat and a listed agent session, but no hidden session. Changing
  the chat notification to done removes the chat.
- A notified joined channel and two content hits (an authored reply and a
  mention establish participation). The unjoined channel, deleted root,
  deleted participant reply and thread-only notification do not match. Leaving
  the channel removes both its title and its messages.
- A one-hit page followed by a ranked continuation, then the same continuation
  after direct, inherited, team and channel access is revoked. The sparse
  window test also verifies a continuation after an empty page.

The company fixture covers custom names, directory names, domain-only
matches, primary domain ordering, a timestamp tie, explicit IDs, hidden
records, two different teams, a teamless caller, a sparse window and a replayed
cursor after CRM access is revoked or from a different team. The route tests
are `company_only_search_reads_the_current_team_and_archive_access` and
`company_search_continues_after_an_empty_window`.

The Drive and My Tasks fixtures use the browser's request shapes. They check
direct folder scope, inherited grant revocation with a prior cursor, an image
title, a Markdown body-only hit, tag any/all, personal tag isolation and team
tag revocation. They also check current assignees, status and date filters.
The workspace channel fixture checks sender matching without Home's
thread-participation filter and replays a cursor after leaving the channel.
The native-room fixture checks both new body kinds, an old writer advancing
the room without updating the projection, and access after direct revocation.

PostgreSQL 18.7 plan checks used 1 million grants, 300,000 documents, 120,000
channel memberships, 400,000 messages, 160,000 recipient notifications and
100,000 body projections. The viewer had 126 active memberships. With
prepared generic and custom plans, metadata pages took 28 to 36 ms,
channel message pages took 3 to 15 ms, and the two-key body lookup took
under 1 ms. The large reads used the existing grant, recipient notification,
message timeline and body primary-key indexes. These are synthetic
self-host measurements, not hosted production table sizes or throughput.

The CRM statement was also measured with 165,000 companies, domains and
directory entries, with 15,000 companies in the searched team. Custom and
generic prepared plans took under 6 ms for visible, archived, named-ID,
denied, and no-match continuation requests. The broadest plans read at most
257 company keys through `crm_companies_team_hidden_last_interaction_idx`
and about 2,100 shared buffers. The denied plan never read a company row.

The channel and property statements were also measured on PostgreSQL 18.7 with
400,000 messages (60,000 in one channel), 125,000 memberships, 640,000 property
assignments and 110,000 definitions and options. The property seed included
one task with 100,000 assignments to check that a large entity cannot make the
lookup scan its properties. Fresh and stale statistics and both prepared plan
modes used the membership and timeline indexes for channels, and
`unique_entity_properties_assignment` and primary keys for properties. The
slowest runs used 76 ms and at most 5,722 shared buffers for channels, and
24 ms and at most 25,284 buffers for properties. These are local synthetic
plans, not measurements against the hosted database.

The room-head fence was measured on PostgreSQL 18 with 300,000 document keys,
100,000 rooms and projections, and 200,061 deltas. Custom and generic prepared
plans probed 256 document IDs in under 4.5 ms through `search_documents_pkey`
and `rooms_pkey`. The native input-budget check used `rooms_pkey` and
`updates_pkey` for one room and its 63 deltas in under 0.08 ms. The worker
still claims one pending row through `workspace_search_pending` and settles
by document ID and lease. These are local synthetic measurements.

## Providers still needed

- Historical binary uploads without verified version receipts remain
  filename-only. Do not backfill them from `DocumentText` or the latest S3
  object: neither proves which bytes belong to the published revision.
- Discussion messages under documents, initiatives and CRM records need
  their own parent access policies. Channel Find cannot authorize them.
