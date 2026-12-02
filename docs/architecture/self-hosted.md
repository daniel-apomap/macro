# Self-hosted fork

This fork runs Macro on a company's own Kubernetes cluster without upstream's
hosted application services. The pilot uses managed PostgreSQL and object
storage, an SMTP relay, and Mistral for enabled AI features. It is not an
offline installation. Every fork change should either
replace a hosted dependency or be a small, isolated fix that upstream could
take too.

## Rules of thumb

- **Upstream code is the product.** Run upstream services unchanged where
  possible; replace only their *dependencies* (AWS, Cloudflare, FusionAuth,
  PostHog) behind existing ports, selected by an env var whose default keeps
  upstream behavior.
- **New logic goes in new fork-owned files** (crates, components, services).
  Edits to upstream files stay small and local, so syncs rarely conflict.
- **Never hide a missing feature.** Missing backends fail with errors. Keep
  deferred work, unsupported workflows and unverified pilot behavior distinct
  in the [pilot gap list](../../infra/k8s/upcloud-workspace/pilot/TODO.md).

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
  checked cookie and allowed headers. Standalone guest calls and the opt-in
  [public form routes](../../infra/k8s/self-host/storage-api/data-workflows/public-forms/)
  have separate admission rules. Unclaimed `/dss` routes use checked sessions
  ([route-all](../../infra/k8s/self-host/storage-api/route-all/README.md)).
- **Calls**: DSS owns admission and call records. The private
  [meetings profile](../../infra/k8s/self-host/meetings/README.md) runs LiveKit.
  Recording, Voxtral speech recognition and Mistral summaries are separate
  opt-ins. The base profile sends neither audio nor transcripts to Mistral.
- **Auth**: `services/workspace-auth` (Node, Better Auth, email OTP) replaces
  FusionAuth and `authentication_service`; it also owns team admin,
  invitations and the admin Features page API.
- **Storage**: upstream `document_storage_service` with self-host adapters:
  PostgreSQL search, PostgreSQL bulk uploads, PostgreSQL queue
  (`crates/pg_queue`, `DSS_QUEUE_BACKEND=postgres`), versioned UpCloud buckets.
- **Files and previews**: upstream `static_file_service` uses MacroDB
  metadata and same-origin uploads and downloads with
  `STATIC_FILE_METADATA_BACKEND=postgres`. Every attachment read checks its
  original parent; only a user's current profile picture is workspace-wide
  ([static-files](../../infra/k8s/self-host/static-files/README.md)).
  `unfurl_service` and `image_proxy_service` fetch public addresses only.
  The gateway does not cache authenticated files or previews
  ([link-previews](../../infra/k8s/self-host/link-previews/README.md)).
- **Rooms**: `services/workspace-documents` replaces upstream's Cloudflare
  sync service (Loro editor rooms) and hosts a few private routes.
- **Agent**: the optional
  [agents component](../../infra/k8s/self-host/agents/README.md) runs
  upstream `agent_harness_service` (chat agent, cognition, routines) with
  `MODEL_PROVIDERS=mistral`: every model call goes to Mistral, an unroutable
  model is an error, and owners and admins choose the allowed models in
  Settings → AI models (`workspace_ai.model_policy`).
- **Database**: MacroDB is upstream's PostgreSQL schema
  (`crates/macro_db_client/migrations`). Each service has its own non-owner
  login; grants live next to each component as `grants.sql`.

## Boundaries for future changes

| Area | Keep the upstream contract | Keep the private implementation separate |
| --- | --- | --- |
| Identity and admission | Entity access receipts, current membership and per-entity permissions | The gateway and `workspace-auth` verify sessions. Do not copy entity rules into the gateway or rely on a UI flag to grant access. |
| Documents and files | Document IDs, Loro and Bebop, existing editor and download contracts | `workspace-documents` owns rooms. DSS owns publishing, file access and task metadata. A shared file URL must still check its parent, and a stored S3 version must never fall back to the latest bytes. |
| Search, CRM and tasks | Existing request and response types, domain writes and current grants | PostgreSQL replaces OpenSearch only for the documented sources. Add an adapter and its restricted-role checks before enabling a new private filter or action. |
| Chat and delivery | Channel membership, event payloads, notification recipient policy | Select Redis registration, private Kafka and the PostgreSQL queue at service startup; keep hosted provider behavior as the default. |
| Calls and AI | Upstream call admission, call records and in-process agent sessions | Keep provider credentials and model policy in the installation. Capture consent, retention and outbound speech are separate settings. |
| Web settings | Shared views and gates | Pin unsupported hosted options in `.env.selfhost`, not in a second UI. Enable workspace flags only when a matched backend and gateway route are installed. |

