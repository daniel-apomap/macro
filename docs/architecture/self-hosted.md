# Self-hosted fork

This fork runs upstream Macro on a company's own Kubernetes (UpCloud UKS). It
uses the provider's managed PostgreSQL and object storage, an external SMTP
relay for sign-in mail, and the Mistral API for AI. It is not an offline
installation. Every fork change either replaces a hosted dependency or is a
small, isolated fix that upstream could take too.

## Settled decisions

The installation's owner decided these; do not reopen them.

- **Upstream code is the product.** Run upstream services unchanged where
  possible; replace only their hosted dependencies (AWS, Cloudflare,
  FusionAuth, PostHog) behind existing ports, selected by an env var whose
  default keeps upstream behavior. New logic goes in new fork-owned files;
  edits to upstream files stay small and local.
- **Dependencies:** managed PostgreSQL and object storage from the provider,
  a Redis-protocol server (Dragonfly, Valkey as fallback), single-node Apache
  Kafka in KRaft mode (not Redpanda). No OpenSearch, SQS, SNS, DynamoDB, KMS,
  FusionAuth or Stripe: queues and search use PostgreSQL behind the existing
  ports; folder archive extraction is unavailable.
- **Mail:** an external SMTP relay, restricted to the auth service. Never run
  an SMTP server.
- **AI:** the Mistral API only, no local inference.
- **Sign-in:** `services/workspace-auth` (Better Auth), email OTP, invitation
  only. Team administration, invitations and profile settings live there,
  not in `authentication_service`. Never add Google, Microsoft or other
  external sign-in.
- **UI:** keep the upstream views. Employee administration is the self-hosted
  exception: reuse the single company team's roster. Admin and member are
  the two workspace roles. Only admins configure mailbox and calendar
  connections, including their own; do not make
  employees connect their own accounts. Workspace-auth enrolls new employees and
  stores verified EU provider credentials in `workspace_employees`. With the
  [mail component](../../infra/k8s/self-host/mail/README.md) the email service
  creates each employee's IMAP inbox from that saved connection; with the
  [calendar component](../../infra/k8s/self-host/calendar/README.md)
  calendar_service syncs the employee's CalDAV calendars two ways
  ([plan](../design/selfhost-caldav-calendar.md)). Provider mailbox creation
  is not implemented.
  When replacing a dependency, compare the same
  upstream request and expected data, including ordering and access changes.
- **Never hide a missing feature.** Missing backends fail with errors; make
  destinations work rather than hiding them. Deferred work is listed in the
  [pilot gap list](../../infra/k8s/upcloud-workspace/pilot/TODO.md).
- **Grants:** a service login may hold the same database access upstream's
  service has. Narrowing is welcome but not a release gate.
- **Data:** preserve pilot data across upgrades. Qualify a release before
  deploying it; the owner tests the UI.

## Request path

```mermaid
flowchart LR
  B[Browser] --> LB[UpCloud load balancer]
  LB --> GW["workspace-gateway (nginx + web bundle)"]
  GW -->|/auth/| AUTH["workspace-auth (Better Auth)"]
  GW -->|"/dss/* (route-all)"| DSS["workspace-storage (upstream DSS)"]
  GW -->|"rooms, media, discussions"| DOCS[workspace-documents]
  GW -->|/connection-gateway| CG[connection gateway]
  GW -->|/notification/| NS[workspace-notification]
  GW -->|"/agent-harness/, /cognition/, /scheduled-action/"| AG["workspace-agents (upstream agent harness)"]
  AG --> M[(Mistral API)]
  GW -->|/static-file/| SFS["workspace-static-files (upstream SFS)"]
  AG -->|"Chat images as the session owner"| SFS
  GW -->|/email/| MAIL["workspace-email (upstream email service, IMAP only)"]
  GW -->|"/sales/, /offer/ (public)"| SALES["workspace-sales (quotes, stock, prices)"]
  SALES --> PG
  SALES -->|deals, messages| DSS
  SALES -->|mails| MAIL
  SALES -->|"labels, payments"| PAY((DHL, Mollie, Stripe))
  AG -->|macro.sales| SALES
  MAIL --> PG & OBJ
  MAIL -->|IMAP, SMTP| PROV((EU mail providers))
  GW -->|"/unfurl/, /image-proxy/"| PRE["workspace-unfurl, workspace-image-proxy"]
  SFS --> PG & OBJ
  PRE -->|public addresses only| NET((Internet))
  DSS --> PG[("MacroDB: UpCloud PostgreSQL")]
  DSS --> OBJ[(UpCloud object storage)]
  DSS --> K[(Kafka)] & R[(Dragonfly)]
  AUTH --> PG
```

- **Gateway** (`infra/k8s/self-host/web/default.conf` plus components):
  checks employee sessions with `workspace-auth` and forwards only the
  checked cookie and allowed headers. Guest calls and public forms have
  separate admission rules. Unclaimed `/dss` routes go to DSS
  ([route-all](../../infra/k8s/self-host/storage-api/route-all/README.md)).
- **Auth**: `workspace-auth` issues the HS256 `macro-access-token` cookie that
  upstream's validator reads (`crates/platform/auth/macro_auth/src/middleware/decode_jwt.rs`).
  Set the Rust `JWT_SECRET_KEY` to `WORKSPACE_JWT_SECRET`, `AUDIENCE` to
  `WORKSPACE_JWT_AUDIENCE` and `ISSUER` to the workspace origin.
- **Storage**: upstream `document_storage_service` with PostgreSQL search
  and queue (`crates/pg_queue`, `DSS_QUEUE_BACKEND=postgres`) and
  versioned object buckets.
