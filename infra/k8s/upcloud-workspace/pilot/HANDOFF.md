# Pilot handoff: replace the private document service with the upstream one

This is a work plan for an agent with shell access to the pilot's runner. It
records decisions already made by the installation's owner, the live state,
and every remaining step. Read it fully before changing anything.

Read first: [`README.md`](README.md) (pilot runbook),
[`../../self-host/README.md`](../../self-host/README.md),
[`../../self-host/capabilities.md`](../../self-host/capabilities.md), and the
repository's `CLAUDE.md` and `CODING.md`.

## 1. Decisions that are settled

Do not reopen these; the owner has answered each one.

1. **Replace `services/workspace-documents` with the upstream
   `services/document_storage_service`** (called "storage" below) behind
   `/dss`. Simplify where upstream's infrastructure can be avoided.
2. **Dependencies:** managed PostgreSQL and S3-compatible object storage that
   already exist; a Redis-protocol server (Dragonfly preferred, Valkey as
   fallback); **single-node Apache Kafka in KRaft mode**. Do not use Redpanda.
   No OpenSearch, SQS, SNS, DynamoDB, KMS, FusionAuth or Stripe.
3. **Queues and the one DynamoDB table move to PostgreSQL**, behind the
   existing ports, after basic features work.
4. **Search uses PostgreSQL**, not OpenSearch.
5. **Authentication stays on `services/workspace-auth` (Better Auth).** Team
   administration, invitations and profile settings are added there, not by
   deploying `authentication_service`.
6. **The custom self-hosted Home and Drive pages are removed.** The app uses
   the upstream Home, Drive, Tasks, Projects, Channels and other views.
7. **Do not hide destinations** whose service is missing. Make them work.
8. **Existing pilot notes and tasks need no migration.** They can be lost.
9. **Deploy straight to the pilot and fix what breaks there.** Local testing
   is optional. The owner tests the UI; do not spend time on browser suites.
10. **Deferred, do not start:** everything in [`TODO.md`](TODO.md).

## 2. Live state when this was written

Verify each item before relying on it; it may have changed.

- **Branch:** `fully-self-hosted-macro` on the fork (`origin`). Upstream's
  main is merged in. Commit small logical changes and push; no force-push.
- **Namespace `macro-pilot`:** `workspace-gateway` (2), `workspace-auth` (2),
  `workspace-documents` (2, with a `lexical` sidecar), `workspace-livekit` (1).
  `workspace-dragonfly` and `workspace-kafka` each run one private replica.
  Both workers pulled the managed amd64 images by digest. An authorized
  client received Redis PONG and Kafka ApiVersions; an unrelated pod could
  not connect to either Service IP. All three initial Kafka topics had an
  in-sync leader. No gateway routes changed in this deployment.
  The namespace denies all ingress and egress by default
  ([`cluster/isolation.yaml`](cluster/isolation.yaml)); every new pod needs
  explicit policies, including DNS.
- **Release record:** the ConfigMap `pilot-release-overlay` holds the
  installation overlay (`kustomization.yaml`, `default.conf`,
  `edge-ingress.json`, `meeting-network.json`, `auth-smtp.json`). To render:
  copy `infra/k8s/` into an empty directory, write each ConfigMap entry at
  the top of that copy, run `kubectl kustomize`. **Normalise line endings to
  LF** in the copy first if the checkout uses CRLF, or generated ConfigMap
  names change. Always `kubectl diff` before `kubectl apply`, and write the
  changed overlay files back to the ConfigMap afterwards.
- **Images:** pinned by digest from the managed container registry, pulled
  with the `pilot-managed-registry-pull` Secret. `pilot-candidate-images`
  records verified references. Publishing needs a temporary `read,create`
  registry user and the publisher's address on the registry allow list; both
  are created through the provider's registry API and removed afterwards.
  The registry API answers `409` while a previous change settles; retry.
- **Meetings:** enabled through [`direct-media/`](direct-media/). The meeting
  server binds UDP 3478 and TCP 443 and advertises the relay address. A real
  call has not been tested. Storage needs the same LiveKit settings
  (section 4).
