# Upstream storage API

Runs upstream `document_storage_service` (DSS) as `workspace-storage`: a
Deployment and a TCP 8080 ClusterIP Service selected by
`app: workspace-storage`. The manifest has no replicas and a placeholder
image; the release overlay sets the replica count and a private image digest
built from [`storage.Dockerfile`](../web/storage.Dockerfile).

## Install

Add `self-host/storage-api`, `storage-api/runtime`, `storage-api/browser-graphql`
(the session verifiers) and [`storage-api/route-all`](route-all/README.md),
in that order, under `components:` in the release overlay. The optional
components below add only environment switches, workers or routes that
route-all does not cover:

| Component | Adds |
| --- | --- |
| [`browser-graphql/websocket`](browser-graphql/websocket/README.md) | Home and Drive live subscriptions. |
| [`sync`](sync/README.md) | Native editors: private DSS-to-room traffic and surface tokens. |
| [`drive-files`](drive-files/README.md), [`processing`](drive-files/processing/README.md) | Private Drive uploads, Office previews, folder import and text. |
| [`data-workflows`](data-workflows/README.md) | Databases, Forms and CRM, with their opt-ins. |
| [`tasks-projects/*`](tasks-projects/README.md) | Project descriptions and workspace Features. |
| [`channel-find`](channel-find/README.md) | In-channel Find. |
| [`queue`](queue/README.md) | PostgreSQL instead of SQS for DSS's own queues. |