- **Rooms**: `services/workspace-documents` replaces upstream's Cloudflare
  sync service (Loro rooms in PostgreSQL) and serves the seven sync
  operations DSS calls on a private listener.
- **Calls**: DSS owns admission and call records; the
  [meetings profile](../../infra/k8s/self-host/meetings/README.md) runs
  LiveKit. Recording, Voxtral transcription and Mistral summaries are separate
  opt-ins.
- **Agent**: the [agents component](../../infra/k8s/self-host/agents/README.md)
  runs upstream `agent_harness_service` with `MODEL_PROVIDERS=mistral`; owners
  and admins choose the allowed models and their reasoning effort for the
  Macro agent and chats and for routines in Settings → AI models.
- **Sales**: [`workspace-sales`](../../infra/k8s/self-host/sales/README.md) is
  fork-owned: quotes that customers sign online, orders, stock, devices and a
  revenue forecast. It keeps its own permissions, which team admins do not get
  by role, and prices quotes with the code the browser uses. Results reach the
  rest of Macro as retried tasks. Customer emails use one selected inbox,
  subject to the acting employee's Mail access. For emailed quotes, Sales
  checks the send attempt through DSS before moving the deal or planning
  reminders. Agents use `macro.sales` in code mode, and scripts a person's API
  key on `/sales`, to read and to draft; sending, shipping and settings need a
  person.
- **Files and previews**: upstream `static_file_service` with
  `STATIC_FILE_METADATA_BACKEND=postgres`; `unfurl_service` and
  `image_proxy_service` fetch public addresses only.
- **Database**: MacroDB is upstream's schema
  (`crates/macro_db/macro_db_client/migrations`). Each service has its own non-owner
  login; grants live next to each component as `grants.sql`.

## Upstream service startup needs

Facts from the code that shape every new component:

- **`ENVIRONMENT=prod`** for employees. Local mode changes the login cookie,
  permits HTTP webhooks and changes feature checks. Use
  `MACRO_SECRETS_DIRECTORY` for secret references and override service URLs
  rather than relying on hosted defaults (`crates/macro_service_urls`).
- **Redis** must answer at startup. Services use streams with consumer groups,
  Lua (`EVAL`, including `TIME`) and counters; no RedisJSON or RediSearch.
- **Kafka** must be reachable at startup and its topics must exist:
  ungrouped consumers fetch metadata synchronously. Topic names are in
  `crates/macro_event_topics`. Kafka carries live Soup updates, activity,
  notifications and search events; CRUD commits without it.
- **AWS clients** are built at startup without network calls. Set dummy
  static credentials, a region, `AWS_EC2_METADATA_DISABLED=true` and
  `AWS_ENDPOINT_URL_S3`; point the generic `AWS_ENDPOINT_URL` at a closed
  local port so stray SQS, SNS, DynamoDB or KMS calls fail fast.
- **Required settings** (`services/document_storage_service/src/config.rs`):
  third-party keys are mandatory but accept placeholders;
  `CAL_EVENT_TYPE_CONTENT_NAMES_KEY` must be valid JSON such as `{}`.
  `MACRO_API_TOKEN_ISSUER` and `MACRO_API_TOKEN_PUBLIC_KEY` need a valid RSA
  PEM. `tooling/xtask/crates/xtask_local/src/local/local_env.rs` has a full
  stub set.

## Boundaries for future changes

| Area | Keep the upstream contract | Keep the private implementation separate |
| --- | --- | --- |
| Identity and admission | Entity access, membership and per-entity permissions | The gateway and `workspace-auth` verify sessions. Do not copy entity rules into the gateway or rely on a UI flag to grant access. |
| Documents and files | Document IDs, Loro and Bebop, editor and download contracts | `workspace-documents` owns rooms; DSS owns publishing, file access and task metadata. A stored S3 version must never fall back to the latest bytes. |
| Search, CRM and tasks | Request and response types, domain writes | PostgreSQL replaces OpenSearch only for the [documented sources](../../crates/search/search_service/SELF_HOST_SEARCH.md). |
| Chat and delivery | Channel membership, event payloads, recipient policy | Redis registration, private Kafka and the PostgreSQL queue are selected at startup; hosted behavior stays the default. |
| Calls and AI | Call admission, call records, in-process agent sessions | Provider credentials and model policy live in the installation. Capture consent, retention and outbound speech are separate settings. |
| Web settings | Shared views and gates | Pin unsupported hosted options in `.env.selfhost`. Enable workspace flags only when a matched backend and gateway route are installed. |

`workspace-documents` still serves the Loro room protocol, folder rename and
restore, legacy file, media and discussion routes, and room text projection.
Do not send new non-room features to it. Retire one of its routes only after
checking the effective overlay and moving its callers, and move a shared
write together with its rules (folder restore's parent rule, filing's
inherited grants, discussions with their subscription).

Review the fork delta against the upstream commit it contains with
`git diff --name-status <pinned-upstream> HEAD`, and the release delta against
the last deployed commit separately.

## Where things live

| What | Where |
| --- | --- |
| Base manifests and components | [`infra/k8s/self-host/`](../../infra/k8s/self-host/README.md) |
| The pilot installation and its gaps | [`infra/k8s/upcloud-workspace/pilot/`](../../infra/k8s/upcloud-workspace/pilot/README.md) |
| What is deployed | ConfigMap `pilot-release-overlay` in the cluster |
| Release steps | [Self-hosted release guide](../guides/self-hosted-release.md) |
| Upstream sync | [`infra/k8s/self-host/upgrade/`](../../infra/k8s/self-host/upgrade/README.md) |
| Web self-host mode | [`docs/agent-guide/self-hosted.md`](../agent-guide/self-hosted.md), `apps/web/.env.selfhost` |