- **Kubernetes API allow list:** set `operator_ipv4` and
  `additional_api_operator_ipv4s` to account for all permanent operators.
  A runner can use a temporary `/32` during a release. Remove only that
  entry afterwards. Do not apply a plan that removes another operator.
- **Database roles:** `pilot_session` (auth database), `pilot_profile`
  (read-only user tables in MacroDB), `pilot_documents` (narrow grants for
  `workspace-documents`, plus `TEMPORARY`), and `pilot_storage_probe` (Drive
  folder reader only; credential in `workspace-storage-probe-db`). The
  preflight confirmed it cannot connect to `workspace_auth`, write project
  rows, create temporary tables or read the profile table. The database is private; reach it
  only from a pod in the namespace with a matching egress policy.
- **MacroDB migrations:** at `b99c0b9`, the pilot ledger matched all 933
  forward SQLx migrations, including their SHA-384 checksums. None were
  reapplied. At each release, compare the new image's source to the ledger
  again. Review pending migrations and use `sqlx migrate run --source
  crates/macro_db_client/migrations` (sqlx-cli 0.8.6) as the database owner
  if needed. Stop on a failed, unknown or modified migration. Do not replay
  SQL files by hand or change the recorded checksums.

## 3. Cutover checkpoints

Use `pilot-release-overlay` for what is actually live. A commit, candidate
digest or successful container start is not an employee release.

| Area | Implemented | Live gate |
| --- | --- | --- |
| Better Auth | The [account service](../../../../services/workspace-auth/README.md) supports name/language settings, team settings, first-team bootstrap and direct invitations to existing unbilled teams. | Both pilot replicas run the invitation and session-verifier release with the separate settings role. The private verifier is not public. Designating the enrolled account allowed to create the first team is a separate operator action. It does not create a team or send invitations. Check the private receipt before changing it; never overwrite another designation as part of a release. |
| Storage dependencies | Both brokers are private; images, topics and policy checks are recorded above. | `emptyDir` is not durable. Recreate the three startup topics after replacing the Kafka pod. |
| Upstream DSS | [The native image](../../self-host/web/storage.Dockerfile) generates the assets from pinned workspace inputs. [The candidate component](../../self-host/storage-api/README.md) keeps employee ingress off by default. | Require an actual image digest from the combined source, worker pull, successful startup and a positive **and denied** folder query with a live employee session. Never enable the local auth feature. |
| MacroDB | SQLx 0.8.6 applied `20261127233103`, `20261127233351` and `20261128000816` after verifying the previous 933 entries. All 936 checksums matched. The private team bootstrap receipt contains no designated operator by default. | Recheck for new migrations before scaling a newer image. Source-only releases may already have later migrations. |
| Browser | Upstream Home, Drive and folder composer replace the previous private-page components in source. The existing web image is still a valid rollback target. | Package a self-host web bundle with all ten matching generated WASM packages. Do not substitute a hosted bundle. Switch only with a compatible authenticated gateway and working writes. |
| Sync, live pushes and search | Native private Markdown HTTP sync, a Redis connection registry and bounded PostgreSQL **document title** search have separate implementations. | No public `/sync/ws`, `/document/*`, `/surface/*`, generic channel gateway or unrestricted DSS proxy. Verify live grants, revocation and individual logout before moving any browser traffic. Use the direct cookie-bound editor socket until session binding is supported by multiplexed sync. Home's default filtered search is not covered by title search. |
| Upload and delete | The PostgreSQL adapter stores bulk request state. A build with no extraction worker refuses new ZIP processing. The no-queue DSS configuration refuses destructive operations that need permanent cleanup. | No permanent delete or folder duplication, ZIP extraction, attachment processing, or `/projects/pending` on the reader route. Ordinary file upload is a separate contract to qualify. |

## 4. Facts about the upstream service that shape the work

Verified by reading the code; file references are starting points.

