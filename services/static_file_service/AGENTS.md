# static_file_service (sfs)

## What it is

Shared infrastructure for file attachments across the product (documents,
email, chat). A deployable service for uploading, storing, and serving file
attachments: DynamoDB holds file metadata, S3 holds bytes, presigned URLs
handle upload.

## Start here

- `src/api.rs` + `src/api/context.rs`: router setup (`app`) and shared `AppState`.
- `src/api/file/`: the HTTP surface — `put_presigned_url.rs` (upload),
  `get_file.rs`, `metadata.rs`, `delete_file.rs`, `bulk_delete_file.rs`.
- `src/api/event/`: S3 event handling (`s3_create.rs`, `s3_message.rs`) that
  marks a file uploaded once S3 confirms the object exists.
- `src/service/dynamodb/`: the DynamoDB item operations (`put_item.rs`,
  `get_item.rs`, `mark_uploaded.rs`, `delete_item.rs`).
- `src/service/s3/client.rs`: the S3 client wrapper.
- `src/service/metadata.rs`: `MetadataClient`, DynamoDB or PostgreSQL by
  `STATIC_FILE_METADATA_BACKEND` (default `dynamodb`).
- Self-hosted fork: `src/service/postgres.rs` (metadata in MacroDB's
  `workspace_static_files.files`) and `src/api/same_origin.rs` (uploads and
  downloads through this service, `PUT /upload/{id}` and `GET /file/{id}`).
  `src/service/private_reads.rs` checks the current source for every read.
  See `infra/k8s/self-host/static-files/README.md`.

## Scope

- Owns: file metadata (DynamoDB, or PostgreSQL when self-hosted), file bytes
  (S3), upload URLs, and the "mark uploaded" transition (an S3 event, or the
  same-origin upload itself).
- Not here: granting access to the parent entity. The private read policy
  uses current `entity_access` checks and the source recorded by MacroDB.

## Upload size

- A presigned URL only limits size when the caller sets `content_length`, which
  signs that exact size into the URL. Without it, an upload can be any size.

## Checks

- `cargo test -p static_file_service` (`SQLX_OFFLINE` unset, `DATABASE_URL`
  pointing at a migrated MacroDB for the PostgreSQL adapter tests).

## Gotchas

- With `postgres` metadata there are no S3 events: `same_origin::upload`
  stores the bytes and marks the row uploaded in one request, and the SQS
  poller does not start. Keep both routes outside the API's 4 KiB body limit.
  Files share the app's origin there, so keep the sandbox CSP, `nosniff`
  and attachment-for-non-media headers on every download.
- PostgreSQL reads always use `private, no-store` and require the same
  authorization for metadata, HEAD, byte ranges and the alternate URL. Do
  not return a signed object-store GET or switch the source on a repost.
- A file is "pending" in DynamoDB until the S3 create event
  (`src/api/event/s3_create.rs`) marks it uploaded — a client finishing a
  presigned PUT does not itself update file state.
- Every route runs behind `agent_correlation::inbound::enforce_signed_scope`:
  a code-mode or routine dry-run credential is refused (403) outside the
  scope it signs (`agent_scope`). It does not read the stored correlation, so it checks
  the signed claim; keep new routes inside `app` or the same-origin router,
  which applies the same layer.
- `tree_trace` and `dynamodb_client_test` are test-only Cargo features; don't
  enable them in a deployed build.

## Related

- Rules: `.agents/rules/rust/guardrails.md`, `.agents/rules/rust/security.md`
