# Private Drive lifecycle

These are independent, default-off DSS backends for the existing browser
GraphQL mutations on `/dss/items/soup/graphql`. They add no gateway routes.
Keep the live-session verifier, production authentication without `local_auth`,
and `DSS_SQS_CONSUMERS_ENABLED=false`. No REST purge or legacy account purge
should be exposed. This component supplies no deployment patch.
For the UpCloud pilot, follow the [staged release and rollback sequence](../../../upcloud-workspace/pilot/drive-lifecycle/README.md).

Both private mutations require the caller's own verified human session on
the HTTP request, plus ownership. An internal acting-user ID, a Macro API
token, a user API key or a WebSocket upgrade does not establish that session.
DSS also refuses credentials attributed to a program and requests marked
`x-macro-code-execution`.

## Permanently delete a published private file

Apply the `create_private_drive_file_versions`,
`add_private_drive_reference_guards` and `skip_empty_attachment_release_transition`
migrations on the private MacroDB. The empty-transition migration lets
PostgreSQL 14 finish a cascade with no mail links, without granting DSS
access to the mail queue. Apply [the opt-in grants](file-deletion-grants.sql)
after the runtime, native and Drive file grants. Use the same primary database
and versioned canonical bucket as [Drive uploads](../drive-files/README.md).
The S3 identity needs the existing exact-version delete permission, not prefix
or unversioned deletion. `DSS_PRIVATE_PDF_READS=true` must remain set.

- `DSS_PRIVATE_FILE_CLEANUP=drain` records new uploads' version receipts and
  drains committed cleanup jobs. It refuses new delete requests.
- `DSS_PRIVATE_FILE_CLEANUP=postgres` also admits `deleteEntitiesPermanently`
  for a trashed PDF, PNG, JPG, JPEG, GIF, WebP, DOCX or PPTX owned by the signed-in user.
  The file needs its original ready revision and a receipt for this bucket and
  endpoint. DOCX needs one BOM with no editable parts. PPTX needs its single
  original `DocumentInstance`. Both need a recorded PDF rendition version and
  PPTX requires the forward receipt migrations. Files with attached mail, conversation attachments,
  any discussion messages (including deleted messages), a native room or
  additional revisions are not eligible.
- Unset or `disabled` stops the cleanup worker and capture for cleanup.
  The separate attachment search opt-in can still record versions. Do not
  disable the worker to stop admission if work remains. Use `drain` first.

When capture is on, readiness and the exact S3 version IDs commit together.
Uploads published without capture are not backfilled. Metadata, access and
the enqueue transition commit together before the worker can act. The
mutation's success does not mean object erasure has already finished. The
worker leases one job at a time, erases each recorded version, publishes
the normal document purge event to the private broker, then acknowledges
the lease. An expired or interrupted attempt can repeat the same version
deletes and removal event. It never lists and erases a prefix or guesses an
object version from the latest key.
Failures retain the receipt. Before turning the worker off, check that
`private_drive_file_versions` has no rows with `available_at IS NOT NULL`
using the [release check](check_release.sql) with `-v check=deletion-drained`.
Investigate jobs that stay due or keep increasing `attempt`. Do not clear
them to make that check pass.

The grants script also enables the two document reference guards. Apply it
in a quiet window: enabling the triggers briefly locks the messages and
attachments tables against writes. The guards order new document references
with deletion and refuse references to missing or trashed documents. Other
parent and attachment types are unchanged. Run `check_release.sql` with
`-v check=deletion-guards` before opening deletion admission. DSS refuses
deletion if either guard is disabled. Close deletion admission before
disabling either guard.

Do not move this journal to another store or restore it while a worker is
running. Keep the journal, MacroDB snapshot and matching object-store backups
under one recovery procedure. Unknown versions from a failed upload with a
lost storage response are still an operator reconciliation problem, as before.

## Duplicate a folder-only tree

Apply [the read grants](folder-copy-grants.sql) after the runtime grants and
set `DSS_PRIVATE_FOLDER_DUPLICATION=folders_only`. It does not need object
storage or a cleanup worker.

`duplicateEntities` copies the names and hierarchy of a live tree of at most
100 nested folders plus the root. The requester must own each live folder.
Any pending folder, filed document, chat, database, form, email link or legacy
workspace file rejects the entire request. A document or chat still filed in
the tree's live folders counts even if it is in Trash. Trashed subfolders and
their contents are not part of the copy.
A successful copy is a new top-level tree with link sharing off. It does not
copy grants, link policies, properties or appearance. All metadata and owner
grants commit in one transaction. Inspect Drive after an ambiguous response
before repeating a copy; the upstream mutation has no request ID.

## Duplicate a tree with private binaries

Apply the `create_private_drive_copy_objects` migration and
[binary copy grants](binary-copy-grants.sql). Set
`DSS_PRIVATE_FOLDER_DUPLICATION=binary` with `DSS_PRIVATE_FILE_CLEANUP=drain`
or `postgres` and enable the browser or full Drive upload profile. That profile
must serve all copied formats, including previously published Office originals
and previews. Draining expired staging alone does not require upload admission.
The canonical private bucket needs versioning, version-qualified
reads and exact-version deletion. Set `enable_drive_object_version_reads=true`
in the existing pilot infrastructure to grant `GetObjectVersion` only on
the existing human document key pattern. No listing, unversioned deletion or
second bucket is required. Qualify version reads, conditional PUT, object
metadata and exact-version deletes against the chosen S3 implementation
before enabling the backend.

