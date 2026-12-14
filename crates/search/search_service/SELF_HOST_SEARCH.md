# Self-hosted PostgreSQL search

With `DSS_SEARCH_BACKEND=postgres`, DSS's existing `POST /dss/search` serves
the upstream [Home Signal body](inbound/fixtures/home_signal_request.json), workspace
Search, [Drive folder search](inbound/fixtures/drive_folder_search_request.json),
[My Tasks](inbound/fixtures/my_tasks_search_request.json) and company-only CRM
search from PostgreSQL.
Search is partial by entity type: mixed requests return the supported kinds.
OpenSearch mode is unchanged.

## Search contract

| Source | Available matches and filters | Omitted |
| --- | --- | --- |
| Documents and tasks | Uploaded, non-trashed titles; current Markdown, Spreadsheet and Canvas room text; optional [private PDF, DOCX and PPTX text](#private-drive-upload-text). Live direct, inherited, team and channel grants; viewer notification states; IDs, owners, file types, attachment presence, task subtype, direct folder scope, explicit tag options (`any`/`all`). Task filters cover assignees, status, priority, project references and start/due dates. | Other body formats, jumps inside the editor, favorites, typed tag names. |
| Folders | Non-trashed, uploaded projects: title, owner, notification state and tag options. `project_ids` matches immediate children; `include_root` adds the selected folders. | Recursive search, other folder properties. |
| Chats | Granted chat names, IDs, owners and notification states. | Message text, role and folder filters. |
| Agent sessions | Granted, listed session names, IDs and owners. | Hidden sessions and folded messages. |
| Channels | Stored names for active members, IDs, types and notification states. | Derived names for unnamed channels and DMs. |
| Channel messages | Root and reply text for active members, with channel, sender, mention and thread filters; Home's `channel_thread_filters` match posters and mentions. Returns the message ID and the reply's root ID. | Separate thread results. |
| CRM companies | Company-only `name` or `name_content` with `include_crm`: custom names, directory names and domains, for current members of the owning team. Archived-only requests require admin or owner. | Mixed-source requests, `/search/simple`, contacts, pipelines, content. |
| Mail | Synced subjects, plain text (snippet if missing) and sender for owned and delegated inboxes. Filter by inbox, thread, direct Drive folder, effective provider label, sender, recipient, CC, BCC, sent date, attachment presence, importance, read or done. Both routes exclude disconnected, missing, junk, trashed and sign-in messages. | Individually shared threads, label names that exist only as workspace tags, `from:me`, CRM scopes, HTML-only text beyond the snippet. |
| Calendar, calls, initiatives, databases, forms, foreign entities, Passwords | Not searched here. Projects, Drive and database rows use their own APIs. | Unified result variants. |

## Semantics

- A notification must belong to the viewer, apply to the entity and not be
  deleted; `["unseen", "seen"]` excludes `done`. A notification or
  request-supplied ID never grants access; link-only sharing is not
  discoverable. Each page reads a fresh primary snapshot; nothing is cached.
- Property filters AND across clauses and OR within one. Date ranges include
  the start and exclude the end. Tag options resolve only to the viewer's
  personal or current team's definitions. Typed `status:`, `priority:`,
  `assignee:`, `author:` and channel `from:` (sender) work; typed `tag:`,
  `in:#` and inbox names are not resolved.
- Matching is a literal substring (`partial` ignores case, `exact` does not).
  All positive terms must match the same field or message, a minus term
  excludes, and quoted phrases stay together. No scoring, stemming or DSL.
- Room bodies count only when `indexed = wanted = rooms.head`; search reads
  the first 65,536 characters (16,000 for channel messages). Spreadsheet text
  covers visible sheet names and literal cells, not formulas or hidden
  content; Canvas covers text and shape labels. Room excerpts carry no editor
  node ID, so they are not jump targets.
- Bounded windows: up to 257 grant rows per source and type, 16,384 grants
  across 128 sources, 256 distinct entities, 16 property clauses and 32 tag
  options, and 129 timeline keys in up to 128 channels. An undecidable
  notification or thread probe returns 503. Each statement has a 2-second
  timeout.
- Pages sort each window by `updated_at` descending with stable ties; this is
  not a global relevance sort. Follow `next_cursor` even after an empty page
  (workspace Search shows **More Results**), and reuse a cursor only with the
  same query and filters. `/search/simple` has no cursor.
- Both mail routes look for the longest indexable positive word or phrase
  across synchronized history before paging. The subject, body and sender
  trigram indexes find up to 257 candidates. At most 256 candidates are
  sorted directly; for broader searches, operator-only requests and text
  without three adjacent letters or digits, use chronological windows.
  Windows hold 64 threads from at most 32 inboxes. Each thread contributes
  its newest matching visible message, including matches beyond the old
  32-message and 16,384-character cutoffs. The result excerpt is at most
  320 characters. For example, try `type:email invoice cc:buyer@example.test`
  or `type:email label:purchases before:2025/01/01 invoice`.
  Mail-only requests skip up to four empty windows per page. Mixed searches
  inspect one. Follow `next_cursor` for more results. A single AI tool call
  is not exhaustive for common words or filters alone. Restart pre-upgrade
  searches with no cursor. No `email_search_event` is acknowledged.
- Company search keeps `(last_interaction DESC, id DESC)` across pages,
  inspects up to 256 companies and returns 503 rather than an incomplete
  match for a company with more than 129 domains. Its cursor is team-scoped.

## Stage and deploy

1. Apply the MacroDB migrations, including `workspace_document_search`. The
   `workspace-documents` projection worker indexes new, edited and copied
   rooms at their committed revision; an
   [operator backfill](../../../infra/k8s/self-host/storage-api/sync/README.md)
   can enqueue older ones.
2. Apply the [route-all grants](../../../infra/k8s/self-host/upgrade/README.md#public-runtime-grants)
   and, as the MacroDB owner,
   `psql -X -v storage_role=YOUR_DSS_ROLE -f crates/search/search_service/self_host_search_grants.sql`.
   The room grant covers only `document_id` and `head`.
3. Set `DSS_SEARCH_BACKEND=postgres` and omit `OPENSEARCH_*`.
4. [route-all](../../../infra/k8s/self-host/storage-api/route-all/README.md)
   forwards `POST /dss/search` with the live session check.

## Private Drive upload text

The [Drive processing component](../../../infra/k8s/self-host/storage-api/drive-files/processing/README.md)
alone only enables on-demand reads. To store search text, follow its
[indexing steps](../../../infra/k8s/self-host/storage-api/drive-files/processing/README.md#search-indexing).
Both PostgreSQL search modes support it. It is disabled by default.

On publication, DSS records the exact original and preview object versions
and queues indexing in the same transaction. Each DSS process handles one
job at a time. It sends the original PDF or converted Office PDF to the
private parser. The worker stores up to 64 KiB of UTF-8 from the first 100
pages. No OCR. Empty or unsupported files and uploads without a receipt
remain title-only. There is no backfill by reading the latest object.

Only personal sessions on `POST /dss/search` can get body matches. Programs,
agent accounts and `/search/simple` cannot. Search checks the current
grant window, configured store, published revision and file state in the
same primary snapshot. A stale body can neither match nor exclude a title.
No object or parser request runs during search. Trash hides matches but
retains the projection for restore. Permanent document removal cascades
to the search text, not the version journal.

## In-channel Find

`DSS_SEARCH_BACKEND=postgres_with_channel_find`, with its
[gateway component](../../../infra/k8s/self-host/storage-api/channel-find/README.md),
adds the [browser request](inbound/fixtures/channel_find_request.json) at
`POST /dss/search/channel`. It needs a personal session and current
membership, checked on every continuation.

Find matches one literal substring of stored message text and counts matching
messages, sorted by `(COALESCE(thread_id, id) DESC, id DESC)` so replies stay
with their root. Deleted messages and system roots do not count. The
`pg-find-v1` cursor binds the channel and last sort key. Every response carries
the exact count at its snapshot. A channel with more than 2,048 stored rows or
4 MiB of live text returns 503 (shown as **Unavailable**) rather than a partial
or approximate count; a non-member gets 403.

## Tests

Run `cargo test -p search_service_core -p search_service_inbound -p search_service_outbound`
against a disposable migrated MacroDB with `SQLX_OFFLINE` unset. The fixtures
cover mailbox delegation, revocation between pages, sign-in messages, sparse
pages, notification states, tags, task filters, channel membership and CRM team
scope. Use `rehearse.py --mail-search` to exercise the column grants separately.
