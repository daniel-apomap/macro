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

## Roll back

Disable this extension before removing the converter. When retiring the
worker, also remove the gateway's processing route before removing its
Service. Keep the Drive read routes and bucket access for published files.
