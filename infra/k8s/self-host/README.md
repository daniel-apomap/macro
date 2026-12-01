# Self-hosted workspace

The goal is one company-operated workspace: PostgreSQL owns durable application
state and queued jobs, RustFS owns file bytes, and Dragonfly holds disposable
editor seeds. Better Auth authenticates employees using the company mail relay.
The base deploys the **data services**; the [`auth/`](auth/) profile adds
browser authentication. [`web/`](web/) adds the Macro web bundle and native
PostgreSQL-backed Markdown collaboration. [`meetings/`](meetings/README.md) adds
audio/video calls, with guests on meeting links, through upstream storage and
a private LiveKit server with TURN/TLS.
None requires an AWS account, FusionAuth, LocalStack
or Doppler. The rest of Macro is not yet a disconnected application installer.
The optional [Passwords profile](storage-api/passwords/README.md) uses the
upstream storage service and checked browser routes. It requires a private
OpenBao, either existing or run on the separate single-node profile.
See the [capability inventory](capabilities.md) for what works in this profile,
which upstream services still need ports, and which integrations inherently
require a provider connection. For UpCloud Managed Kubernetes see the
[UKS storage and networking overlay](../upcloud-workspace/README.md).

For ongoing updates from `macro-inc/macro`, use the [fork upgrade
runbook](upgrade/README.md). It includes a non-mutating merge preflight and
a populated-database upgrade rehearsal. Neither deploys to your cluster.

## Install the data services

Use a dedicated namespace, a CSI provisioner with a default `StorageClass`,
and a NetworkPolicy-capable CNI. The baseline runs one instance of each service.
It is suitable for qualification, not an HA topology. Never scale the single-disk
RustFS or PostgreSQL StatefulSet to create independent replicas. For production,
point the application at your replicated installations, monitor them, and test
PostgreSQL PITR and object/version restores in a separate failure domain.

Provision these Secrets in the namespace with the company's secret manager.
The manifests intentionally contain no usable credentials or certificates.

| Name | Required keys |
| --- | --- |
| `macro-postgres-auth` | `password` for initial database administration |
| `macro-postgres-tls` | `tls.crt`, `tls.key` |
| `macro-rustfs-auth` | `access-key`, `secret-key` for initial store administration |
| `macro-rustfs-tls` | `tls.crt`, `tls.key` |
| `dragonfly-auth` | `password` |
| `dragonfly-tls` | `tls.crt`, `tls.key` |

Issue certificates for the names clients actually use, including the external
object hostname. Mount the company CA in each client trust store. Do not
disable certificate verification. Use a Kustomize overlay to set PVC sizes,
resource budgets and internal registry mirrors before first application.

```sh
kubectl -n workspace apply -k infra/k8s/self-host
kubectl -n workspace rollout status statefulset/macro-postgres
kubectl -n workspace rollout status statefulset/macro-rustfs
kubectl -n workspace rollout status deployment/dragonfly
```

The PostgreSQL and RustFS Services are cluster-internal. Ingress policies
admit only their application pods and same-namespace operator pods labelled
`workspace-db-operator: "true"` or `workspace-object-operator: "true"`.
Give operator Jobs explicit egress to the matching destination and cluster
DNS. Limit who can create or label pods in the namespace. Restrict object
access by bucket policy. The Dragonfly policy allows same-namespace pods labelled
`macro-cache-client: "true"` and denies outbound connections. Use dedicated
credentials for the application, not either storage administrator.

The base **denies egress for the entire namespace**. Apply it in a dedicated
namespace only. The auth profile permits PostgreSQL, an in-namespace SMTP
relay labelled `app: workspace-smtp`, and cluster DNS. Adjust these explicit
destinations for the company's topology. Do not grant internet egress to make
an unported feature start. Mirror the pinned images and dependencies before a
disconnected installation.

### PostgreSQL