- **Keep `ENVIRONMENT=prod` for employees.** Local mode is not a private
  production profile: it selects a different login cookie, permits HTTP
  webhook destinations and changes feature checks. With the original
  storage binary the production Kafka client requires IAM SASL, and
  OpenSearch is mandatory. Do not cut over until the private broker and
  search configurations work without changing authentication. Use
  `MACRO_SECRETS_DIRECTORY` for secret references; override service URLs
  rather than depending on hosted defaults (`crates/macro_service_urls`).
- **Tokens line up.** Upstream validates HS256 from the `macro-access-token`
  cookie with `JWT_SECRET_KEY`, `AUDIENCE` and `ISSUER`
  (`crates/macro_auth/src/middleware/decode_jwt.rs`). `workspace-auth`
  issues that token (`services/workspace-auth/auth.mjs`). Set
  `JWT_SECRET_KEY` to the existing `WORKSPACE_JWT_SECRET`, `AUDIENCE` to
  `WORKSPACE_JWT_AUDIENCE`, `ISSUER` to the workspace origin.
  `MACRO_API_TOKEN_ISSUER` and `MACRO_API_TOKEN_PUBLIC_KEY` are also read at
  startup and need syntactically valid values (an RSA public key in PEM).
  This match was read, not exercised: test one authenticated request first.
- **Redis:** required at startup (`server.rs`, the log-stream consumer).
  Uses streams with consumer groups, Lua (`EVAL`, including `TIME`) and plain
  counters; no RedisJSON or RediSearch. Dragonfly is untested against it.
- **Kafka:** required at startup. Three ungrouped consumers fetch topic
  metadata synchronously, so the broker must be reachable and the topics
  must exist (enable topic auto-creation or create them; names are in
  `crates/macro_event_broker` and `tooling/xtask/crates/xtask_local/src/local/resources.rs`).
  Kafka carries all live Soup updates, activity and notification
  subscriptions, and search-index events. CRUD commits without it.
- **OpenSearch:** used only by the two `/search` routes
  (`services/document_storage_service/src/api.rs`, `api/context.rs`
  `SearchHandlerState`). Indexing is a separate service and is not deployed.
- **AWS clients** are constructed at startup without network calls. Set
  dummy static credentials, a region, `AWS_EC2_METADATA_DISABLED=true`, and
  `AWS_ENDPOINT_URL_S3` to the object storage endpoint. With that variable
  set, downloads use S3 presigned URLs and the CloudFront signer values are
  unused but still required. Point the generic `AWS_ENDPOINT_URL` at a closed
  local port so SQS, SNS and DynamoDB calls fail fast instead of leaving the
  namespace.
- **SQS** is used for notifications, reminders, calendar reminders, webhooks,
  document purge and search events. In-process workers poll at startup:
  reminder dispatch, calendar reminder dispatch, a webhook worker, and the
  delete-document worker (Cargo feature `delete_document_worker`). Their
  behaviour with no reachable queue has not been read; expect error logs.
- **DynamoDB:** only `BULK_UPLOAD_REQUESTS_TABLE`, for folder zip uploads,
  behind `BulkUploadRequestPort` (`crates/projects/src/domain/ports.rs`).
- **Document content** lives in `services/sync-service`, a Cloudflare
  Worker. Storage calls its HTTP API with `SYNC_SERVICE_AUTH_KEY`:
  `/document/{id}/initialize|exists|raw|metadata|copy|delete|wakeup` and
  `/surface/*` (`crates/sync_service_client`). It proxies browser sockets at
  `/sync/ws` to `{base}/document/{id}/connect?token=`
  (`crates/sync_router`); the base must be a bare origin. The override is
  `OVERRIDE_SYNC_SERVICE_URL`. Markdown seeding calls `lexical-service`
  (`crates/documents/src/outbound/markdown_init.rs`).
  `workspace-documents` already serves the same socket protocol at
  `/sync/document/{id}/connect`, stored in PostgreSQL (`workspace_sync`
  schema; `services/workspace-documents/src/socket.rs`, `store.rs`), but has
  none of the internal HTTP endpoints.
