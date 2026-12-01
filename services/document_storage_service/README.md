# Document Storage Service

## Usage

You can use the **/docs** endpoint for a full swagger.

## GraphQL subscription compression

`GET /soup/graphql/ws` negotiates browser-native `permessage-deflate` for both
`graphql-transport-ws` and `graphql-ws`. Authentication and subscription context
are unchanged. Clients that omit compression or offer unsupported parameters
continue with uncompressed messages; no frontend decompressor is needed.

The transport in `src/api/graphql_soup/websocket.rs` uses Signal's tungstenite
fork pinned in the root `Cargo.toml`. The fork is based on 0.27, so it uses a
separate `tokio-tungstenite-signal` dependency (upstream Tokio adapter 0.27).
Other WebSocket endpoints retain their existing upstream dependencies.

Signal does not expose its handshake extension negotiation helpers publicly.
The Hyper adapter accepts known, unquoted RFC 7692 parameters with 9–15-bit
windows; quoted or unsupported offers fall back to uncompressed transport.
Both directions disable context takeover between messages. Existing default
frame/message size limits remain in place, including decompressed message limits.
The fork's `deflate` feature requires a zlib-compatible flate2 backend.

Transport regression tests (including wire-level compression and fallback):

```sh
cargo test -p document_storage_service --lib api::graphql_soup::websocket::test
```

### Measure payload savings locally

```sh
cargo test -p document_storage_service --lib measure_subscription_payload_sizes -- --nocapture
```

This starts a loopback Axum server using the production upgrade adapter and
subscribes twice to identical synthetic snapshots, with and without deflate.
The raw TCP reader counts actual WebSocket payload and frame bytes, checks RSV1,
and independently decompresses each message to verify identical JSON. No
recompression estimate, production data, or per-message production logging is
involved. The fixture is
`src/api/graphql_soup/websocket/measurement-entity.json`.

With the pinned dependencies, the local measurement is:

| Message | Plain payload | Deflate payload | Payload saved |
| --- | ---: | ---: | ---: |
| Connection acknowledgement | 25 B | 27 B | -8.00% |
| Synthetic 1-entity snapshot | 632 B | 360 B | 43.04% |
| Synthetic 25-entity snapshot | 13,120 B | 632 B | 95.18% |
| Synthetic 100-entity snapshot | 52,171 B | 1,349 B | 97.41% |
| Subscription completion | 34 B | 35 B | -2.94% |

These are controlled, repetitive fixtures, **not production traffic statistics**.
Small messages can grow. CSV `*_frame_bytes` columns also count the WebSocket
header; HTTP handshake, TCP/IP, and TLS overhead are excluded.

## Private self-hosted pilot

Use the normal service build without the `local` or `local_auth` Cargo features.
Keep `ENVIRONMENT=prod` so DSS reads the `macro-access-token` cookie, validates
it with the existing JWT validator, and requires HTTPS webhook endpoints. Point
`MACRO_SECRETS_DIRECTORY` at the read-only secrets mount. Configure the same
`ISSUER`, `AUDIENCE`, and JWT signing key as the auth service; do not use local
cookies or credentials. The pilot settings do not change auth or webhook policy.