Run `sqlx migrate run --source crates/macro_db_client/migrations` with
`DATABASE_URL` supplied as a secret for the `macrodb` database, using a
migration role permitted to install the required extensions. Run it before
starting a new release. The image includes pgvector and the server preloads
`pg_stat_statements`. Give runtime roles only their required schema/table
privileges; use `sslmode=verify-full` and trust the issuing CA. Kubernetes
Secrets for first-boot passwords do not rotate credentials in an existing DB.

### RustFS

Set `AWS_ENDPOINT_URL_S3` to an HTTPS origin reachable by the API, recording
workers and browsers. **Use the same URL on both sides** (split DNS if needed).
SigV4 covers the hostname, port and path. Preserve the `Host` header and
encoded paths through your ingress. Supply scoped **RustFS** access credentials
as `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Those are SDK variable names,
not Amazon accounts or IAM credentials. The shared client uses only environment
credentials for a private endpoint. It signs in `us-east-1` and uses path-style
addressing. Set `AWS_EC2_METADATA_DISABLED=true` on the pods. Do not set
`LOCAL_AWS_URL` in this deployment. Setting just the S3 endpoint neither
redirects SQS/KMS nor makes either optional in the upstream services that still
call them. Those services need ports before they can join this installation.

Create private buckets for the features enabled. The existing catalog
(`tooling/xtask/crates/xtask_local/src/local/resources.rs`) lists the purposes
and service variable for each. For browser uploads, allow only the workspace
origin in CORS; include required signed headers such as `Content-Type` and
`x-amz-checksum-sha256`, and expose `ETag` for multipart. Enable versioning and
an incomplete-multipart expiry policy as appropriate. Do not make buckets public.

For document open, legacy location, and DOCX exports the delivery adapter uses
S3 signatures at the private endpoint instead of CloudFront. [Call recordings](meetings/recording/README.md)
use the private endpoint for uploads and DSS for session-checked playback. This does **not**
replace the mail-attachment CDN. The [static file component](static-files/README.md)
replaces the static-file metadata and event backend.
Bucket policies, browser ingress and events are not installed by this base.

### Dragonfly

Set `SNAPSHOT_CACHE_URL` on **all** document storage replicas to a secret
`rediss://` URI for `dragonfly:6379`. Trust its certificate. Use one dedicated
instance per deployment; seed keys are scoped to document IDs within it.
`REDIS_URI` is **not** the same setting. Do not put login throttles, pending
deletions or durable event streams on this evictable cache.