This mode also copies empty trees. A single operation can copy no more than
eight documents, 64 MiB of original and rendition bytes, and 100 combined
subfolders and files. Each process runs one binary copy at a time for at most
45 seconds. Supported content is an owned, live PDF, PNG, JPG, JPEG, GIF, WebP
or unedited DOCX or PPTX with a current receipt in the canonical bucket.
Office files copy the original and the recorded PDF without running a converter.

The service rechecks the source owner, each document's access and immutable
receipt, and the human recipient. It creates no destination metadata while
copying bytes. New top-level folder and document rows, owner grants, version
receipts and retirement of copy intents commit together. Link sharing starts
off. Permissions, properties, annotations, document history, and other
attachments do not transfer. The source is never moved, retitled or deleted.
No hosted copy or purge runs on failure.

Before each object write, PostgreSQL records its fresh destination key. The
worker can remove the exact staged version after expiry, even if the copy
process dies or its PUT response is lost. If HEAD cannot identify that
version by the copy marker, the worker keeps the intent instead of deleting
anything else. Unknown intents need operator review if they do not clear.
Do not overwrite, repurpose or manually delete keys recorded by a still
running worker. No partially copied folder is visible while this work drains.

Native rooms are not copied in `binary` mode. A task, note, spreadsheet,
canvas, chat, database, form, linked mail, legacy folder file, or an
unreceipted or revised binary rejects the whole copy. Trashed subfolders
stay outside the copy. This backend does not change trash or permanent deletion.

To roll back admission, set `DSS_PRIVATE_FOLDER_DUPLICATION=binary_drain`.
It keeps ordinary folder-only copy and drains expired binary staging. After
old admitting pods stop, run `check_release.sql` with `-v check=binary-drained`
before removing the worker, read grant, or binary copy database grants.
Reconcile unresolved intents before disabling cleanup. Published files use
ordinary Drive metadata and keep their exact version receipts through
application rollback. Stop both workers during a database or object-store
restore and recover the journals and the matching bucket together.

## Include one plain Markdown note

Apply the `create_private_native_folder_copy_tickets` migration and
[native copy grants](native-copy-grants.sql) after the binary copy prerequisites.
Enable `WORKSPACE_NATIVE_FOLDER_COPY_ENABLED=true` on the private room service,
then select `DSS_PRIVATE_FOLDER_DUPLICATION=binary_and_markdown` in DSS. Both
services use the same MacroDB. Use the existing private `OVERRIDE_SYNC_SERVICE_URL`,
`SYNC_SERVICE_AUTH_KEY`, and `DOCUMENT_PERMISSION_JWT`, and only the existing
internal sync listener. With `MACRO_SECRETS_DIRECTORY`, set DSS's
`SYNC_SERVICE_AUTH_KEY` to the mounted filename, not its contents. The room
service reads the key value from its environment. Do not route the staging
endpoint through the browser gateway. Neither runtime reads the staged seed
table. DSS gets only Execute on the one-use install function, not access to
room bytes.

The existing `duplicateEntities` action accepts at most one Markdown note
within the same wholly owned source tree and eight-document limit. It accepts
plain paragraphs and unformatted text only, up to 64 KiB of text and 2 MiB of
durable room history. Media reservations, links or other embedded references,
comment marks, unknown fields, rich text, tasks, spreadsheets and Canvas
reject the whole operation. The source must be a ready, owned private note.
No browser-buffered edit is promised until the room service acknowledges its
write. A committed edit between staging and publication rejects the copy.

The room service reads the locked checkpoint and updates and reconstructs
only the accepted current text in new Loro containers. The 60-second ticket
binds the user, source revision, destination document and copy. DSS consumes
it in the same transaction that creates the unshared folder and documents.
The function installs a new room, indexes it from revision zero and records
only the new system seed peer. No source history, grants or media bytes are
copied. There is no visible destination on a denied, expired or stale ticket.

To stop native admission, switch DSS back to `binary` (or `binary_drain` to
stop binary admission too). Wait until all old DSS replicas stop staging and
the room service's expiry sweep empties `workspace_sync.folder_copy_tickets`.
Run `check_release.sql` with `-v check=native-drained` before disabling native
staging and removing the install grant if no longer needed.
Published notes stay available as normal private rooms.

## Qualify on disposable data

Use a new MacroDB, private Kafka, a disposable versioned S3 bucket and two
fixture users through the existing browser gateway. For deletion, upload after
enabling receipt capture. Try Delete Forever before trashing and as a user with
the highest non-owner access the file supports (Comment for a PDF); neither
attempt should enqueue. Then trash and delete as owner.
Use an independent fixture identity to check that only the recorded versions
are removed, including both objects for an Office file. Interrupt the worker after one
object disappears, restart it after the lease expires, and verify the remaining
job drains. Do not run this check against an employee or production bucket.

For duplication, copy a nested folder tree whose source has direct grants.
Verify the new hierarchy as owner and check that the former grantee cannot
read it. In `folders_only` mode a live file must still reject the request.
In `binary` mode, replace the latest version of a source fixture's key with
different bytes using a test operator. Copy must read the recorded version.
Repeat with an interrupted write and a source moved or trashed before
publication. The root must stay hidden and only staged destination versions
may be removed. A tree with another owner's nested folder always fails.
