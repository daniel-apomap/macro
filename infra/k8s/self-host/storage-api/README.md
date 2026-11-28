# Upstream storage API candidate

This component prepares [HANDOFF step 4](../../upcloud-workspace/pilot/HANDOFF.md)
without changing the running document service. It adds `workspace-storage` as
a Deployment and a TCP 8080 ClusterIP Service. Both select only
`app: workspace-storage`; `app.kubernetes.io/instance: workspace-storage-candidate`
marks the release but does not grant access. The Deployment starts at zero
replicas with an invalid registry reference. No existing overlay includes it.

## Installation boundary

Add `self-host/storage-api` under `components:` in the private release overlay
at the root of its copy of `infra/k8s/`. Set `namespace` to the same namespace
as the pilot services. In `images:`, replace `registry.invalid/workspace-storage`
with a verified private `newName` and `digest`. Attach the installation's
image pull Secret to this Deployment. Use a build of
[`storage.Dockerfile`](../web/storage.Dockerfile) that supports the settings
below. An older upstream image will not become private just because it
receives these variables.

Before scaling to one replica, apply the MacroDB migrations as the migration
owner. For the authenticated read check, use a dedicated candidate role with
only the required reads, not the Step 2 writer role or a migration credential.
Some background tasks attempt database writes even before a request arrives.
`DSS_DB_POOL_PROFILE=pilot` starts two separate pools with 2 to 10 connections
each, even when the two URLs match. A failed readonly connection falls back
to the primary. A separate lazy email-followup lock pool can use two more
connections, for up to 22 per pod. Check the role's connection budget and
the node's free resources. `Recreate` avoids overlapping candidate pods
during rollout.

Render the assembled release overlay with `kubectl kustomize`. Check the
image digest, selectors, replica count, CA mount and policy peers before
using the render. Keep `workspace-storage` at zero when any prerequisite
is missing. To stop qualification, scale only `workspace-storage` back to
zero. No route or existing document data needs to change.

### Network and route boundaries

- The candidate policy denies ingress and egress. Rules are additive. The
  Step 3 dependency component allows same-namespace TCP to
  `workspace-dragonfly:6379` and `workspace-kafka:9092`, and TCP/UDP 53 to
  cluster DNS. These brokers use plaintext in the pilot. Verify that the
  DNS selector matches the resolver actually used by the pods and that
  Kafka advertises its in-cluster Service, not a loopback or public address.
- The installation overlay owns the managed data rules. Add
  `app: workspace-storage` to `pilot-database-egress` for the private
  database FQDN and its assigned TCP port. For the read check, leave object
  egress closed. If qualifying S3 separately, allow the candidate only to
  the configured private object FQDN on TCP 443 through `pilot-object-egress`.
  Preserve the existing clients of both policies and the DNS visibility
  Cilium needs for the FQDN rules. Do not add a general TCP 443, internet,
  metadata, or namespace-wide egress rule.
- There is no NetworkPolicy allow from `workspace-gateway`, no gateway
  egress rule to storage and no public route. Step 4 does not change `/dss/`,
  `/auth/`, `/sync/document/`, or the call and `/rtc` paths. Calls keep using
  the existing service. Do not open LiveKit TCP 7880 or copy its signing
  keys to this candidate. Limit who can create and label pods and who can
  port-forward in the namespace.
- DSS serves both bare and `/dss` routes. It also mounts its main router
  under `/{version}` and `/dss/{version}`. If a later release adds public
  forwarding, allowlist reviewed method/path pairs on the normalized path.
  Do not proxy `/dss/` wholesale or strip the prefix into an unrestricted
  upstream. Keep `/internal` and `/sync_service` and all their prefixed
  aliases private, as well as Swagger, provider callbacks and the internal
  call transcript route. Public requests must not carry service keys such
  as `x-internal-auth-key`, `x-document-storage-service-auth-key` or
  `x-macro-internal-call`. NetworkPolicy cannot filter HTTP paths or
  headers. See the [DSS router](../../../../services/document_storage_service/src/api.rs).