The existing internal publication route writes the shallow Loro seed and
`GET /documents/{id}/cached_snapshot_url` requires the existing View grant to
read it. Seeds expire after five minutes; a seed over 4 MiB retires the cached
copy. A timeout, eviction or restart is a cache miss; the browser obtains the
authoritative document over sync instead. This change does not acknowledge
edits or store history in Dragonfly. With the option unset, DSS uses its
existing S3 seed path. For rollback, unset the option on the whole deployment
and let the publisher refresh the S3 seeds. Roll/reload services on credential
rotation. Review the pinned version's
[source-available license](https://github.com/dragonflydb/dragonfly/blob/v2.1/LICENSE.md).

### Service secrets

Set `MACRO_SECRETS_DIRECTORY` to an absolute read-only Kubernetes Secret
volume to resolve `SecretsManagerClient` references from that volume rather
than AWS Secrets Manager. Configure each referenced secret **name** as a flat
key, not a path or ARN. The resolver preserves the file contents (including
newlines), rejects paths, and never retries a missing file against AWS.
Leave `ENVIRONMENT=prod` for production semantics; do not enable local auth
build features. This is a replacement for this shared client, not for KMS.

### Browser routing

To use the supplied gateway, build the web bundle and images, then select the
resulting **private registry digests** in a Kustomize overlay of `web/`:

```sh
(cd apps/web && just build-wasm && MODE=selfhost bun run build)
docker build -t workspace-web:local -f infra/k8s/self-host/web/Dockerfile apps/web/dist
docker build -t workspace-auth:local services/workspace-auth
sh infra/k8s/self-host/web/package-documents.sh
kubectl kustomize infra/k8s/self-host/web
```

Check the packaged web image with Nginx running as UID 101 before routing
traffic. The readiness path `/app/index.html` and the JavaScript entry named
in that HTML must return the built bytes. A matching OCI digest alone does
not show that the server can read files copied from a private build directory.

Install the data base and run the migrations below before applying that web
overlay. Terminate HTTPS for the configured origin on the company's ingress;
forward to `workspace-gateway:8080`. The gateway serves `/app/`, `/auth/`,
`/dss/` and `/sync/document/`. Only supported document operations are mounted.
It returns 404 for unported APIs; it does not substitute a demo application.
With the [route-all component](storage-api/route-all/README.md), upstream DSS
answers every `/dss` route that no specific location claims.
Its browser `connect-src` permits only the serving origin. When adding RustFS
uploads, explicitly permit the private object origin
and wire their ingress and network policies. If another proxy fronts Nginx,
configure trusted real-IP CIDRs for that proxy or rate limiting will see one
address for all of its clients. Never trust forwarded IPs from all networks.

When extending the gateway beyond login, route the `gatewayServers` prefixes in
`apps/web/src/lib/core/constant/servers.ts` to the corresponding services.
Route `/sync` and `/connection-gateway` with WebSocket upgrades, `/ai-editing`
to the editing worker, and the auth endpoints below to `workspace-auth:8080`.
`/pdf` requires a document-processing backend. Do not route an
unsupported endpoint to Macro's cloud. The `selfhost` build does not initialize
hosted browser analytics; send OTLP only to a deliberately configured collector.
This mode concerns the browser, not the distributed native apps or backend origins.

### Collaborative documents

The setup below describes the `workspace-documents` backend. The current
self-host browser renders the upstream screens. Use the
[native editor cutover](storage-api/sync/README.md) to create documents in
upstream DSS while keeping collaboration in `workspace-documents`. Changing
the web image alone does not enable those routes. Keep the web and gateway
versions paired during the [pilot cutover](../upcloud-workspace/pilot/HANDOFF.md).

Run the normal MacroDB migrations, including `workspace_document_rooms`,
`workspace_document_media` and `workspace_document_search`.
Do not point this server at a hosted workspace and assume an old document
has been imported: only a document with a private room can open. The new API
creates the document metadata, owner grant, initial version and Loro snapshot
in one transaction. New notes start with link sharing off. Direct grants use
Macro's existing reviewer policy and transactional outbox.

In the workspace namespace provide `workspace-documents-config`:

| Key | Value |
| --- | --- |
| `DATABASE_URL` | Verified TLS connection to **MacroDB**, not the Better Auth database. Use a non-owner runtime role with document creation, sharing/outbox and `workspace_sync` table/sequence permissions. It needs no schema DDL. |
| `BETTER_AUTH_URL`, `WORKSPACE_JWT_AUDIENCE`, `WORKSPACE_JWT_SECRET` | Same origin, audience and signing key used by `workspace-auth`. |
| `DOCUMENT_PERMISSION_JWT` | Separate random secret, at least 32 bytes. Shared by the document replicas. |
| `LEXICAL_SERVICE_AUTH_KEY` | Separate random key for the in-pod Markdown converter and comment validator. |
| `SNAPSHOT_CACHE_URL` | Optional authenticated `rediss://` connection to Dragonfly. Flush the dedicated cache after a point-in-time database restore. |
| `WORKSPACE_MEDIA_BUCKET` | Private **versioned** RustFS bucket for images and videos attached to notes. Without it media uploads return 503, not a cloud URL. |
| `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Internal HTTPS RustFS endpoint and scoped RustFS credentials. The browser never receives them. Allow GetObject, GetObjectVersion and PutObject on `private-documents/*`; deny anonymous access and prevent other writers from replacing those keys. |

As the database owner run `psql -v documents_role=YOUR_RUNTIME_ROLE -f infra/k8s/self-host/web/documents-grants.sql` against the migrated MacroDB.
The role must already exist; do not give it the migration owner's password.
The source-item triggers used by note and task writes need `TEMPORARY` on
this database, not `CREATE` on the `public` schema. The grant script assigns
it to the document role without relying on the default privileges of `PUBLIC`.
In a fresh connection as that role, run `psql -X -f infra/k8s/self-host/web/check-document-writer.sql`
to exercise the creation trigger without inserting a document.
Reapply the grants when upgrading to a release with private Home saved views.
The adapter uses MacroDB's existing saved-view definitions, positions and
deletion tombstones; no separate storage or gateway is required.
Mount a trusted CA, set the DB connection's `sslrootcert=/trust/ca.crt` and
`sslmode=verify-full`, and restrict ingress to the workspace gateway. The two
replicas need neither sticky sessions nor a Durable Object. Each uses a row
lock to serialize edits, saves deltas with periodic checkpoints, and
acknowledges only after commit. A PostgreSQL notification wakes readers;
they recover missed notifications from the durable revision. Current Macro
grants are checked on inbound edits and before delivering changes.

Before upgrading the room image, install the `workspace-auth` image with
`/_workspace/session/check` and `/_workspace/session/check-read`. The web
base sets `WORKSPACE_DOCUMENTS_SESSION_CHECK_URL` on the room API and adds
namespace-local TCP 8080 policies between the room and auth pods. It needs
neither another secret nor access to the Better Auth database. Browser
editor requests use the exact live session, and open sockets recheck it
every ten seconds. Incompatible old grants must be reissued. Drain old room
replicas to stop any open sockets that do not recheck. Browser downloads
already delivered cannot be recalled.

Pasted PNG, JPEG, WebP, GIF, MP4 and WebM media is limited to 25 MiB.
Uploads require edit access; downloads, including range requests, require
current view access. PostgreSQL binds a file to its parent, SHA-256 and exact
RustFS version. No S3 event queue is needed to mark it ready. The API proxies
media at `/static-file/file/{id}`: keep the bucket private. Plan object cleanup
for retired documents and abandoned uploads before using this at scale.

For download-only **Folder files** on private Home, apply
`workspace_folder_files`, reapply the runtime grants, and set
`WORKSPACE_FILES_BUCKET` in `workspace-documents-config`. Use a private,
versioned RustFS bucket. In addition to the HTTPS endpoint and credentials
above, grant `PutObject`, `GetObject` (retry verification) and
`GetObjectVersion` on `private-files/*` in this bucket. No browser bucket
access or object-origin CORS is needed. Do not allow anonymous access or
other writers to change this prefix.

Uploads and downloads go through the same-origin gateway. The API handles
files up to 25 MiB and allows four concurrent transfers per API replica.
Ensure the company ingress permits requests up to that size. Files inherit
the folder's live view/edit grants and are served only as attachments.
The API checks the pinned version, exact length and SHA-256 before delivery.
No conversion, indexing or scanning runs. Removing `WORKSPACE_FILES_BUCKET`
disables the feature without deleting data. Back up the `workspace_sync.folder_files`
rows and the RustFS versions they reference together. Keep pinned versions
when configuring lifecycle policies; cleanup of abandoned uploads and folder
purges is not automated.

Each replica also claims PostgreSQL jobs to index the **visible editor text** of
changed notes. The in-pod Lexical converter extracts text from the claimed
revision. Stale workers cannot publish over newer revisions. `/dss/search`
handles literal name/content searches over bounded pages of private documents
reachable through the caller's grant sources; authorization is checked again
before names or excerpts are returned. The cursor is a private API cursor, not
an OpenSearch cursor. A page can be empty and still have a continuation when
its set of accessible IDs had no matches. This is not hosted query-language,
ranking, filter or cross-product search parity.

For a disposable end-to-end test **with the pre-cutover web image**, provide `WORKSPACE_E2E_ORIGIN`,
`WORKSPACE_E2E_MAILPIT` (a **test-only** SMTP capture API), and two enrolled
mailboxes as `WORKSPACE_E2E_OWNER_EMAIL` and `WORKSPACE_E2E_EDITOR_EMAIL`.
Run `node services/workspace-documents/tests/browser.mjs` with Playwright's
Chromium installed or `CHROMIUM_PATH` set. It makes a real note and revokes
the recipient's access after editing, media and search checks.
With the same environment, `node services/workspace-documents/tests/saved-views.mjs`
checks saved filters across reloads and confirms that another employee cannot
read or change them.

Those tests exercise the retired private Home UI, not the upstream lists.
See [private feature test evidence](../../../docs/agent-guide/self-hosted.md#private-feature-test-evidence).
The existing editor opens private notes at `/app/md/<id>`. The legacy hosted
sync storage is not read or changed.

### Better Auth

Build the standalone Node service from `services/workspace-auth` using that
directory as the Docker build context. Pin the resulting image digest from
your registry in a deployment overlay for `auth/kustomization.yaml`. This
profile is not part of the upstream ECS, Doppler or Cloudflare release pipeline.

Create a separate PostgreSQL **database** for Better Auth (session, verification,
user and rate-limit tables). Its table names are not the MacroDB schema. Supply
`workspace-ca` (ConfigMap key `ca.crt`) and `workspace-auth-config` (Secret):

| Key | Value |
| --- | --- |
| `BETTER_AUTH_URL` | Canonical HTTPS **origin** of the web app, without a path or trailing slash. |
| `BETTER_AUTH_SECRET` | Random secret of at least 32 bytes, shared across auth replicas. |
| `BETTER_AUTH_DATABASE_URL` | Better Auth database URL. Use `sslmode=verify-full` and the company CA. |
| `MACRO_PROFILE_DATABASE_URL` | Read-only MacroDB connection. Grant `SELECT` on `"User"`, `macro_user`, `macro_user_email_verification`, `"RolesOnUsers"`, `"RolesOnPermissions"` and `"BlockedEmail"`. |
| `WORKSPACE_SMTP_URL`, `WORKSPACE_SMTP_FROM` | Company relay and authorized sender. Use `smtps://` for implicit TLS or `smtp://` for mandatory STARTTLS. For optional external delivery see [Proton SMTP submission](proton-submission/README.md). |
| `WORKSPACE_JWT_SECRET` | A separate random signing secret, at least 32 bytes. For Rust validators, mount the **same bytes** via `JWT_SECRET_KEY` and `MACRO_SECRETS_DIRECTORY`. |
| `WORKSPACE_JWT_AUDIENCE`, `WORKSPACE_TENANT_ID` | Installation-specific audience and tenant identifier. Set the Rust `AUDIENCE` to match and `ISSUER` to `BETTER_AUTH_URL`. |

Run `node main.mjs migrate` **once** with a DDL-capable credential for the
Better Auth database before starting replicas. Give the running service DML
access only to the resulting tables. Trust the CA in both node-postgres
connections and in the SMTP transport. Serve `/auth/login/passwordless`,
`/auth/login/verify-code`, `/auth/jwt/refresh`, `/auth/logout`, `/auth/user/me`
and `/auth/user/legacy_user_permissions` through the same HTTPS origin. The
service does not implement other hosted `/auth` operations; unsupported routes
return 404 and must not fall through to a public gateway. The manifest permits
only a same-namespace `app: workspace-gateway` pod to connect to the auth port.
Configure that gateway to **overwrite** `X-Real-IP` with the verified client
address, never a caller-supplied header or forwarding chain. This lets Better
Auth throttle each client across replicas. Outside that NetworkPolicy, leave
`WORKSPACE_TRUST_GATEWAY` unset: the service uses the socket peer instead.
The auth overlay permits gateway egress to the auth pods and cluster DNS.
When using a shared ingress controller, adapt both selectors to its namespace
and pods rather than removing the ingress restriction.

Enrollment is an explicit operator action:

1. For an **existing** human profile, keep its root UUID and verified primary
   email. For a **new** member, first verify their primary address out of band.
   Run `cargo run -p seed_cli --example create_workspace_member -- --verified-email ADDRESS`
   with a provisioning `DATABASE_URL` for the migrated MacroDB. This command
   uses the normal transactional account writer and existing `self_serve` role;
   it does not create a Stripe customer, grant admin, or contact an IdP. It
   prints the new root UUID. Do not recreate an existing profile.
2. Using the auth service image, run `node main.mjs enroll ROOT_UUID ADDRESS`.
   Repeating this for the same binding is safe. A different UUID or email is
   never silently attached to an existing account. Apply the `auth/` overlay.
3. Open `/app/login`, choose email, and enter the OTP sent by the relay.
   The browser gets secure cookies, not a token in local storage. The Better
   Auth session remains under `/auth`. The access cookie for Macro APIs lasts
   at most five minutes. Existing grants stay in MacroDB; no role, team or
   organization is accepted from the browser. Every refresh rechecks the
   primary identity. Sign-out revokes the Better Auth session; a previously
   issued access token can still validate until expiry plus the Rust validator's
   clock leeway. Use a dedicated origin, not one shared with unrelated apps.

To offboard a member, run `node main.mjs offboard ROOT_UUID ADDRESS` in an
operator job. Set `MACRO_OPERATOR_DATABASE_URL` there, **not** on the auth
Deployment. Its role needs `SELECT` on `"User"` and `SELECT, INSERT` on
`"BlockedEmail"`. Give the job access to the Better Auth database as for
enrollment. The command verifies the UUID/address binding, blocks the address
in MacroDB first, then deletes the Better Auth login and its sessions. Retry
after a partial failure. It preserves notes and grants. Remove the block
only after verifying the owner before a future enrollment.

Apply the current `web/documents-grants.sql` **before** upgrading the API:
membership checks now read the verified primary email and block list. They
run on HTTP requests and during document sync. Offboarding cannot recall a
download or end an established RTC session. Disconnect it in LiveKit.

The optional [inference component](inference/README.md) adds private text
completion without giving the model access to files or credentials. The
optional [agents component](agents/README.md) runs upstream's chat agent with
Mistral as its only model provider.

## Gates before using company data

| Area | What still needs to work without a vendor |
| --- | --- |
| Sign-in and UI | The browser OTP, session refresh, sign-out and identity reads use Better Auth. Migrate the rest of the upstream account/team APIs, native login and SDK flows. Keep FusionAuth out of the self-host deployment. |
| Documents and tasks | Private Markdown, history, assignments, numbered team tasks and sharing run locally. Port task boards, saved views and other document types; test migration of existing hosted rooms. |
| Files and workers | Markdown editor media uses PostgreSQL metadata and private RustFS versions. Other file paths, conversion, scheduled workers, reclamation and imports still need ports. |
| Search and sharing | New private notes have text search and direct sharing. Port global discovery, other entity types, ranking, notifications and event delivery; benchmark representative company queries. |
| Mail, CRM and calendar | Replace Gmail/Graph-only provider paths with a real company mail/calendar adapter. SMTP login mail does not supply the application's inbox or booking calendar. |
| Calls, AI and integrations | Live audio/video and reusable links run in the meetings profile. Recording has a private Egress and object storage component. Call transcription and summaries are separate Mistral opt-ins. Local text inference is optional; qualify it on the company's hardware. Stock APNs/FCM push, live WhatsApp and hosted vendor integrations cannot operate disconnected. |
| Operations | Supply release images, migrations, internal entitlement/flag decisions, private keys/vault recovery, egress controls, monitoring and restore drills. Verify under denied egress in **both** clients and pods, then test node/database failure. |

Do not expose the development Compose stack, use a model/mail emulator as a
production provider, or treat three ready data pods as application readiness.