Before scaling up, apply the MacroDB migrations as the owner and give the
DSS login the [route-all grants](route-all/README.md#database-access). If
`SOUP_SOURCE_ITEMS_ENABLED` stays off,
[turn off the unused projection](../upgrade/README.md#optional-soup-listing-projection).
Render the overlay and check the image digest, replica count, CA mount and
policy peers. To stop DSS, scale `workspace-storage` to zero.

## Configuration

`ENVIRONMENT=prod` accepts the `macro-access-token` cookie issued by
`workspace-auth` and validates it locally. Never build with `local` or
`local_auth`, or set `LOCAL_USER_ID`. The manifest also sets
`KAFKA_TRANSPORT=plaintext`, `DSS_SEARCH_BACKEND=postgres`,
`DSS_SQS_CONSUMERS_ENABLED=false` and
`DSS_DB_POOL_PROFILE=pilot` (two pools of 2 to 10 connections plus up to four
lazy ones: budget 24 per pod). Precreate `macro.notifications`,
`macro.activity` and `macro.soup`; their consumers start before HTTP binds.
Redis must support streams.

With SQS consumers off, the reminder, webhook and delete pollers do not
run unless the [queue component](queue/README.md) replaces them. Permanent
deletion and folder duplication are not available: DSS refuses them before
changing any data.

Create `workspace-ca` with the database CA's `ca.crt`; both DSNs use
`sslmode=verify-full` and `sslrootcert=/trust/ca.crt` with the certificate's
DNS name. Provision the Secrets out of band; never put their contents in Git,
argv or logs. Do not inject `APP_SECRETS_JSON`.

| `workspace-storage-config` key | Value |
| --- | --- |
| `DATABASE_URL`, `DATABASE_URL_READONLY` | Verified TLS DSNs for MacroDB (both may be the primary), never the Better Auth database. |
| `MACRO_API_TOKEN_ISSUER` | An installation-only issuer nothing mints for. |
| `DOCUMENT_PERMISSION_JWT`, `INTERNAL_API_KEY` | Separate random keys of at least 32 bytes. See [sync](sync/README.md) before sharing them with the room service. |
| `DOCUMENT_STORAGE_SERVICE_AUTH_KEY` | The same value as `INTERNAL_API_KEY`: one internal service key, as upstream. Calendar, mail and other services call DSS internal routes with `INTERNAL_API_KEY`; a different value fails those calls with 401. Trade-off: every holder of `INTERNAL_API_KEY` can call DSS internal routes as any user. |
| `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | The private S3 endpoint and a credential scoped to the approved buckets. |
| `DOCUMENT_STORAGE_BUCKET`, `DOCX_DOCUMENT_UPLOAD_BUCKET`, `UPLOAD_STAGING_BUCKET`, `GITHUB_PULL_REQUEST_PATCH_BUCKET` | Nonempty bucket names; grant prefixes only for enabled features. |
| `DOCUMENT_STORAGE_SERVICE_CLOUDFRONT_SIGNER_PUBLIC_KEY_ID`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `GITHUB_SYNC_APP_CLIENT_ID`, `GITHUB_SYNC_APP_CLIENT_SECRET`, `GITHUB_INSTALLATION_STATE_SECRET`, `META_PIXEL_ID`, `META_ACCESS_TOKEN`, `POSTHOG_API_KEY`, `OPENAI_API_KEY`, `COHERE_API_KEY` | Required at startup but unused: generate installation-only values and connect none of these providers. |
| `AI_USAGE_FREE_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_BUSINESS_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_MAX_INCLUDED_ALLOWANCE_CENTS`, `AI_USAGE_OVERAGE_MARKUP_PERCENT` | Whole numbers; zeroes suffice. |

`workspace-storage-secrets` holds files read through
`MACRO_SECRETS_DIRECTORY`; a missing file fails startup.

| File | Content |
| --- | --- |
| `MACRO_API_TOKEN_PUBLIC_KEY` | An installation-generated RSA public key; keep no signing key. |
| `SYNC_SERVICE_AUTH_KEY` | A random key of at least 32 bytes, shared only with the room service's private listener. |
| `AUTHENTICATION_SERVICE_SECRET_KEY`, `GITHUB_WEBHOOK_SECRET_KEY`, `CAL_WEBHOOK_SECRET_KEY` | Separate random keys. |
| `CAL_EVENT_TYPE_CONTENT_NAMES_KEY` | `{}` |
| `GITHUB_SYNC_APP_PEM_SECRET_KEY`, `DOCUMENT_STORAGE_SERVICE_CLOUDFRONT_SIGNER_PRIVATE_KEY` | Installation-only placeholders; neither is parsed at startup. |

`workspace-internal-rpc-storage` holds DSS's certificate for
[internal gRPC](../internal-rpc/README.md); agents search the workspace
through it on TCP 8447.

`ISSUER`, `AUDIENCE` and `JWT_SECRET_KEY` come from `workspace-auth-config`;
restart both services when rotating the JWT key. The pod points unused
clients at a closed loopback endpoint.

## Network

The base policy denies ingress and egress. The dependency component allows
Dragonfly, Kafka and DNS; the installation adds the database and object
FQDNs to its egress policies. Never add general TCP 443 or namespace-wide
egress. DSS also serves its router at `/{version}` and `/dss/{version}`;
route-all keeps `/internal`, `/sync_service`, Swagger and provider callbacks
private and forwards no service-key headers. NetworkPolicy cannot filter
paths, so limit who can create pods or port-forward in the namespace.

## Enable Home and Drive subscriptions separately

Add `browser-graphql/websocket` after `browser-graphql`. It routes the exact
`GET /dss/items/soup/graphql/ws` upgrade to DSS's private
`/dss/items/soup/graphql/ws/workspace`, forwarding only the access cookie,
`Origin` and handshake headers. DSS checks the Better Auth session before
`101` and every ten seconds after; a stale session closes with `4403`,
expiry with `1001` and an unavailable verifier with `1013`. The socket
serves the upstream Soup, activity, work feed, notification, inbox and agent
log subscriptions, not queries or mutations.

Qualify with two users: live Home and Drive updates, no payload after a
revoked grant, logout and offboarding with the socket open. To roll back,
remove `browser-graphql/websocket` and roll the gateway.
