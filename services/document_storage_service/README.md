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
| `DSS_SEARCH_BACKEND=postgres` | Use PostgreSQL document title search and omit `OPENSEARCH_URL`, `OPENSEARCH_USERNAME` and `OPENSEARCH_PASSWORD`. Otherwise DSS uses OpenSearch and requires the three settings. An OpenSearch health failure in production never changes the backend. |
| `DSS_DB_POOL_PROFILE=pilot` | Maintain two connections and allow at most ten in each of `DATABASE_URL` and `DATABASE_URL_READONLY`. The pools are separate even when both URLs target the same server. The separate lazy email follow-up lock pool allows two more connections, for a total cap of 22 per service instance across these pools. Account for all instances and rollout overlap when sizing PostgreSQL. |
| `DSS_SQS_CONSUMERS_ENABLED=false` | Skip webhook delivery and its Kafka-to-SQS ingestion, document-delete SQS processing, reminder dispatch (including the calendar queue drain), and access-request delivery out of Postgres. Do not drain pending work. Refuse permanent deletion of documents and folders, and folder duplication that needs purge for rollback. Move, trash, restore and Kafka realtime stay enabled. |
| `DSS_AWAIT_MARKDOWN_INITIALIZATION=true` | Wait for sync-service to persist the initial snapshot on DSS Markdown-backed creation, including notes and tasks. A failed seed is returned as an error. |
| `DSS_DEFAULT_DOCUMENT_LINK_SHARE_OFF=true` | Default new documents and copies created through the DSS document service to link sharing off. This includes notes and tasks. Explicit authorized grants still work. |
| `DSS_PRIVATE_PDF_READS=true` | Deliver existing ready PDFs to Drive through a same-origin, session-authenticated binary read. The default is off. Requires `ENVIRONMENT=prod`, a binary without `local_auth`, and an explicit private `AWS_ENDPOINT_URL_S3` HTTPS origin. |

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

Private `location_v3` still returns native sync locations for Markdown,
spreadsheets, and Canvas. A native room can report that it is pending without
an object URL. The route returns 404 for unsupported files and legacy content
without a native room. It does not sign object URLs, including converted DOCX.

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

Keep untrusted Office files download-only or disable their import. The
[offline Office job](../../infra/k8s/self-host/conversion/README.md) is for
trusted operator imports. Before automating conversion of untrusted uploads,
choose a quarantine and scanning policy and a separate sandbox with no
credentials or network access and bounded time, memory and storage. Treat
its output as untrusted. The private PDF reader does not recognize converted
DOCX as a PDF document.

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