- **Live pushes for channels, time tracking, saved views and calls** go over
  HTTP to `connection_gateway`, which needs Redis pub/sub and a DynamoDB
  connection table (`services/connection_gateway/src/config.rs`).
- **Required settings:** `services/document_storage_service/src/config.rs`.
  Third-party keys (PostHog, OpenAI, Cohere, GitHub app, cal.com, Meta, AI
  allowances) are mandatory but accept placeholders;
  `CAL_EVENT_TYPE_CONTENT_NAMES_KEY` must be valid JSON such as `{}`.
  `tooling/xtask/crates/xtask_local/src/local/local_env.rs` shows a complete
  set of stub values that the local stack boots with.

## 5. Steps, in order

Each step ends with something observable. Commit after each.

### Step 1. Build and publish images

1. Build `storage.Dockerfile` from the repository root. Fix it until it
   produces an image.
2. Build a small migration image or run sqlx-cli from a pod: it needs
   `sqlx-cli` 0.8.6 and `crates/macro_db_client/migrations`.
3. Mirror by digest into the managed registry: Dragonfly, `apache/kafka`
   (the version in `docker/docker-compose-databases.yml`), and the two
   images above. Record references in `pilot-candidate-images`.

Done when a worker pod pulls each reference with `imagePullPolicy: Always`.

### Step 2. Database

1. Check the migration ledger against the release first (section 2).
2. Start the private candidate with a separate read-only login, a bounded
   connection limit and only the columns needed for the selected read routes.
   Use [`storage-probe-grants.sql`](storage-probe-grants.sql) for the first
   authenticated Drive folder query. These grants are not a full DSS role.
   Storage starts background workers before it accepts traffic. Do not give
   a shadow deployment write access to live records, credentials, the
   Better Auth database or the meeting server. When enabling a writer, grant
   the tables and sequences for that workflow and exercise its denied case.
   Do not grant DML on all tables or access to all future tables. No runtime
   role should own objects or create in `public`.
3. Keep `sslmode=verify-full` with the mounted CA, as the other roles do.

Done when the read-only role connects from a pod over verified TLS, can
read the selected data and cannot write. Once document writes are enabled,
[`check-document-writer.sql`](../../self-host/web/check-document-writer.sql)
passes for it.

### Step 3. Dragonfly and Kafka manifests

Use the [storage dependencies layer](../../self-host/storage-deps/README.md).
It does not create a namespace, a worker or a persistent volume.

- **Dragonfly:** one replica, memory limit, no persistence, a Service, and a
  NetworkPolicy admitting only storage (and later `connection_gateway`).
- **Kafka:** one KRaft node, heap capped near 384 MiB, topic auto-creation
  on, replication factors 1, a Service, a NetworkPolicy admitting only
  storage. Start with `emptyDir`; a restart then loses undelivered events
  and offsets, which is acceptable for the pilot. Note this in the README.
- Both run non-root with a read-only root filesystem where the image allows
  it, and set resource requests. The cluster has two workers with 2 vCPU and
  about 3.7 GiB allocatable each; check free memory before applying and
  report if a larger plan is needed. Adding nodes costs money: ask first.

Done when both are Ready and a test pod labelled like storage can reach
them while an unlabelled pod cannot.

### Step 4. Storage deployment

1. Keep the candidate private, with **no gateway ingress**. Allow egress
   only to Dragonfly, Kafka, DNS and the managed database for this reader.
   Do not open object storage, sync, Lexical or LiveKit for the reader check.
2. Create the Secret `workspace-storage-config` on the cluster, never in Git:
   use the **probe login for both DSNs**, the existing employee JWT verifier,
   and independent candidate-only internal keys. Point unused providers
   at closed endpoints. Do not supply working object or meeting credentials
   to a shadow deployment. Add scoped object credentials and egress only
   when explicitly qualifying upload and download.
