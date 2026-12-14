# Private Drive processing

Add `self-host/storage-api/drive-files/processing` after the **full**
`drive-files` component (Kustomize rejects it otherwise), only on nodes that
passed the [preview worker qualification](../README.md#install-together). It
sets `DSS_PRIVATE_DRIVE_TEXT_ENABLED=true` and routes
`GET /dss/documents/{id}/text-content` to DSS with the read verifier. Folder
uploads need no worker: the self-hosted web app creates each folder and
uploads each file through the ordinary DSS routes.

## Attachment text

`text-content` returns `{ "text": ... }` for ready private PDFs and converted
DOCX and PPTX to a caller with current View access, and `null` for other
types. DSS sends only checked PDF bytes to the worker's `/text`, which reads
up to 100 pages and 32 MiB and returns at most 512 KiB within 15 seconds.
It is plain text on request: no OCR, citations or hosted text storage.

## Search indexing

To opt into [private upload search](../../../../../../crates/search/search_service/SELF_HOST_SEARCH.md#private-drive-upload-text)
on top of processing:

1. Use `DSS_SEARCH_BACKEND=postgres` or `postgres_with_channel_find`. Apply
   the standard search grants and MacroDB migrations through
   `validate_private_drive_pptx_receipts`, then apply
   `psql -X -v storage_role=YOUR_DSS_ROLE -f search-grants.sql` as the owner
   from this directory.
2. Grant DSS `s3:GetObjectVersion` on the same document keys it can already
   read. The pilot setting is `enable_drive_object_version_reads=true`.
3. Set `DSS_PRIVATE_DRIVE_SEARCH_BACKEND=postgres` on all DSS instances.
   Keep the private store origin and bucket stable. Search text is sensitive
   data in MacroDB and its backups. Only uploads published with indexing
   enabled receive new search receipts. Missing write grants prevent
   publication; parser outages leave jobs pending and uploads readable.
   The preview worker accepts one job at a time. If an Office upload or
   on-demand read overlaps indexing, the worker can return 503. Retry that
   request. Background extraction retries on its own.

## Roll back

First set `DSS_PRIVATE_DRIVE_SEARCH_BACKEND=disabled` on all DSS instances
before removing the indexing grants. This stops indexing and body matches
without deleting persisted text.

Disable this extension before removing the converter. When retiring the
worker, also remove the gateway's processing route before removing its
Service. Keep the Drive read routes and bucket access for published files.