## Operator-provided configuration

Create `workspace-ca` with public `ca.crt` from the database's issuing CA.
The pod mounts it at `/trust/ca.crt`. Use `sslmode=verify-full` and
`sslrootcert=/trust/ca.crt` in **both** DSNs. Use the DNS name on the server
certificate, not its current IP. The pod sets SQLx's TLS defaults too, but
DSN parameters can override them. Do not allow a DSN that weakens verification.

Provision the Kubernetes Secrets out of band. Do not put their contents in
Git, the overlay release record, command arguments or logs. Roll the
candidate after updating them. The pod imports only the named keys below
from `workspace-storage-config`. Do not inject `APP_SECRETS_JSON` through
the overlay; it takes precedence over individual environment settings.

| `workspace-storage-config` key | Value |
| --- | --- |
| `DATABASE_URL`, `DATABASE_URL_READONLY` | Verified TLS DSNs for **MacroDB**, not the Better Auth session database. Both can use the same private server and read-only candidate role. |
| `MACRO_API_TOKEN_ISSUER` | Installation-specific unused issuer, not a hosted issuer. No service should mint RSA tokens for the candidate. |
| `DOCUMENT_PERMISSION_JWT`, `INTERNAL_API_KEY`, `DOCUMENT_STORAGE_SERVICE_AUTH_KEY` | Separate random keys, at least 32 bytes each. The first signs document-scoped tokens, the second is the outbound service credential (including Lexical), and the last is the DSS inbound service key. See sync requirements below before sharing either of the first two. |
| `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | For the read check, use the closed loopback origin and unused candidate-only values. To qualify object access, use the verified private S3 HTTPS origin and a separate credential scoped to approved buckets and operations. No AWS IAM, storage admin or infrastructure state keys. |
| `DOCUMENT_STORAGE_BUCKET`, `DOCX_DOCUMENT_UPLOAD_BUCKET`, `UPLOAD_STAGING_BUCKET`, `GITHUB_PULL_REQUEST_PATCH_BUCKET` | Nonempty bucket names in the candidate config. Provision private buckets and grant only the prefixes needed by an enabled feature before exercising it. |
| `DOCUMENT_STORAGE_SERVICE_CLOUDFRONT_SIGNER_PUBLIC_KEY_ID` | Required identifier for the unused signer. Supply a candidate-only identifier, not a hosted resource. The explicit S3 endpoint selects S3 presigning for document delivery. |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `GITHUB_SYNC_APP_CLIENT_ID`, `GITHUB_SYNC_APP_CLIENT_SECRET`, `GITHUB_INSTALLATION_STATE_SECRET`, `META_PIXEL_ID`, `META_ACCESS_TOKEN`, `POSTHOG_API_KEY`, `OPENAI_API_KEY`, `COHERE_API_KEY` | The binary still requires these values. Generate separate nonempty candidate-only values in the secret manager. Do not connect any of these providers. Supply header-safe text without whitespace around it. |
| `AI_USAGE_FREE_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_BUSINESS_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_MAX_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_OVERAGE_MARKUP_PERCENT` | The first four are nonnegative whole cents; the markup is a whole percent from 0 to 99. Zeroes suffice with AI admission enforcement and provider features left off. |

`workspace-storage-secrets` holds files, not environment values. In production
mode `LocalOrRemoteSecret` reads filenames through `MACRO_SECRETS_DIRECTORY`.
The manifest sets the references. A missing file fails startup; it never
falls back to AWS Secrets Manager.

`ISSUER` and `AUDIENCE` come directly from `workspace-auth-config`. The pod
projects only its `WORKSPACE_JWT_SECRET` key as `JWT_SECRET_KEY`; do not copy
the Better Auth database, session or SMTP credentials into storage. Restart
both services when rotating the JWT key.

| `workspace-storage-secrets` filename | File content |
| --- | --- |
| `MACRO_API_TOKEN_PUBLIC_KEY` | Installation-generated RSA public PEM. Do not retain or distribute a signing key for this unused issuer. |
| `SYNC_SERVICE_AUTH_KEY` | Separate, random header-safe key. Use the same value on the private sync listener when enabled. |
| `AUTHENTICATION_SERVICE_SECRET_KEY`, `GITHUB_WEBHOOK_SECRET_KEY`, `CAL_WEBHOOK_SECRET_KEY` | Separate candidate-only random keys. The first is for an upstream mail-grant RPC, not Better Auth's login or JWT secret. |
| `CAL_EVENT_TYPE_CONTENT_NAMES_KEY` | JSON object. Use `{}` without a booking integration. |
| `GITHUB_SYNC_APP_PEM_SECRET_KEY`, `DOCUMENT_STORAGE_SERVICE_CLOUDFRONT_SIGNER_PRIVATE_KEY` | Required loadable files for unused integrations. Generate isolated candidate-only values. Neither key is parsed at startup; do not import a hosted signer. Both CloudFront variable names in DSS and the shared AI context refer to the one CloudFront file. |

The pod sets a closed loopback endpoint for non-S3 AWS clients, PostHog,
upstream auth, sync, Lexical, LiveKit and other unused origins. Do not set
`LOCAL_AWS_URL`, custom AWS endpoints other than `AWS_ENDPOINT_URL_S3`, AWS
provider credentials, connectors, tracing exporters, call recording,
transcription, VoIP or OpenBao settings for this stage. The network policy
is still required because some clients have hosted defaults. The S3 client
uses path-style addressing and signs in `us-east-1`; use a private endpoint
that accepts that region and whose HTTPS certificate the image trusts.

### Startup and private read check

- `ENVIRONMENT=prod` accepts the `macro-access-token` cookie issued by
  `workspace-auth`. DSS validates the HS256 token locally; it does not call
  an authentication service. `ENVIRONMENT=local` expects a different cookie,
  allows HTTP webhook endpoints and skips some rollout gates, including time
  tracking and contact list writes. Never build with `local` or `local_auth`
  or set `LOCAL_USER_ID` or `LOCAL_FUSION_USER_ID`. A local auth build can
  replace a missing or ambient session with a configured identity.
- Use `KAFKA_TRANSPORT=plaintext` and `DSS_SEARCH_BACKEND=postgres` with
  production behavior. Omit `OPENSEARCH_*`. Unmodified production startup
  requires IAM Kafka and a healthy OpenSearch service. Precreate
  `macro.notifications`, `macro.activity` and `macro.soup` or wait for
  auto-creation to settle. The three consumers fetch metadata synchronously
  before HTTP binds and can fail on a missing partition. Redis must support
  streams and consumer groups at startup; a successful TCP dial is not enough.
- `DSS_SQS_CONSUMERS_ENABLED=false` skips the reminder, calendar reminder,
  webhook and document delete pollers and the background webhook and access
  request dispatchers. It does not drain the queues or disable all producers.
  Permanent deletion of documents, tasks and folders fails before changing
  data. The REST routes return 503 and GraphQL returns `UNSUPPORTED_OPERATION`
  for that item. Folder duplication also fails before creating a copy
  because rollback needs permanent cleanup. Move, trash and restore are
  still available. Keep the legacy `/internal/users/{user_id}` purge and its
  aliases unexposed; it has a separate bulk-delete path.
  The older calendar delivery flag alone still drains its queue. Without
  the new switch, most pollers retry and log errors, and the document delete
  loop can retry without a delay. SQS/SNS/DynamoDB-backed work remains
  unavailable. The candidate sets `BULK_UPLOAD_REQUEST_BACKEND=postgres`;
  it does not connect to a DynamoDB table or accept new ZIP extraction jobs.
- Over an RBAC-restricted operator port-forward, verify `GET /health` and
  POST the web client's [DriveFolders query](../../../../apps/web/src/lib/service-clients/service-storage/graphql/folders.graphql)
  to `/dss/items/soup/graphql` with an enrolled test account's real
  `macro-access-token` cookie. Require no GraphQL errors, one known accessible
  folder present and an unshared folder absent. The same request must not
  disclose folders with a missing, invalid, expired, wrong-issuer or
  wrong-audience token. The [probe grants](../../upcloud-workspace/pilot/storage-probe-grants.sql)
  are intentionally insufficient to read a channel list. Confirm that the ordinary session cannot call
  `/dss/internal/health`. A 200 from `/health` or a GraphQL introspection query
  does not prove authentication. Do not record tokens in command history
  or logs. Before any public route change, also qualify cross-user grants
  and offboarding. A locally verified session is not a fresh membership
  check like the one in `workspace-documents`.

## Before switching the employee GraphQL endpoint

`browser-graphql/` is a separate **cutover**, not part of the private read
probe. It requires the meetings-profile gateway, the production verifier at
`/_workspace/session/check` and a storage role qualified for the allowed
operations. That verifier must check the JWT against the live Better Auth
session and MacroDB block list, not just validate a signature. Deploy auth
first; let old tokens refresh. Verify an allowed and denied cross-user read,
offboarding and individual logout. Confirm a real create/edit rollback path
before switching a shared browser on the strength of a read test.

The component forwards only `POST /dss/items/soup/graphql`, with no URL
parameters, using a single checked session cookie. It never forwards the
browser's Authorization, internal, acting-user or program headers. Mutations
can use the same URL as reads: this is not an operation-level read allowlist.
The WebSocket endpoint is deliberately **not** switched. If auth fails, Nginx
does not fall back to the old service. To roll back, remove this component
and restore the paired web digest and gateway configuration.

## Optional private sync and Lexical

For Step 6, add `self-host/storage-api/sync` after `self-host/storage-api`
under `components:`. Use only with a `workspace-documents` image that
implements the private 8081 sync listener. No public route or Deployment
change to `workspace-documents` is included. Provision these keys first:

- Set `SYNC_SERVICE_AUTH_KEY` in `workspace-documents-config` to enable the
  private listener. Match the file in `workspace-storage-secrets`. Management
  requests use `x-internal-auth-key`; WebSocket connects validate a
  document-scoped token signed with the same `DOCUMENT_PERMISSION_JWT` on
  both services. Keep the `workspace-documents` DB grants unchanged.
  When DSS purges a document, the database cascades its deletion to the
  sync room. The private `/delete` handler checks that the room is gone.
- Set the candidate's `INTERNAL_API_KEY` to the existing
  `workspace-documents-config/LEXICAL_SERVICE_AUTH_KEY`, which the Lexical
  sidecar reads as `INTERNAL_AUTH_KEY`. This is distinct from the sync key
  and DSS's inbound service key. The sidecar's stateless `/snapshot/markdown`
  path can seed content; conversions that fetch content through the legacy
  sidecar sync URL are separate work.

The component lets `app: workspace-storage` reach `app: workspace-documents`
only on TCP 8081 (the `workspace-sync` Service) and TCP 8096 (the
`workspace-lexical` Service). It does not grant the reverse direction or
port 8080 access. `OVERRIDE_SYNC_SERVICE_URL` is the bare HTTP origin
`http://workspace-sync:8081`, with no `/sync` suffix. Keep `/document/`,
`/surface/` and both private Services off the public gateway. The existing
browser sync path still goes to the legacy listener. DSS awaits Markdown
initialization with `DSS_AWAIT_MARKDOWN_INITIALIZATION=true`.
`DSS_DEFAULT_DOCUMENT_LINK_SHARE_OFF=true` keeps link sharing off by default
for new Markdown notes and task bodies. Changing the URLs does not enable
writes or verify document and task creation end to end.
