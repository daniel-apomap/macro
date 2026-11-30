# Self-hosted fork

This fork runs Macro on a company's own Kubernetes cluster with no AWS or
hosted SaaS, and keeps merging upstream. Every fork change should either
replace a hosted dependency or be a small, isolated fix that upstream could
take too.

## Rules of thumb

- **Upstream code is the product.** Run upstream services unchanged where
  possible; replace only their *dependencies* (AWS, Cloudflare, FusionAuth,
  PostHog) behind existing ports, selected by an env var whose default keeps
  upstream behavior.
- **New logic goes in new fork-owned files** (crates, components, services).
  Edits to upstream files stay small and local, so syncs rarely conflict.
- **Never hide a missing feature.** Missing backends fail with errors; the
  deferred list is `infra/k8s/upcloud-workspace/pilot/TODO.md`.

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
  DSS --> PG[("MacroDB: UpCloud PostgreSQL")]
  DSS --> OBJ[(UpCloud object storage)]
  DSS --> K[(Kafka)] & R[(Dragonfly)]
  AUTH --> PG
```

- **Gateway** (`infra/k8s/self-host/web/default.conf` plus components):
  checks the session with `workspace-auth` before any `/dss` request, forwards
  only the checked cookie and an allowlist of headers, and sends everything
  unclaimed to DSS
  ([route-all](../../infra/k8s/self-host/storage-api/route-all/README.md)).
- **Auth**: `services/workspace-auth` (Node, Better Auth, email OTP) replaces
  FusionAuth and `authentication_service`; it also owns team admin,
  invitations and the admin Features page API.
- **Storage**: upstream `document_storage_service` with self-host adapters:
  PostgreSQL search, PostgreSQL bulk uploads, PostgreSQL queue
  (`crates/pg_queue`, `DSS_QUEUE_BACKEND=postgres`), versioned UpCloud buckets.
- **Rooms**: `services/workspace-documents` replaces upstream's Cloudflare
  sync service (Loro editor rooms) and hosts a few private routes.
- **Database**: MacroDB is upstream's PostgreSQL schema
  (`crates/macro_db_client/migrations`). Each service has its own non-owner
  login; grants live next to each component as `grants.sql`.

## Where things live

| What | Where |
| --- | --- |
| Base manifests and components | `infra/k8s/self-host/` (one README per component) |
| The pilot installation, live state, deferred work | `infra/k8s/upcloud-workspace/pilot/` (`HANDOFF.md`, `TODO.md`) |
| Release steps | [Self-hosted release guide](../guides/self-hosted-release.md) |
| Upstream sync | `infra/k8s/self-host/upgrade/` (`sync-upstream.sh`, `preflight.py`) |
| Web self-host mode | `docs/agent-guide/self-hosted.md`, `apps/web/.env.selfhost` |
