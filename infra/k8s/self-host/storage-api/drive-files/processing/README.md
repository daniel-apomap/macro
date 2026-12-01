# Private Drive processing

Add `self-host/storage-api/drive-files/processing` after the **full** `drive-files`
component. Use the matching DSS, `selfhost` browser and preview worker images.
Kustomize rejects this extension if the preview Deployment is missing or
comes later in the component list. Do not pair it with `drive-files/browser`.
Install only on nodes that passed the [preview worker qualification](../README.md#install-together).
Never use an unconfined fallback. The worker gets no credentials, service
account token, persistent volumes or network egress. Only the existing DSS peer
and workspace gateway can reach its ClusterIP. The only route the gateway adds
to the worker is the exact ZIP POST. It checks the current session and Origin
and forwards the ZIP bytes, not cookies, auth headers, names or folder IDs.

## Folder upload

Upstream Drive's **Upload folder** and folder drop zip the selected directory
in the browser. The hosted client uses `POST /projects/upload_extract` to get
an S3 staging URL and a request ID. The S3 EventBridge trigger enqueues
[`upload_extractor_lambda_handler`](../../../../../../services/upload_extractor_lambda_handler/);
that worker reads DynamoDB request state, registers the tree through internal
DSS routes, stores the files and publishes completion. The private
PostgreSQL request store does not replace that worker. Keep those hosted
routes and triggers off.

The opt-in private flow still uses the shared Drive controls and ZIP writer.
The same seccomp-confined worker validates the archive and renders Office
previews. It never writes a file at a path named in a ZIP. The worker
returns a bounded directory manifest and inert file bytes. The browser checks
the whole reply before creating anything. It creates folders through the
ordinary checked `/dss/projects` route and files through the same private Drive
reserve/PUT workflow as a file picked on its own. DSS still checks folder Edit
access, upload ownership, checksums and ready state. These are ordinary
folders and documents with their usual initial and inherited permissions.

The archive needs one top-level folder. Limits are 25 MiB each for input and
expanded bytes, 64 total nodes including implicit directories, 12 path
levels, and 10 seconds of parser wall time. Store and Deflate, explicit
empty directories, and PDF, DOCX, PPTX, PNG, JPEG, GIF and WebP files are supported.
The parser rejects traversal, absolute paths, aliases, duplicate entries,
links, special entries, encrypted entries and unsupported file extensions.
It never recursively expands another archive. DSS checks the extracted file
bytes on upload. The parser ignores common hidden/OS files inside the chosen
folder. A picker cannot report directories that have no files; folder drop can.

The browser does not automatically retry writes or continue after logout. Keep
the tab open. Once publication starts, successful items survive a rejected
sibling or an interrupted session. There is no atomic tree commit, rollback,
or resume after closing the tab. A standalone ZIP selected with **Upload files**
does not expand. The hosted large-folder upload limits and completion
tracking do not apply here.

## Non-mail attachment text

`GET /dss/documents/{id}/text-content` returns the existing `{ "text": ... }`
shape for ready private PDFs and converted DOCX and PPTX. It needs a live workspace
session and a current document View grant. Markdown uses the usual live
collaborative reader. Raster images and other unsupported types still return
`{ "text": null }`. Private binaries never fall back to hosted text storage.
DSS sends only checked PDF bytes to the internal `/text` parser. It checks
document visibility, readiness,
revision and byte identity again before returning the response. No storage
URLs or caller-supplied object IDs go to the parser.

Poppler runs inside the preview sandbox. It reads the first 100 pages, takes
at most 32 MiB of input and emits at most 512 KiB of UTF-8, with a parser
deadline of 15 seconds. Empty text, rejected files and documents outside
these size bounds have no extracted text. The existing viewer and original
file downloads do not require text extraction. This provides plain text on
request, not OCR, citation rectangles, search indexing or a `DocumentText`
cache. The hosted [`document_text_extractor`](../../../../../../services/document_text_extractor/)
extracts PDF citations from object events and writes `DocumentText`. The
hosted upload finalizer and DOCX unzip/parts worker remain disabled for this
profile.

This is about files already uploaded to Drive. The **Email attachments**
view, opening a mail attachment as a Drive document, mailbox grant sync
and email attachment cleanup are email-service flows. They are not enabled
here. This also does not replace the static-file attachment service or add
image transformations, archive-to-email, mail/calendar sync, agents, or
other deferred workflows.

## Optional attachment search

Attachment search is off by default. It does not require
`DSS_PRIVATE_DRIVE_TEXT_ENABLED` or private file cleanup. The on-demand
`text-content` endpoint does not read or write this projection.

1. Install the private Drive converter and its `/text` endpoint. Use
   [PostgreSQL search](../../../../../../crates/search_service/SELF_HOST_SEARCH.md)
   (`postgres` or `postgres_with_channel_find`).
   Apply the MacroDB migrations and the Drive Files, Sync and PostgreSQL search
   grants. Apply [`search-grants.sql`](search-grants.sql) as the database owner
   for the dedicated DSS role. This does not grant object cleanup DML.
   On a disposable installation without file cleanup or folder copy grants,
   run [`check_search_grants.sql`](check_search_grants.sql) as the DSS login
   with `psql -X -v auth_database=YOUR_AUTH_DATABASE -f check_search_grants.sql`.
   The check requires the scoped receipt, projection and source proof
   privileges and rejects room payload access and broader journal writes.
2. On the approved canonical bucket policy, permit DSS `s3:GetObjectVersion`
   **only** on `arn:aws:s3:::<document-bucket>/macro|*/*/*`. Keep `ListBucket`,
   `ListBucketVersions`, cross-bucket accesses and anonymous access off.
   Do not give the converter object credentials or send it object URLs.
   Keep the bucket single-writer. No change to the running pilot's policy is
   implied by this setup. For the UpCloud pilot infrastructure source, the
   corresponding opt-in is `enable_drive_object_version_reads`; it defaults
   to false.
3. On all DSS replicas using that store, set `DSS_PRIVATE_DRIVE_SEARCH_ENABLED=true`.
   Verify with two disposable browser users before adopting it. Leave it off
   if the restricted version GET or the node's parser sandbox is unqualified.

Only **new private publications** of original PDFs and converted DOCX or PPTX enter
the queue. Readiness, the exact object versions and pending search work commit
in the same transaction. The worker claims one job per replica at a time,
reads the exact recorded original PDF or converted preview version, and sends
only its bytes to the sandbox. It checks the SHA-256 for original PDFs.
After extraction it checks the revision and receipt again and saves up to
64 KiB of UTF-8 in MacroDB. Transient failures do not block the upload. A
crashed worker's lease expires after 90 seconds. Temporary errors retry
after 10 seconds, with backoff up to 15 minutes. Empty or rejected text is
terminal. Search only reads completed, current text; pending work cannot
create a match or exclude a title.

Human-session `POST /dss/search` uses current access on the primary and
returns a capped text excerpt, with no citation regions or page jumps.
It does not search Trash, deleted files, changed revisions, images, mail,
historical files, or a different store's receipts. Permanent metadata
deletion removes the text even if the object cleanup still has work. File
contents remain private data in the MacroDB snapshot and backups. Turning
the option off stops queuing, extraction and reads. Existing rows remain
until deletion and pending jobs can resume if re-enabled for the same store.

## Disposable checks

- `python3 -m unittest discover -s infra/k8s/self-host/storage-api/drive-files -p test_processing.py`
  checks Store and Deflate ZIPs with exact PDF, DOCX and PPTX bytes, an empty
  directory, unsafe and oversized input rejection, and Poppler text in the
  per-file Linux seccomp jail. It does not write a Drive folder.
- `WORKSPACE_NGINX_BIN=/path/to/nginx python3 infra/k8s/self-host/storage-api/drive-files/test_proxy.py`
  checks the real route fragments against loopback doubles. It checks which
  credentials the verifier and processor receive.
- For this component, use `--processing` in the
  [pinned-image and CNI checks](../../../../upcloud-workspace/pilot/drive-objects/worker-qualification.md).
  An Office-only probe or successful image pull is not evidence for ZIP or text.
- Run [`check_processing.py`](check_processing.py) against a disposable
  loopback gateway on a stack with the real DSS, current auth verifier, a
  versioned fixture bucket and the full processing and search opt-ins. Start
  from the [two-user session fixture](../../qualification/README.md#reproduce).
  Run `prepare_gateway.py` with `--drive-processing` and listen on loopback
  port 15983 for the parser. Set `DSS_PRIVATE_PDF_READS=true`,
  `DSS_PRIVATE_DRIVE_UPLOADS=true`, `DSS_PRIVATE_DRIVE_TEXT_ENABLED=true`,
  `DSS_PRIVATE_DRIVE_SEARCH_ENABLED=true` and the loopback converter origin.
  Set `WORKSPACE_DRIVE_PROCESSING=true` on the parser. Give DSS the scoped
  files, sync and search grants. Keep `DSS_SEARCH_BACKEND=postgres` and omit
  `OPENSEARCH_*`. Set the fixture team's link-sharing default to Off before
  uploading. Otherwise a known link can remain readable without a direct
  grant, while still being absent from search. Pipe the `cookies` output to:

  ```sh
  bun "$auth/session-fixture.mjs" cookies |
    python3 -B "$drive/processing/check_processing.py" 15982 \
      crates/search_service/fixtures/drive_folder_search_request.json
  ```

  The check requires a real publication from the ZIP response, an exact
  original from export, a PDF range and a body-only search hit. It tests a
  direct grant and its revocation with the same reader session. It does not
  exercise OTP, the picker, or CNI. `--without-pptx` checks an older DSS
  release and cannot qualify PPTX.
- On PostgreSQL 18.7 with all 943 migrations from `9f762ab`, the attachment
  search grant check passed with cleanup and copy grants absent. It failed
  after adding journal `UPDATE (preview_version)`. With that extra grant
  removed, the real claim, finish and body SQL passed as the restricted role
  on synthetic PDF and DOCX receipts. Changing the PDF revision or the DOCX
  preview receipt removed its match. This did not issue a versioned S3 GET or
  test publication or extraction through DSS.
- The local packaged processor
  (`sha256:36a588223ebaad21ecfdd9787f201d781cd1e684478a7d825689f21384f3c997`)
  parsed a PDF and a converted DOCX in the disposable sandbox. Nested Bubblewrap
  could not mount its private `/proc` under the default OCI process masks.
  Do not remove isolation controls to make the worker start. Qualify the approved
  runtime and node profile before enabling either text option on an installation.
- A separate service check paired that processor with DSS `9f762ab`, two
  signed-in fixture users and a disposable versioned store. The gateway
  rejected signed-out and cross-origin ZIPs. For an accepted folder ZIP, the
  client published the extracted PDF and DOCX through DSS. Both opened as
  PDFs, returned body text and matched a folder search on their contents.
  The second user saw neither file's text before sharing or after revocation.
  This exercised the indexer, not the browser picker or the pilot runtime.
- On a disposable combined stack, use two fixture accounts and the packaged
  browser. Pick or drop a directory with a nested PDF, DOCX and PPTX into an
  editable folder. Reload, open the files, and download the Office originals.
  Verify a View-only fixture cannot import into that destination. Check
  `text-content` for all three files before and after granting
  and revoking folder View. Ungranted and signed-out reads must fail. With
  the worker unavailable, a new folder import must fail before publication,
  and authorized reads of existing files must still work.

The disposable checks do not qualify the full browser workflow, the live
indexer's target store access, Office fidelity, or the site's CNI policy.
Qualify those separately before enabling them. Disable this extension before
removing the converter. If the worker is being retired, also turn off
`DSS_PRIVATE_DRIVE_SEARCH_ENABLED` and remove the gateway's processing route
before removing the worker's Service. Keep the paired Drive read routes and
bucket access for published files.