3. Start one replica. Read the logs and resolve each startup failure. For
   each, prefer configuration; change code only when a dependency is
   contacted at startup and the decision in section 1 removes it.

Done when the actual `DriveFolders` operation (`user.folders`) returns the
expected accessible folder and excludes an unshared folder with no GraphQL
errors, using the cookie issued by Better Auth. Repeat without a session
and confirm no folder data is returned. A 200 response, schema introspection
or `/health` alone does not exercise the database or authorization.

### Step 5. Route the gateway and ship the upstream screens

1. Save the previous release overlay and image digests outside the cluster.
   In [`../../self-host/web/default.conf`](../../self-host/web/default.conf)
   and the overlay's copy, move only reviewed public routes whose read,
   write and denial cases passed. Never proxy all `/dss/` routes to the
   candidate: private/versioned routes and service-only headers are not
   public APIs. Keep the current writers, sync, auth and calls on their
   working paths until replacements pass. Preserve WebSocket upgrades for
   the Soup subscription path.
2. Web app (`apps/web`, Vite `MODE=selfhost`): remove the self-hosted
   overrides so the upstream views render:
   - `features/home/home-view.tsx` (the `WorkspaceNotes` branch),
   - `features/drive-view/drive-view.tsx` and `folder-compose-view.tsx`,
   - then delete `features/home/components/Workspace*.tsx`, their queries
     and tests, once nothing imports them.
   Keep the self-hosted login, logout, analytics-off, same-origin service
   URLs (`lib/core/constant/servers.ts`) and the meeting router unless
   storage's call routes replace it; decide after reading
   `features/meetings`.
3. Check the two changes the fork made to shared code: the multi-day label in
   `features/calendar/components/agenda/AgendaEventRow.tsx`, and the
   preconnect tag moved into `vite.base.ts`. Restore upstream behaviour if
   the hosted build differs.
4. Build with `MODE=selfhost bun run --cwd apps/web build` on Linux, package
   with [`../../self-host/web/Dockerfile`](../../self-host/web/Dockerfile),
   publish and roll out.
5. Update `docs/agent-guide/` (home, files, navigation), `apps/web/AGENTS.md`
   and `capabilities.md`: remove every description of the private Home.

Done when the owner can open Home, Drive, Tasks and Projects and lists load
without 404s. List the requests that still fail (browser network panel or
gateway access log) and classify each by owning service; that list drives
steps 6 to 9.

If a cutover fails, restore the previous gateway config and web digest
from that release, wait for the gateway rollout, and check login and a
signed-in document read before recording the rollback. Scale only the
candidate to zero. Retiring a candidate also requires disabling its
database login, closing its sessions and removing its dedicated grants,
credentials and Secrets. Reverting a manifest does not revoke a database grant.

### Step 6. Document content (largest item)

Creating or opening a Markdown document or a task body needs the sync API.
Extend `services/workspace-documents` into the sync target rather than
deploying the Cloudflare Worker:

1. Add the internal HTTP endpoints storage calls, authenticated with
   `SYNC_SERVICE_AUTH_KEY`: `initialize`, `exists`, `raw`, `metadata`,
   `copy`, `delete`, `wakeup`. Read `services/sync-service/src` for exact
   request and response shapes and `crates/sync_service_client` for what
   storage sends. Reuse the existing room store.
2. Serve the socket at `/document/{id}/connect` in addition to the current
   path, validating the token storage forwards.
3. Set `OVERRIDE_SYNC_SERVICE_URL` on storage to the in-cluster origin of
   that service, and point storage at the existing `lexical` service.
4. Then remove from `workspace-documents` every route storage now owns
   (documents, folders, tasks, search, sharing, notifications, files,
   meetings), and rename the service if what remains is only sync.
5. `/surface/*` (canvas and other collaborative surfaces) follows the same
   pattern; do it after Markdown works.

Done when a new note can be created, edited in two browsers, reloaded, and a
task with a body opens.

### Step 7. Live updates and channels

1. Confirm Soup subscriptions deliver changes through Kafka: edit an item in
   one browser, see the list change in another.
