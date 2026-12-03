# Private Drive processing

Add `self-host/storage-api/drive-files/processing` after the **full**
`drive-files` component (Kustomize rejects it otherwise), only on nodes that
passed the [preview worker qualification](../README.md#install-together). It
sets `DSS_PRIVATE_DRIVE_TEXT_ENABLED=true` and adds two gateway routes:
`POST /_workspace/drive/unpack`, which checks the session and Origin and
forwards only the ZIP bytes to the worker, and
`GET /dss/documents/{id}/text-content` to DSS with the read verifier.

## Folder upload

Drive's **Upload folder** and folder drop zip the directory in the browser.
The worker validates the archive and returns a bounded manifest and inert
file bytes; the browser then creates folders and files through the ordinary
DSS routes, which check Edit access, ownership and checksums. The hosted
`upload_extract` flow (S3 staging, DynamoDB, Lambda) stays off.

Limits: one top-level folder, 25 MiB input and expanded, 64 nodes, 12 levels,
10 seconds of parsing; Store and Deflate; PDF, DOCX, PPTX, PNG, JPEG, GIF and
WebP. Traversal, links, duplicates, encryption, nested archives and other
extensions are rejected. There is no atomic tree commit or resume: items
published before an interruption stay.

## Attachment text

`text-content` returns `{ "text": ... }` for ready private PDFs and converted
DOCX and PPTX to a caller with current View access, and `null` for other
types. DSS sends only checked PDF bytes to the worker's `/text`, which reads
up to 100 pages and 32 MiB and returns at most 512 KiB within 15 seconds.
It is plain text on request: no OCR, citations or hosted text storage.

## Optional attachment search

Off by default. Use the PostgreSQL search backend, apply the migrations and
[`search-grants.sql`](search-grants.sql) (the source function), allow DSS
`s3:GetObjectVersion` only on `arn:aws:s3:::<document-bucket>/macro|*/*/*`
(pilot: `enable_drive_object_version_reads`), then set
`DSS_PRIVATE_DRIVE_SEARCH_ENABLED=true` on all DSS replicas.

Only new private publications enter the queue, in the same transaction as
readiness. The worker extracts the exact recorded version, rechecks the
revision and stores up to 64 KiB in MacroDB; leases expire after 90 seconds
and retries back off to 15 minutes. `POST /dss/search` returns a text excerpt
under current access, never for Trash, changed revisions or images. Turning
the option off stops queuing and reads; rows remain until deletion.

## Roll back

Disable this extension before removing the converter. When retiring the
worker, also turn off `DSS_PRIVATE_DRIVE_SEARCH_ENABLED` and remove the
gateway's processing route before removing its Service. Keep the Drive read
routes and bucket access for published files.
