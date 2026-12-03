# Upstream storage API candidate

This component prepares [HANDOFF step 4](../../upcloud-workspace/pilot/HANDOFF.md)
without changing the running document service. It adds `workspace-storage` as
a Deployment and a TCP 8080 ClusterIP Service. Both select only
`app: workspace-storage`; `app.kubernetes.io/instance: workspace-storage-candidate`
marks the release but does not grant access. The Deployment starts at zero
replicas with an invalid registry reference. Installations opt in with a
private overlay and a verified image digest.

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
owner. If the deployment leaves `SOUP_SOURCE_ITEMS_ENABLED` off, also
[turn off maintenance for the unused projection](../upgrade/README.md#optional-soup-listing-projection).
Include `self-host/storage-api/runtime` after this component and apply
its [base runtime grants](runtime/grants.sql) to the service's dedicated
non-owner login. Use the same grant file in development and production:
it covers Home, Drive, and the Chat conversation list. Reapply it on
upgrades before routing requests from a new web release. Add feature grants
for the components you enable, such as the channel writer or the Passwords
vault; do not use the migration owner's login for the application.
Supply both verified-TLS DSNs in the private Secret
`workspace-storage-runtime-db`. They can point to one writable MacroDB; a
replica is not required. This uses the upstream project service, not a
separate folder writer. The read-only folder probe is optional, not a
prerequisite. Neither configuration grants access to Better Auth's database.
Some background tasks attempt database writes even before a request arrives.
`DSS_DB_POOL_PROFILE=pilot` starts two separate pools with 2 to 10 connections
each, even when the two URLs match. A failed readonly connection falls back
to the primary. Separate lazy email-followup lock and sync stream pools can
use two more connections each, for up to 24 per pod (the sync stream usage
probe holds one of its two open). Check the role's connection budget and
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
- In the base component there is no allow from `workspace-gateway`, no gateway
  egress rule to storage and no public route. Step 4 does not change `/dss/`,
  `/auth/`, `/sync/document/`, or the call and `/rtc` paths. Calls, the
  LiveKit API and its signing keys are wired only by
  [`meetings/storage`](../meetings/README.md). Limit who can create and label
  pods and who can port-forward in the namespace.
- DSS serves both bare and `/dss` routes. It also mounts its main router
  under `/{version}` and `/dss/{version}`. Public forwarding of `/dss` goes
  through the session-checked [route-all default](route-all/README.md), never
  a plain proxy and never a stripped prefix. Keep `/internal` and
  `/sync_service` and all their prefixed aliases private, as well as Swagger,
  provider callbacks and the internal call transcript route; route-all
  refuses them. Public requests must not carry service keys such as
  `x-internal-auth-key`, `x-document-storage-service-auth-key` or
  `x-macro-internal-call`; route-all forwards only an allowlist of headers.
  NetworkPolicy cannot filter HTTP paths or headers. See the
  [DSS router](../../../../services/document_storage_service/src/api.rs).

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
| `SYNC_SERVICE_AUTH_KEY` | Separate, random header-safe key of at least 32 bytes. The optional sync component passes this same Secret key to the private room listener. |
| `AUTHENTICATION_SERVICE_SECRET_KEY`, `GITHUB_WEBHOOK_SECRET_KEY`, `CAL_WEBHOOK_SECRET_KEY` | Separate candidate-only random keys. The first is for an upstream mail-grant RPC, not Better Auth's login or JWT secret. |
| `CAL_EVENT_TYPE_CONTENT_NAMES_KEY` | JSON object. Use `{}` without a booking integration. |
| `GITHUB_SYNC_APP_PEM_SECRET_KEY`, `DOCUMENT_STORAGE_SERVICE_CLOUDFRONT_SIGNER_PRIVATE_KEY` | Required loadable files for unused integrations. Generate isolated candidate-only values. Neither key is parsed at startup; do not import a hosted signer. Both CloudFront variable names in DSS and the shared AI context refer to the one CloudFront file. |

The pod sets a closed loopback endpoint for non-S3 AWS clients, PostHog,
upstream auth, sync, Lexical, LiveKit (until `meetings/storage` sets it) and
other unused origins. Do not set
`LOCAL_AWS_URL`, custom AWS endpoints other than `AWS_ENDPOINT_URL_S3`, AWS
provider credentials, connectors, tracing exporters, call recording,
transcription, VoIP or OpenBao settings for this stage. The network policy
is still required because some clients have hosted defaults. The S3 client
uses path-style addressing and signs in `us-east-1`; use a private endpoint
that accepts that region and whose HTTPS certificate the image trusts.
The separate [Passwords component](passwords/README.md) supplies the private
OpenBao configuration and vault-only database grants when needed. The base
candidate does not enable Passwords.

### Startup and private read check

- `ENVIRONMENT=prod` accepts the `macro-access-token` cookie issued by
  `workspace-auth`. In the base private probe, DSS validates the HS256 token
  locally without calling an authentication service. `ENVIRONMENT=local`
  expects a different cookie,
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
- The [optional channel Find component](channel-find/README.md) changes the
  PostgreSQL backend selection and adds only `POST /dss/search/channel`.
  Unified search works without this component.
- `DSS_SQS_CONSUMERS_ENABLED=false` skips the reminder, calendar reminder,
  webhook and document delete pollers and the hosted access-request dispatcher.
  The [access-requests component](data-workflows/README.md#optional-workflow-extensions)
  can run that dispatcher with private in-app notifications instead.
  The [queue component](queue/README.md) runs the reminder, calendar
  reminder and webhook workers on PostgreSQL while this switch stays false.
  Disabling SQS does not drain its queues or disable all producers.
  Without the opt-in [private file lifecycle backends](file-lifecycle/README.md),
  permanent deletion of documents, tasks and folders fails before changing
  data, and folder duplication fails before creating a copy. The REST routes
  return 503 and GraphQL returns `UNSUPPORTED_OPERATION` for that item.
  Move, trash and restore are still available. Keep the legacy
  `/internal/users/{user_id}` purge and its aliases unexposed; it has a
  separate bulk-delete path.
  The older calendar delivery flag alone still drains its queue. Without
  the new switch, most pollers retry and log errors, and the document delete
  loop can retry without a delay. SQS/SNS/DynamoDB-backed work remains
  unavailable. The candidate sets `BULK_UPLOAD_REQUEST_BACKEND=postgres`;
  it does not connect to a DynamoDB table or accept new hosted ZIP extraction
  jobs. The optional [Drive processing component](drive-files/processing/README.md)
  handles small folder imports without that job path.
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

For the signed-in check, use two disposable folders owned by someone other
than the enrolled test reader. Confirm both exist in the owner's Drive. Share
one directly with the reader and leave the other unshared. Use a reader with
no other grant on either folder. On the operator's own workstation, run:

```sh
kubectl -n macro-pilot port-forward --address=127.0.0.1 deploy/workspace-storage 18080:8080
# In another terminal in the checkout, set WORKSPACE_ORIGIN to the real HTTPS origin:
python3 infra/k8s/self-host/storage-api/check_drive.py "$WORKSPACE_ORIGIN" 18080
```

The check signs the reader in through the normal email-code endpoint. Enter
the code only in the local prompt. No cookie file or signing key is needed.
Revoke the direct grant from the owner's session when prompted. The check
repeats the same query with the same reader and requires a successful result
with neither folder. Finish within the five-minute access token lifetime;
an expired token or a GraphQL error does not count as revocation. Stop the
port-forward afterwards. This tests a private read, not employee gateway
logout enforcement, Home queries or writes.

## Before switching the employee GraphQL endpoint

`browser-graphql/` is a separate **cutover**, not part of the private read
probe. It requires the meetings-profile gateway, the production verifier at
`/_workspace/session/check` and a storage role qualified for the allowed
operations. That verifier must check the JWT against the live Better Auth
session and MacroDB block list, not just validate a signature. Deploy auth
first; let old tokens refresh. Verify an allowed and denied cross-user read,
offboarding and individual logout. Confirm a real create/edit rollback path
before switching a shared browser on the strength of a read test.

The component forwards `POST /dss/items/soup/graphql`, `POST /dss/projects`
and the folder Share dialog's `GET /dss/projects/{uuid}/permissions` and
`GET /dss/projects/{uuid}/access_level`. These routes accept no URL parameters
and use a single checked session cookie. Drive's Recent tab uses the same
checked POST at `/dss/items/soup/ast`, where only the optional page cursor
is accepted. The reads need auth's private
`/_workspace/session/check-read` verifier. DSS requires owner access for the
share settings and view access for the caller's access level. The gateway
refuses explicitly program-marked requests before forwarding the checked
cookie. It never forwards Authorization, internal or acting-user headers. Mutations
can use the same URL as reads: this is not an operation-level read allowlist.
If auth fails, Nginx does not fall back to the old service.

The Chat sidebar also uses this checked GraphQL POST. The base runtime role
can [read the conversation list](../connections/README.md#read-the-conversation-list-without-enabling-the-channel-writer)
without the channel writer or a notification delivery service.

The [Tasks and Projects candidate](tasks-projects/README.md) keeps initiative
and saved-view operations on this GraphQL POST and adds only checked property
catalog reads. Keep it off until the dedicated role and signed-in workflow
checks pass. The separate [description profile](tasks-projects/descriptions/README.md)
adds initiative descriptions to private sync without DSS room payload access.

### Enable Home and Drive subscriptions separately

Add `browser-graphql/websocket` after `browser-graphql` in the installation's
`components:` only after qualifying the new DSS image. It routes the browser's
exact `GET /dss/items/soup/graphql/ws` with `graphql-transport-ws` to DSS's
private `/dss/items/soup/graphql/ws/workspace`. An older image cannot upgrade
that path. The gateway does not expose the private path or the session
verifier. It forwards only the single access cookie, original `Origin` and
WebSocket handshake headers. Query strings, other methods, repeated access
cookies and non-upgrade requests are refused. Better Auth cookies, bearer/API
tokens and identity or internal headers never reach DSS on this route.

DSS verifies the signed cookie and checks the exact Better Auth session and
current MacroDB profile before `101`. The socket keeps its original JWT and
`Origin` and checks them against the same private verifier every ten seconds,
even when idle. The two-second verifier timeout bounds detection of logout,
block-list changes and verifier failure. DSS pauses GraphQL while it checks.
The signed expiry is a separate hard deadline; refreshing a cookie in another
request never extends an open socket. A stale session closes with `4403`.
Expiry (`1001`) or verifier unavailability (`1013`) lets the existing client
refresh and reconnect. This is bounded revocation, not a push at the instant
logout commits.

The socket uses the upstream Soup, activity, work feed, notification, inbox,
registered-work and `agentSessionLogAppended` subscriptions. It does not
execute queries, mutations or the agent-session activity subscription. DSS
checks the same primary-backed session visibility rule as the agent log
query before each live log batch. A viewer who loses access receives no more
batches, even if the socket remains open. Soup rehydrates updates on the
primary and Home refreshes its team receipt at recompute time. Live delivery
does not replace authorized snapshot queries or erase data already delivered.

**Release prerequisites:**

1. Pin the new DSS image built without `local_auth` with production auth
   enabled. Use the same issuer, audience and workspace JWT key as Better
   Auth. All auth replicas must have the live, original-Origin verifier. Keep
   `/dss/` and `/auth/` on the serving HTTPS origin and verify the ingress
   preserves `Origin` and WebSocket upgrades. Allow DSS to reach only the
   private auth Service on TCP 8080 for these checks; do not give DSS logins
   for the Better Auth database.
2. Qualify the existing MacroDB runtime role for the subscription reads and
   activity ingestion. Verify local Kafka source topics (including
   `macro.projects` for folders and `macro.documents` for documents) and
   `macro.soup`, `macro.activity` and `macro.notifications` fan-out. A `101`
   or `connection_ack` alone proves neither.
   Check verifier load with the expected open sockets (one live check per
   socket per ten seconds plus admission). No new database grant is made by
   this component.
3. In an isolated release environment, use the built self-host browser and
   two enrolled users. Confirm Home `WorkFeedUpdates` and Drive `SoupUpdates`
   from a committed change in the other session. Confirm the reader never
   receives an unshared item. Revoke a direct and a team grant with the reader's
   socket still open, write again, and require no subsequent protected payload
   plus a fresh folder-list read without the revoked item. Also verify a real
   access-cookie expiry reconnect, single-session logout, account offboarding
   and verifier failure. Check those while a subscription is open. Do not log
   cookies, tokens or payloads.
4. With the [agents component](../agents/README.md), read the workspace's
   model policy, start a chat in the browser, watch a reply arrive on the
   socket, and reload the chat to confirm the same reply is in history.
   Check that a second viewer cannot subscribe without a grant and receives
   no new log batches after that grant is removed.

Run the [gateway and DSS transport tests](browser-graphql/websocket/README.md)
before this check. To roll back live updates only, remove `browser-graphql/websocket`
and roll the gateway so upgraded connections drain. Leave `browser-graphql`
in place for HTTP. To roll back that component too, restore its paired web
digest and gateway configuration.

## Optional native editor cutover

See the [operator prerequisites and qualification](sync/README.md) for the
private sync and Lexical wiring and the separate opt-in browser POST routes.
Apply the [native editor grants](sync/grants.sql) after the base runtime grants.