2. Deploy `services/connection_gateway` for channel pushes, presence and
   typing. Replace its DynamoDB connection registry with a PostgreSQL or
   Redis implementation behind its existing port; read
   `services/connection_gateway/AGENTS.md` first.
3. Route `/connection-gateway` in the gateway with WebSocket upgrades.

Done when two users exchange channel messages live and see typing.

### Step 8. PostgreSQL replacements

In this order, each behind the existing trait:

1. **Search:** set `DSS_SEARCH_BACKEND=postgres` for the DSS document-title
   slice. It uses live direct, team, channel and inherited grants and the
   existing `/search` and `/search/simple` responses. No `OPENSEARCH_*`
   settings are needed in that mode. See the [PostgreSQL search
   contract](../../../../crates/search_service/AGENTS.md#postgresql-mode) for supported
   requests and pagination. This does not port document body indexing or
   other entity types. The private body projection in `workspace-documents`
   depends on its sync writer. Design and measure an indexed content adapter
   before enabling a broader search scope. Before rollout, verify a title
   search with two authenticated accounts, then revoke a grant and repeat.
2. **Queues:** `sqs_client::SQS` and `sqs_worker::SQSWorker` are concrete.
   Extract a trait, then add a PostgreSQL queue (a table read with
   `FOR UPDATE SKIP LOCKED`, visibility timeout, attempt count). Ports that
   already exist: `NotificationQueue`, `NotificationIngressQueue`,
   `ReminderDispatchQueue`, `CalendarReminderDispatchQueue`,
   `ContactsIngressQueue`, `WebhookEventQueue`, `DocumentPurgeQueue`,
   `ProjectSearchIndexer`. Run the `review` skill's database reviews on
   every new query and migration.
3. **Bulk upload table:** a PostgreSQL `BulkUploadRequestPort`.
4. **Notifications:** decide whether `notification_service` is deployed on
   the PostgreSQL queue or its delivery is folded into storage; read the
   service first.

### Step 9. Team, invitations and profile in Better Auth

Add to `services/workspace-auth` the routes the web app calls under
`/auth/team`, `/auth/user/*` and `/auth/permissions`. The upstream handlers
are in `services/authentication_service/src/api/`; reuse the `teams` crate's
SQL shapes and MacroDB tables rather than inventing storage. Known 404s
today: `/auth/team`, `/auth/user/name`, `/auth/user/language`,
`/auth/user/profile_pictures`, `/auth/user/get_names_with_email`,
`/auth/system-status`, `/auth/link/github/status`. Invitations send mail
through the existing SMTP relay. `pilot_profile` is read-only; add a
separate role with the specific writes these routes need. Keep sign-in
invite-only.

### Step 10. Remaining product areas

After steps 4 to 9, work through what still fails, in this order:
Databases and Forms, CRM (email ingestion stays off), Passwords (needs an
OpenBao instance and the two `PASSWORDS_JWT_*` settings; ask before adding
it), spreadsheets and canvas (`/surface/*`), then Office and PDF preview and
conversion (`convert_service`, `document_text_extractor`, the upload
finalizer; the largest of these).

### Step 11. Clean up

- Remove `turn-certificate/` if no site needs it, or keep it documented as
  the path for networks that only pass TLS on 443.
- Update the README's install order, `capabilities.md`, and delete this file
  once its steps are done or moved to tickets.
- Reconcile OpenTofu state: `tofu plan` must report no unexpected changes.

## 6. Rules for this work

- Never print or commit secrets. Create them on the cluster from the
  runner's secret settings or generate them in place.
- Every deploy: render, `kubectl diff`, apply, wait for rollout, read logs,
  update `pilot-release-overlay`.
- Spending: adding nodes, load balancers or managed services changes the
  monthly cost. Report the amount and wait for approval.
- Report failures as they are. A reachable page is not a working feature;
  say which requests succeed.
- Privacy: commits, comments and docs describe only the code. No people,
  company or domain names.