Two boundaries are intentionally wider than their base profiles. The
[route-all component](../../infra/k8s/self-host/storage-api/route-all/README.md)
uses a compatibility login with DML on existing `public` application objects.
Another service must not inherit that role. The DSS and harness grant files
remove default access to new public objects; future grants name the objects
their service needs. Folder metadata and soft trash go to DSS. The room
service still serves folder rename and restore, legacy file and discussion routes.
Retire a route only after checking the effective overlay and moving its
callers, not by deleting the parallel code during an upstream merge.

Review the fork delta against the upstream commit it contains:
`git diff --name-status <pinned-upstream> HEAD`. Review the release delta
against the last deployed commit separately. The former shows what the fork
must maintain; the latter includes incoming upstream behavior and migrations.

## Fork review at `1274bcdec7`

The deployed fork delta (`1274bcdec7..5d25a96c01`) contains 1,258 paths,
including 137 SQLx cache files and 27 fork migrations. Check generated
workflow and dependency metadata with their generators. Review migrations
as immutable history, not as ordinary code to reformat. The findings below
cover the shared boundaries; they do not qualify every feature combination.

| Area | Finding and maintenance decision |
| --- | --- |
| Gateway, identity and access | Better Auth projects a live session into the upstream auth contract. Preserve that boundary. The gateway must not become a second entity permission engine. `route-all` and the harness still have broad public-schema grants, including defaults for new tables. Measure the live query surface before narrowing them; do not extend those roles to optional services. |
| Editing, Drive and search | `workspace-documents` is still needed for the Loro room protocol, legacy file/media and discussion routes, and room text projection. DSS owns the standard domain APIs, with version-pinned objects and its own PostgreSQL search adapter. Do not send new non-room features to the legacy router. Move any remaining shared write to its upstream domain before removing the old route or role. |
| Chat, notifications and calls | Redis registration and the PostgreSQL queue replace transport dependencies rather than defining new message or notification types. Keep recipient, membership, consent and archive rules in the existing domains. Recording, speech and summary opt-ins have different data and retention boundaries. |
| Agents and optional profiles | Keep chat and routines in the upstream harness. Mistral is a model adapter, while speech is a separate LiveKit worker. Some hosted clients still need unused startup configuration behind the closed network paths. Remove those requirements at their service composition boundaries as they are touched; do not add another agent runner. Keep Passwords, standalone text inference and other uninstalled profiles separate from pilot support claims. |
| Web defaults and releases | The flag catalog and runtime settings already have one reader contract each. The build policy now checks all named remote flags rather than inheriting unnoticed defaults after a sync. Use the same pinned upstream and fork commits for the initial and final migration history checks. The review-only workflow is not a deploy pipeline. |

The cleanup moves canonical folder reads and soft trash to DSS without
changing project permissions. Do not move the remaining duplicate writes
just because their paths match. Folder restore has a different parent rule;
document filing needs one transaction for the move and inherited grants;
discussion writes must move with their subscription. Browser room grants,
revisioned seeds and history forks still belong to the private room service.
Narrowing the grants on existing tables needs a separate inventory of the
enabled routes and background workers.

The workspace GraphQL socket uses the upstream agent log stream. DSS
reuses the log snapshot's primary-backed visibility check before delivering
a batch. The gateway forwards the original session credential. DSS checks
both that credential and the agent session's sharing policy.

The [pilot gap list](../../infra/k8s/upcloud-workspace/pilot/TODO.md) separates
missing features from checks that are still open.

## Where things live

| What | Where |
| --- | --- |
| Base manifests and components | `infra/k8s/self-host/` (one README per component) |
| The pilot installation, live state, deferred work | `infra/k8s/upcloud-workspace/pilot/` (`HANDOFF.md`, `TODO.md`) |
| Release steps | [Self-hosted release guide](../guides/self-hosted-release.md) |
| Upstream sync | `infra/k8s/self-host/upgrade/` (`sync-upstream.sh`, `preflight.py`) |
| Web self-host mode | `docs/agent-guide/self-hosted.md`, `apps/web/.env.selfhost` |