| Value | Effect |
| --- | --- |
| `KAFKA_TRANSPORT=plaintext` | Connect all DSS Kafka producers and consumers to `KAFKA_BROKERS` without TLS or IAM. Only use a private broker network that is isolated from untrusted clients. Hosted deployments still use MSK IAM by default. |
| `DSS_SEARCH_BACKEND=postgres` | Use [bounded PostgreSQL search](../../crates/search_service/SELF_HOST_SEARCH.md) and omit `OPENSEARCH_URL`, `OPENSEARCH_USERNAME` and `OPENSEARCH_PASSWORD`. Otherwise DSS uses OpenSearch and requires the three settings. An OpenSearch health failure in production never changes the backend. |
| `DSS_SEARCH_BACKEND=postgres_with_channel_find` | Use the same PostgreSQL backend and enable exact Find for one joined channel within its history budget. The separate [channel Find component](../../infra/k8s/self-host/storage-api/channel-find/README.md) forwards the browser route. |
| `DSS_DB_POOL_PROFILE=pilot` | Maintain two connections and allow at most ten in each of `DATABASE_URL` and `DATABASE_URL_READONLY`. The pools are separate even when both URLs target the same server. The separate lazy email follow-up lock pool allows two more connections, for a total cap of 22 per service instance across these pools. Account for all instances and rollout overlap when sizing PostgreSQL. |
| `DSS_SQS_CONSUMERS_ENABLED=false` | Skip webhook delivery and its Kafka-to-SQS ingestion, document-delete SQS processing, reminder dispatch (including the calendar queue drain), and the hosted access-request dispatcher. Refuse SQS-backed permanent deletion and folder duplication that needs it for rollback. Move, trash, restore and Kafka realtime stay enabled. `DSS_QUEUE_BACKEND=postgres` runs the webhook and reminder workers anyway. |
| `DSS_QUEUE_BACKEND=postgres` | Keep the reminder, calendar reminder, webhook and document delete queues in MacroDB's `workspace_queue` ([`pg_queue`](../../crates/pg_queue/AGENTS.md)) and schedule the minutely dispatch sweeps in DSS. Reminder, calendar reminder and webhook workers then run even with `DSS_SQS_CONSUMERS_ENABLED=false`; the document delete worker and hosted permanent deletion still follow that switch. Needs the [queue grants](../../infra/k8s/self-host/storage-api/queue/README.md). Unset or `sqs` keeps SQS. |
| `DSS_CALL_SUMMARIZER=disabled` | Do not send call transcripts for summaries, titles or speaker attribution. The base self-host profile sets this. `mistral` opts in and requires strict Mistral-only routing; `upstream` is the hosted default. Recording and transcription use separate [meeting components](../../infra/k8s/self-host/meetings/README.md#optional-processing). |
| `DSS_IN_APP_ACCESS_REQUEST_DELIVERY=true` | Run the upstream PostgreSQL access-request dispatcher with private in-app ingress instead of SQS. Requires `DSS_IN_APP_NOTIFICATIONS_ENABLED=true`. Leave unset until the runtime grants are installed and the backlog has been reviewed: the worker processes pending events for **all** entity types. Does not enable email, mobile push or other queue consumers. |
| `DSS_AWAIT_MARKDOWN_INITIALIZATION=true` | Wait for sync-service to persist the initial snapshot on DSS Markdown-backed creation, including notes and tasks. A failed seed is returned as an error. |
| `DSS_DEFAULT_DOCUMENT_LINK_SHARE_OFF=true` | Optional installation policy for new documents and copies; not set in the standard workspace. With it unset, DSS uses the upstream team and file-type defaults. For example, Markdown created by a teamless owner defaults to a Public Edit link. Neither mode rewrites existing permissions. |
| `DSS_PRIVATE_PDF_READS=true` | Deliver existing ready PDFs to Drive through a same-origin, session-authenticated binary read. The default is off. Requires `ENVIRONMENT=prod`, a binary without `local_auth`, and an explicit private `AWS_ENDPOINT_URL_S3` HTTPS origin. |
| `DSS_PASSWORDS_RUNTIME=selfhost` | Enable the human Passwords flag without PostHog. Requires production authentication, the existing OpenBao address, issuer and signing key, and `OPENBAO_CA_CERT_FILE` for exclusive private HTTPS trust. Agent access stays off. See the [optional component](../../infra/k8s/self-host/storage-api/passwords/README.md). |
| `DSS_WORKSPACE_GRAPHQL_SESSION_CHECK_URL` | Switch the Soup socket to the private workspace upstream path and require a live Better Auth session before and during the connection. Unset preserves the hosted socket. Use the [optional gateway component](../../infra/k8s/self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately) and its private verifier URL. |
| `DSS_FRESH_ACCESS_MEMBERSHIPS=true` | Resolve membership-based access from the primary database rather than keeping a source-ID cache across requests. The self-host component sets this; other installations keep their current default. |
| `DSS_WORKSPACE_CRM_MERGE=true` | Select the [private CRM merge profile](../../infra/k8s/self-host/storage-api/data-workflows/crm-merge/README.md). It uses the narrow flag view instead of PostHog, admits companies only and keeps current role checks. Leave unset until the merge transaction qualifies. |
| `DSS_WORKSPACE_EMAIL_POLICY=true` | Select the [private mail policy profile](../../infra/k8s/self-host/storage-api/data-workflows/crm-email-policy/README.md). It permits owners of initialized consent to inspect and withdraw, without enabling contribution, previews or history work. |
| `LEXICAL_SERVICE_AUTH_KEY` | Use a separate key for the Lexical client when the private editor component is installed. If unset, preserve the existing upstream Lexical credential. |
| `DSS_PRIVATE_DRIVE_UPLOADS=true` | Select the private Drive upload transport for PDF and raster images and retain authenticated reads of existing Office previews and originals. Requires private PDF reads, disabled SQS consumers, and a versioned canonical document bucket. |
| `DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN` | Internal HTTP(S) origin of the credential-free converter supervisor. Also enables the private upload transport and adds DOCX and PPTX. Without it, DSS refuses new Office files before reservation. |
| `DSS_PRIVATE_DRIVE_TEXT_ENABLED` | Opt-in text reads for ready PDF, DOCX and PPTX. Requires the private converter origin and an image with Drive processing enabled. No persisted text or new job worker. |
| `DSS_PRIVATE_DRIVE_SEARCH_ENABLED` | Off by default. Queue bounded search text for new verified PDF, DOCX and PPTX under PostgreSQL search. Requires the private converter, separate [search grants and exact-version reads](../../infra/k8s/self-host/storage-api/drive-files/processing/README.md#optional-attachment-search). Independent of on-demand text and file cleanup. |
| `DSS_PRIVATE_FILE_CLEANUP=drain` or `postgres` | Journal exact private Drive object versions and drain a PostgreSQL cleanup queue; `postgres` also admits eligible owner requests through HTTP GraphQL with a verified human session. Unset leaves both off. Use the [private file lifecycle instructions](../../infra/k8s/self-host/storage-api/file-lifecycle/README.md). |
| `DSS_PRIVATE_FOLDER_DUPLICATION=folders_only` | Copy wholly owned live folder-only trees through HTTP GraphQL in one transaction with a verified human session. A tree with files or other filed items is rejected. Unset leaves the normal SQS-dependent behavior. |
| `DSS_PRIVATE_FOLDER_DUPLICATION=binary` or `binary_drain` | `binary` also copies owned, live PDFs, supported images and unedited DOCX or PPTX with exact version receipts. `binary_drain` stops new binary copies but retains staging cleanup and folder-only copies. Use the [private file lifecycle instructions](../../infra/k8s/self-host/storage-api/file-lifecycle/README.md#duplicate-a-tree-with-private-binaries). |
| `DSS_PRIVATE_FOLDER_DUPLICATION=binary_and_markdown` | Also copies one checked plain, media-free Markdown note through the private room service's opaque ticket. Requires the binary copy profile and the [native copy opt-in](../../infra/k8s/self-host/storage-api/file-lifecycle/README.md#include-one-plain-markdown-note). |

Keep queue-dependent routes and integrations outside the pilot. The SQS switch
stops consumers, not producers; it does not simulate successful queue writes or
promise later delivery for events that leave Kafka retention. Provision the
queues and leave the switch unset (the default is `true`) before enabling their
features. Enable the rest of the integrations separately with their own config.

### Private PDF reads

Drive first reads `GET /dss/documents/{id}` and passes its
`documentVersionId` to `GET /dss/documents/{id}/location_v3`. With the PDF
option enabled, the existing `presignedUrl` field contains the relative path
`/dss/documents/{id}/private-pdf/{revision}`, not a bearer URL. Both location
and bytes require View access to a current, untrashed UUID PDF with persisted
`ready` / `object_storage` content. The bytes route also requires a human
session. `GET` streams bytes and supports a single byte range; `HEAD` reports
the full size without sending the file. The shared PDF viewer still fetches
the whole file before passing it to PDF.js. This option does not change
hosted signing or add a new SDK API.

In the read-only PDF profile, private `location_v3` also returns native sync
locations for Markdown, spreadsheets, and Canvas. A native room can report
that it is pending without an object URL. The route returns 404 for unsupported
files and legacy content without a native room. It does not sign object URLs.

Provision `DOCUMENT_STORAGE_BUCKET` with the existing canonical DSS objects
at `{owner}/{document_id}/{static_version_id}`. Use the original static
version, as hosted DSS does. Annotation-only metadata revisions do not create
new PDF objects. The URL still has to name the latest metadata revision.
Give the DSS read role `GetObject` for the canonical keys. Only a trusted
writer or importer may populate them. A static key must retain its bytes.
The reader checks the S3 content type and PDF header, then checks the ETag
again on the streamed read. The separate private media and folder-file
objects do not have this mapping. This option neither imports them nor
enables browser upload, finalization, conversion, or PDF text extraction.

Keep DSS off the public network. This change does not add routes to the
gateway. Before cutover, allow only `GET` for the scoped document metadata
and `location_v3` paths, and `GET`/`HEAD` for the `private-pdf` path above on
the workspace origin. Do not open a general DSS or object-storage proxy.
Require the workspace-auth live-session check on each request, including
HEAD and Range, before forwarding it to DSS. DSS verifies signed credentials and checks
current document grants, but does not query the workspace session store
itself. Strip caller-supplied internal and alternate credential headers
and disable proxy caching and compression for the byte response. Preserve
Range and If-Range. Verify two users with different grants, grant removal,
and logout against GET, HEAD, and Range before enabling browser traffic.

The [Drive files component](../../infra/k8s/self-host/storage-api/drive-files/README.md)
pairs signed-in reads with bounded uploads for PDF and raster images. Its full
variant adds sandboxed DOCX and PPTX conversion. Both variants serve published
Office previews and originals through authorized reads. The preview worker is
separate from the offline import Job.

## Prerequisites

Install and setup **Rust** ecosystem on your machine.

You will also need **sqlx-cli** installed with `cargo install sqlx-cli`.

The repository-root `just run_dbs` recipe starts the required PostgreSQL and Redis services.

## Commands

In case you are unfamiliar with **cargo** I have setup some make commands to
help ease the transition from using other cli tooling.

`make prepare_db` - Prepares sqlx for caching to be built in docker/deployment
`cargo install` - Installs dependencies
`cargo test` - Test service -- Need postgresdb running
`cargo build` - Build service in dev mode
`cargo build --release` - Build service in release mode
`cargo run --features local` - Runs the service in local mode
`cargo run` - Runs the service normally with AWS access required

## Local Development

From the repository root, start the database and Redis with `just run_dbs`.

One-time setup: run `just initialize_dbs` from the repository root to apply the
latest database migrations.

You'll want to populate the DB with a basic user for testing. At this time no
roles/permissions or organizations are required in DSS so I don't bother using
any setup scripts.

Create and fill in your `.env` file based on the `.env.sample`:
`cp .env.sample .env`

### Testing

When testing you will need to be running the `macrodb` and the redis cluster
docker images (see **local development**). You will need to export the database url
before running `cargo test`: `export DATABASE_URL=postgres://user:password@localhost:5432/macrodb`

## Creating Docker Image

Before you create the docker image using either the docker build command
or `pulumi up`, you will need to have the local db running and run
`make prepare_db` this will create the necessary `.sqlx` files to allow for us
to build the application without needing a direct DB connection.

## Contributing

After completing your feature work, you may need to re-generate the sqlx
cache so that our CI is able to successfully test and build the service.
To do this, run `make prepare_db` with your local postgres instance running in
docker.
