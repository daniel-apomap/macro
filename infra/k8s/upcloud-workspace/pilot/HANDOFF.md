# Web pilot engineering handoff, 2026-12-12

Resume on **`selfhost/pilot-local`**. This is a release candidate,
not the running installation. The next job is to qualify the recovered
changes, finish the outstanding mail work below, integrate any newer
upstream changes and prepare the pilot rollout. Do not start a fresh fork
or install a second copy of the platform.

**Later checkpoints.** The recovery references and work list below describe
the original handoff. Check [TODO.md](TODO.md) and the current branch before
starting. `8ed6f51343f` includes strict model routing, snapshot cleanup and
offboarding changes. Later commits add [mail search](../../../../crates/search/search_service/SELF_HOST_SEARCH.md),
[CRM consent editing](../../self-host/storage-api/data-workflows/crm-email-workers/README.md),
[isolated homepage enrichment](../../self-host/mail/crm-enrichment/README.md)
and release checks. These are source changes, not a deployment. The fork's
`origin/selfhost/pilot-local` now contains the recovered history through
`6294845f311` and may have newer commits. Fetch the candidate branch as
well as the release baseline on a fresh builder. Check ancestry below.

## 1. Recover the right source first

| Reference | Meaning at handoff |
| --- | --- |
| `origin/fully-self-hosted-macro` at `4fac2fdd93947b65fa1b372dfc0325495768acb1` | Published fork baseline. Not proof of the deployed version. The local branch with the same name can be far behind the remote. |
| `upstream/main` at `8d27174a725df4d697d1ea607f7533f270637d39` | Public upstream already in that baseline. No separate upstream merge needed at this snapshot. |
| `selfhost/pilot-local` at `46acc7285a0` | Recovered 71-file checkpoint in seven commits on the actual fork history. |
| `5c172ba1b9259d1381cedffed02e9589b800ceb7` | Last implementation commit before this handoff. Includes the remaining German catalog. Its Git tree is `a9a03f63fcde01a17597b7c7ff5a7c5a9cc8af8b`. Look for later documentation commits too. |
| `selfhost/pilot-candidate` at `84a739d81fd` and `selfhost/pilot-integration` at `c9f03197721` | Older shallow checkpoints. Both have tree `fab74a95150e06561103dbb4afac388da2d3ce48`, identical to `46acc7285a0`. Do not merge these again. Neither contains the final German supplement. |

The candidate was recovered by taking the exact changed paths between
the published fork and the shallow checkpoint on a new branch at the fork
tip. The old checkpoint lacked its parents. The new history matters:
`preflight.py` and `rehearse.py` require a real common ancestor. No shared
branch was rewritten. No candidate images were published or deployed as part
of this recovery. The four interrupted workstreams (German, search, CRM,
aliases) left no outstanding patches to merge at shutdown. Only the German
workstream was subsequently completed here. Do not wait for background
workers, expect a private build cache or assume a previous temporary
database, kubeconfig or tool installation survived a machine change.

Run these **read-only** checks in the attached worktree before editing.
Inspect remote names first; do not paste URLs containing credentials:

```sh
git --no-optional-locks status -sb
git remote
git log --oneline 4fac2fdd939..HEAD
git merge-base --is-ancestor 5c172ba1b92 HEAD
git merge-base --is-ancestor 4fac2fdd939 HEAD
git merge-base HEAD 8d27174a725
git diff --shortstat 4fac2fdd939 5c172ba1b92
git diff --check 4fac2fdd939 HEAD
```

Expect 96 files, 2,486 insertions and 256 deletions **through `5c172ba1b92`**.
For a shallow checkout, fetch enough history from the fork to reach the
common base. If the tip is present but its parents are absent, do not
silence the ancestry checks, use `--allow-unrelated-histories`, or publish
the shallow snapshot as a replacement branch. Fetch missing history from
the checkout that has the commits. Preserve any concurrent local edits.
Do not delete branches, stash changes, commit LFS fixtures or normalize
line endings across the repo.

## 2. Scope and decisions

- The target is a small, single-company **web** installation. Prefer fewer
  processes, the upstream UI, the existing service contracts and short
  composition points. Move private implementations out of large upstream
  files. Keep upstream defaults intact when the private profile is absent.
  Review the remaining initialization and provider branches in DSS, the
  harness and mail. The extraction in this candidate is partial.
- Managed UpCloud Kubernetes, PostgreSQL, object storage and registry are
  intentional. The external mail and CalDAV providers and Mistral inference
  are intentional too. This is not an air-gapped installation. Do not
  introduce OpenSearch, hosted queues, a local model stack, a second identity
  provider or an additional inference provider to close feature gaps.
  Use the existing PostgreSQL adapters, Kafka, Dragonfly and Better Auth.
- Keep GitHub Actions disabled. Upstream sync is manual, not a deployment
  job. Fetch only the fork release and candidate branches and upstream `main`.
  Do not prune shared branches or delete upstream workflows. Never push to
  `upstream` or the worktree's `local` backlink.
- Preserve existing employee data, credentials, object versions and queues.
  Do not reset the pilot or run the replacement-install procedure.
  Keep the web pilot separate from production hardening. The operator owns
  UI acceptance. No broad automated browser tour is requested. Calendar
  invitations/booking, recording/transcription/summaries and AI edits in
  documents, Canvas and spreadsheets were reported working. Investigate a
  specific regression if found, not a full requalification of every screen.
- Native desktop/mobile sign-in, public OAuth MCP, Passwords, general
  monitoring/HA work and hosted coding environments are deferred. Existing
  personal API-key support is distinct from OAuth. Mistral documents an
  [image generation tool](https://docs.mistral.ai/studio/agents/agent-tools/image-generation)
  that involves another provider. Leave it off without a separate decision.

Read [architecture](../../../../docs/architecture/self-hosted.md),
[release procedure](../../../../docs/guides/self-hosted-release.md),
[upgrade checks](../../self-host/upgrade/README.md), [installation](README.md)
and [ongoing gaps](TODO.md). Follow `CODING.md`, the root and relevant
subtree `AGENTS.md` files, and the repository review and privacy rules.

## 3. What is already in the candidate

These are source changes, not claims about running pods. Review with
`git show <commit>` rather than repeating the implementation.

| Commit | Change and files to inspect | Remaining qualification |
| --- | --- | --- |
| `5708c1335d2`, `5c172ba1b92` | German strings live in `apps/web/src/lib/i18n/fork-de/`, registered in `index.ts`. Existing upstream German wins per message. The final change filled 486 missing keys and recorded English source strings for `de` only. | Keep catalog changes separate. After upstream merges, remove duplicate supplements and translate new/stale keys before accepting `de`. The coverage check cannot find untranslated hard-coded JSX. |
| `f2e0cb1a825` | `auth/core/email-code.ts` requires exactly eight alphanumeric characters in self-host mode. `create-app-auth-context.ts` reloads workspace flags after OTP. `workspace-features/startup.ts` resets previous overrides and ignores late responses. `lib/queries/team/invites.ts` invalidates pending invites on a failed send or resend. `HomeList.tsx` shows hover, busy and disabled retry states. `web/documents.yaml` sets Lexical memory request/limit to 256/768 MiB. | The original Home report was lack of visible feedback, not proof of a lost click. Check one failed refresh and one retry, not a whole-app walkthrough. Confirm the employee creation path refreshes pending invites too. The resource limit does not explain retained memory. |
| `3f12a62dfb8` | Operator `offboard` in `services/workspace-auth/{main,profile,offboard-rtc}.mjs` verifies the primary human binding, commits the address block first, then removes Better Auth login/sessions, personal keys, standalone meeting links and active RTC participation. Added Node dependency, fixtures and LiveKit policy. | Test retry after partial failure, wrong subject, missing participant, other attendees and channel links. An issued RTC token is not retroactively invalidated. Team removal is not offboarding. See the operator caveat below. |
| `8717c77cabe` | `services/agent_harness_service/src/workspace.rs` selects workspace model policy, supplies event-routine and suggestion flags, and routes upstream session notifications through the in-app database, gateway and Kafka. `lib.rs` and `scheduling.rs` select these adapters. | Verify actual event consumption, not just flags. Check owner access and retries, suggestion model routing, finished/input-needed audience, mutes and duplicate suppression. Classifier conditions are separate. Starter templates need a web build switch. |
| `5a42fc6269d` | `services/document_storage_service/src/workspace.rs` isolates private upload and task composition. `outbound/workspace_tasks.rs` requests Mistral embeddings, validates results, pads 1,024 to 1,536 dimensions and ranks by the best field before the existing duplicate judge. `agents/storage.yaml` supplies `DSS_TASK_EMBEDDING_KEY`. | Verify the existing corpus is empty or exclusively compatible before enabling. Padding preserves cosine distance within one model, not comparability across models. There is no model identifier on stored rows. Do not mix, delete or blindly backfill old embeddings. Verify the task trigger, visibility, dismissed pairs and judge with real service roles. |
| `3dd8b6f66d4` | `services/email_service/src/selfhost/contacts.rs` embeds upstream contacts and outbox workers in `pubsub_workers`, with PostgreSQL list-aware writes. `agents/mail` enables `WORKSPACE_DRAFT_REPLY` and the internal writer on port 8101. The upstream mail service checks the thread and saves a draft. | Roll out workers before the API. Check backlog, dead letters, address suggestions and outbox invalidations. Old events may not reconstruct list membership. A draft must not send mail. Verify a second employee cannot draft against a private thread. |
| `46acc7285a0` | `infra/k8s/self-host/upgrade/` adds task-writer grant probes, source/render network checks, German comparison and `pilot.py`. Web flag parsing rejects unsupported declarations. Sync checks web changes. | Run the Linux rehearsal on the actual candidate and the rendered overlay. Static network checks are intentionally limited. They do not prove live connectivity, database rights or service readiness. |

**Operator caveat:** the job labelled `app: workspace-offboard` now has
mail, database and LiveKit policy changes. Mail disconnect runs independently
after the block commits. Verify DNS, the effective network policies and the
operator-only database privileges before relying on immediate cleanup. Test
retry and the mail API's periodic blocked-user sweep. Never put operator DB
or LiveKit admin credentials on the serving auth Deployment. See
[operator steps](../../self-host/README.md#members) and
[auth grants](../../../../services/workspace-auth/README.md).

## 4. Original work list and acceptance criteria

The initial gaps below describe the recovery checkpoint. For current
implementation status use [the pilot backlog](TODO.md). Retain the checks
below for release qualification, not as instructions to repeat completed work.

### A. Global and agent mail search

The recovery checkpoint lacked a PostgreSQL email result source.
`email_search_event` is retained in `workspace_queue` without a search
consumer. The new contacts worker does not process it. Upstream's
`search_processing_service` targets OpenSearch, which is not the pilot backend.

1. Start with [the PostgreSQL contract](../../../../crates/search/search_service/SELF_HOST_SEARCH.md)
   and `crates/search/search_service/AGENTS.md`. Under
   `crates/search/search_service/inbound/src/`, trace
   `api/search/simple/simple_unified/postgres.rs` (`search_query`, `search`,
   `search_unified`), `domain/postgres.rs` (`Kind`, `ItemDetails`, `SearchQuery`,
   `Starts`, `Bounds`, `Position`, `PostgresSearch`), `outbound/postgres.rs`
   and its `messages.rs` sibling, and `postgres/response.rs` under the unified
   route. Use `crates/search/search_types/src/email.rs` for the upstream shape.
   The mapper currently rejects typed email operators. Do not silently drop
   filters and return a broader set of messages.
2. Prefer a bounded read of existing synced PostgreSQL mail for this pilot
   if measured plans permit it. This covers historical mail without replay
   and avoids another service. Compare with a projection only if the
   existing indexes and page budget cannot support it. Use the existing
   authorization source for **link IDs**, including delegated inboxes.
   Recheck permissions on the primary on every page, exclude deleting links
   immediately, preserve label/management restrictions, and do not infer
   access from a thread ID, owner address, CRM membership or an old cursor.
3. Keep the existing lane limits, statement timeout, partial-window
   continuation, stable ordering and sparse pages. Map hits for both normal
   and simple search. Trace the actual agent caller through
   `crates/ai/primitives/agent_tools/src/search/`, the search client and
   `services/agent_harness_service/src/lib.rs`. A separate email-only path
   may need the same adapter. Verify that snippets, highlights and simple
   results cannot expose sign-in codes to programs. Inspect
   `services/document_storage_service/src/api.rs` and
   `services/email_service/src/api.rs` (`hide_sign_in_emails_from_programs`).
4. With two synthetic users, check old mail, a newly synced message,
   subject/body matches, deleted mail, shared access, revocation between
   pages, disconnect, stale cursors and agent calls. Measure the SQL with
   `EXPLAIN (ANALYZE, BUFFERS)` on realistic local data. Review SQLx cache
   and role grants. Keep the hosted backend unchanged.
5. **Do not purge, acknowledge or disable search events yet.** If direct
   reads win, identify every event producer and other consumer before
   suppressing redundant future work in the private profile. Specify how
   preserved backlog is reconciled, what rollback needs and how to bound
   growth. If a projection wins, make replay and deletes idempotent and
   prove old and new messages are discoverable before acknowledging work.

### B. CRM correspondence and company enrichment

Separate permission to view CRM from permission to contribute mailbox data.
The contacts queue alone does not provide either. Do not default employees
into sharing their mail.

- Trace the existing company and contact correspondence readers and the
  CRM screens before building a new endpoint. Start at
  `crates/databases/crm/inbound/src/axum_router.rs`, the core service,
  `apps/web/src/features/crm/views/email-privacy.tsx` and
  `apps/web/src/lib/service-clients/service-storage/crm-email-policy.ts`.
  The contact `/emails` resource is not by itself proof of a message history.
  Inspect both the checked gateway routes and the route-all fallback.
- The [current CRM policy component](../../self-host/storage-api/data-workflows/crm-email-policy/README.md)
  sets `DSS_WORKSPACE_EMAIL_POLICY=true`. DSS calls
  `with_email_policy_withdrawal_only()` in `server.rs`. The hosted branch
  uses a remote rollout gate. Merely unsetting the private switch or enabling
  `VITE_ENABLE_CRM_SELECTIVE_EMAIL_CONTRIBUTION` is insufficient.
  Design an explicit opt-in for installations with workers. Preserve the
  withdrawal-only profile for installations without them. Keep the domain's
  live membership, consent tokens, conflicts, exclusions, history and
  withdrawal semantics. Check which validate, preview, revision and cancel
  operations the upstream UI calls. Admit only required method/path pairs.
  Extend `storage-api/route-all/test_gateway.py`, including denials for
  version aliases, wrong methods and signed-out calls.
- `services/email_service/src/bin/pubsub_workers/pubsub_workers.rs`
  already starts policy reconciliation, preview and enrichment loops.
  Trace `outbound/crm_population.rs`, the IMAP projection, the backfill
  and CRM population queues independently. `mail/email.yaml` sets
  `CRM_CLEANUP_QUEUE_WORKERS=0`; `config.rs` defaults CRM population to
  two workers. Check the actual producer and consumer paths, grants and
  Redis operations before changing concurrency. The population pool is
  separate from the documented shared/backfill/engine/queue budget.
  Recalculate pool maxima and rollout overlap before adding replicas.
- For enrichment, reuse `crm_outbound::unfurl_resolver` and the
  `unfurl_core::ports::UnfurlService` contract. The original mail worker
  constructed a direct `ReqwestUnfurlFetcher`, but did not have general
  internet egress. Prefer a private adapter to the existing isolated
  `workspace-unfurl` service over opening the mailbox worker to the internet.
  Check `services/email_service/src/composition/workers.rs`, the label-write
  simulator's concrete constructor, `service_urls::UnfurlServiceUrl`,
  the [link preview component](../../self-host/link-previews/README.md)
  and its network policy. Permit only the intended caller and service port
  in both directions. Keep redirect/DNS/private-address protection and
  bounded timeouts. Review URL logging before passing mail-derived domains.
  Send no address, message, cookie, secret or private CRM content.
- Exercise explicit opt-in, no consent, excluded domains/threads, revocation,
  team removal, historical import, retry and failed homepage fetch. Check
  that personal mail does not become team-visible through search or agents.

### C. Verified IMAP send-as aliases

Primary inbox sending already exists. The unresolved part is trusted alias
discovery and enforcement through delivery, not a free-form From field.
IMAP and SMTP alone do not prove ownership of an alias.

- Decide which provider API or operator-approved source is authoritative.
  Bind each verified alias to a specific active mailbox, not to an arbitrary
  string supplied by the browser or a model. Do not provision external
  provider mailboxes as a side effect of employee creation. Provisioning
  is separate, not an upstream IMAP feature.
- Follow `crates/email/email/core/src/service/{sending_inbox,user,senders,draft}.rs`
  and the `EmailSenderProvider` port. `inbox_with_alias` filters to Gmail,
  mailbox-framework sender listing returns only the primary address, and
  `resolve_sender` requires a verified identity. Inspect the Gmail provider
  wiring in the mail API, DSS, harness and cognition server. Do not replace
  the Gmail default for hosted installs.
- Trace saved drafts and scheduled delivery into the IMAP SMTP envelope,
  From header and Sent copy. Test an approved alias, unknown/revoked alias,
  conflicting inboxes, a delegated inbox, a different employee, revocation
  after scheduling and retries. Never silently substitute the primary
  address after an explicit alias fails. Verify a retry sends at most once.

### D. Remaining product decisions and maintenance

1. Ask which directory owns employees, stable subject IDs, active state
   and roles. Prefer a dry-run reconciliation before any write. Never
   match accounts by email alone or remove accounts on a partial fetch.
   Ask whether team administration means more controls for the existing
   company team or multiple teams. The single-team bootstrap is intentional;
   do not relax it to guess the requirement.
2. `crates/ai/primitives/agent_loop/src/model/strict_routing.rs` previously
   filtered out blank `MODEL_PROVIDERS` before validation. Only an **unset**
   value should choose hosted behavior. Check `self_hosted.rs`,
   `ModelRouter::try_from_env` and the shared environment reader. Add
   unset, empty, whitespace, unsupported and valid-provider cases.
3. Reproduce Lexical retention with a synthetic bulk import under the new
   limit. Inspect `services/lexical_service`, document/DOM lifetime and
   concurrency. Distinguish retained objects from transient peaks and
   watch OOM restarts. Do not claim a leak fix from the manifest alone.
4. Extend the release checks as new paths ship. `pilot_flags` looks for
   Deployment names and a few explicit environment entries, not replicas,
   image digests, readiness or all `envFrom` values. A scaled-to-zero
   Deployment can still pass. `check_network.py` checks explicit app/port
   pairs, not all peers, actual endpoint selection or the running CNI.
   Test the effective render, including missing paths and wrong selectors.

## 5. Rebuild and qualify without relying on runner state

**Qualification is incomplete.** The handoff commit body records the
checks actually run. Retrieve it with:

```sh
git log -1 --format=%B -- infra/k8s/upcloud-workspace/pilot/HANDOFF.md
```

On Windows, the normal web test configuration hit `EMFILE` while scanning
workspace tsconfigs. To isolate catalog and session behavior, run Vitest
from `apps/web` with a temporary `.mjs` configuration outside the checkout
and `node ../../node_modules/vitest/vitest.mjs run --config <path>`.
This narrower command does **not** substitute for the normal project suite:

```js
export default {
  resolve: { tsconfigPaths: true, conditions: ["browser", "development"] },
  test: {
    environment: "jsdom",
    maxWorkers: 1,
    fileParallelism: false,
    include: [
      "src/lib/i18n/*.test.ts",
      "src/features/auth/core/post-auth-target.test.ts",
      "src/features/workspace-features/startup.test.ts",
    ],
  },
};
```

`just check` and `just pr-privacy` encountered Windows paths interpreted
by Bash, and the disposable PostgreSQL tests use Unix sockets and
`os.geteuid()`. Use Linux for those gates rather than skipping them or
changing the checks to pass locally. Treat an interrupted `cargo check`
or a successful schema install as no evidence of a service build.

Prefer a trusted Linux build environment for the full check. Use the
repository toolchain: Rust 1.94.0, Node 24 (auth needs at least 24.22.3),
Bun 1.4.5, Python 3.11+ with PyYAML, Git 2.38+, `just` 1.43+, PostgreSQL 18
with pgvector and `pg_stat_statements`, SQLx CLI 0.8.6, kubectl/Kustomize
and Nginx. Use the normal Cargo target and shared caches. Run PostgreSQL
as a non-root user. A Windows checkout with CRLF is not a release archive.

From the repo root, on a clean candidate, start with this **source**
comparison. These are baseline constants for reproduction, not live pins:

```sh
BASE=4fac2fdd93947b65fa1b372dfc0325495768acb1
TARGET=8d27174a725df4d697d1ea607f7533f270637d39
CHECKS=infra/k8s/self-host/upgrade
python3 "$CHECKS/preflight.py" "$TARGET" --release "$BASE" --candidate HEAD
python3 "$CHECKS/check_translations.py" "$BASE" HEAD
python3 infra/k8s/self-host/web/selfhost-flags.py --check
python3 -m unittest discover -s infra/k8s/self-host/web -p test_selfhost_flags.py
python3 -m unittest discover -s "$CHECKS"
python3 "$CHECKS/pilot.py" --release "$BASE" --upstream "$TARGET"
```

For the historic regression, `check_network.py --candidate f854aa2396f`
should flag missing ingress and egress for both mail pods to static files
on TCP 8080. `4fac2fdd939` should pass without `--drafts`; this candidate
should pass **with** `--drafts`. `rehearse.py` with `--task-writers`,
`--seed "$CHECKS/seed.sql"` and `--probe "$CHECKS/probe.sql"` should
distinguish the old missing task grants from the corrected version. It
creates its own disposable cluster, compares an upgraded copy to a fresh
install and fires the task binding trigger as storage, agents, mail and
documents. It is not a production migration or an auth database test.

Run the normal service checks separately. Supply disposable test URLs
outside the repo. Use different databases for MacroDB and auth tests.
Never export credentials into a tracked file. Use the service guides for
Redis and additional test dependencies.

```sh
bun install --frozen-lockfile
( \cd apps/web && bun run i18n:status && bun run check )
( \cd apps/web && bun run test -- src/lib/i18n/ src/features/auth/ src/features/workspace-features/ src/features/routines/ src/features/routine-suggestions/ )
( \cd services/workspace-auth && npm ci && npm test )
SQLX_OFFLINE=true cargo check --locked -p agent_harness_service -p email_service -p document_storage_service
unset SQLX_OFFLINE
cargo test -p email_service --lib selfhost
cargo test -p email_service --lib outbound::draft_reply::test
cargo test -p document_storage_service --lib private_task_vectors_keep_cosine_geometry_and_reject_invalid_responses
cargo test -p agent_harness_service
cargo test -p search_service_core -p search_service_inbound -p search_service_outbound
cargo fmt --all -- --check
cargo x deps --check
CHECK_BASE="$BASE" just check
just pr-privacy
```

Run the full relevant suites, review SQL plans and migration safety, and
audit the final diff before publication. Do not assume interrupted builds
passed. Do not enable Actions to get around a local check failure.

## 6. Upstream and rollout sequence

1. Recheck `git ls-remote --heads upstream main` and the fork release ref.
   If upstream advanced, use the [manual sync procedure](../../self-host/upgrade/README.md)
   on the **completed feature branch**, not an old local release branch.
   Review caller and schema changes even if the merge is clean. In
   particular check hard-coded calendar provider lists, new web flags,
   translations, SQL roles, worker queues and network peers. Repeat all
   checks against the resulting pinned candidate.
2. Identify the actual pilot cluster and namespace `macro-pilot` through
   the operator's approved access. The earlier cloud runner was outside
   the Kubernetes API allowlist. Check current access first. Do not open
   the firewall, change the registry allowlist or create paid resources
   without approval. Machine access is not authorization for these changes.
3. Read the non-secret `pilot-release-overlay` ConfigMap, running images
   and their source revisions. `pilot-candidate-images` is not proof of
   deployment. Record the previous digests and rollback overlay. Verify a
   usable coordinated backup of both databases and referenced object
   versions. Use the real previous release for final rehearsal.
4. Export `infra/k8s` with LF from the exact candidate into a clean temporary
   directory. Reconstruct the installation overlay there as described in
   [Current release](README.md#current-release). Do not commit installation
   files. Render with `kubectl kustomize`. Verify `agents/mail` and
   `agents/calendar`, the API and worker replica counts, role grants, provider settings,
   service endpoints and the Lexical limit. Run the gateway tests on the
   rendered ConfigMaps, including `mail/test_gateway.py` and
   `storage-api/route-all/test_gateway.py` under `infra/k8s/self-host`.
5. Use a temporary UpCloud VPS for release builds, not a development laptop
   or the coding runner. Confirm the approved lifetime and cleanup before
   provisioning. Build auth, DSS, agent harness, both mail binaries in the
   same mail image, Lexical, unfurl and web from one pinned source revision.
   Follow the release guide. After
   `just build-wasm` in `apps/web`, run from the root:

   ```sh
   python3 "$CHECKS/pilot.py" --release "$RELEASE" --upstream "$TARGET" \
     --render "$RENDER" --bundle
   ```

   The command turns on the matched bundle's mail, calendar, draft reply,
   event routines, starter templates, suggestions and session notification
   settings. Generic `.env.selfhost` defaults alone do not enable them.
   Session notifications are distinct from the separate agent-pings flag.
   The CRM editor flag follows the worker profile and gateway routes in
   the render. Enrichment separately requires the updated unfurl image.
6. Follow [registry publishing](README.md#release-images) only after
   authorization. Pin tested digests, not tags. Test the actual published
   images on isolated dependencies with synthetic accounts and a mail sink.
   Verify private service routes, two-user isolation and retries. Keep
   previous digests. Account for the shared database connection budget.
7. Preserve the order in the [release guide](../../../../docs/guides/self-hosted-release.md#deploy):
   inspect migration ledger and grant changes, review `kubectl diff`, apply
   only intended changes, roll out dependencies before the web client,
   inspect rollout/logs and verify signed-out denials. Save the updated
   overlay only after success. No blind SQL replay, database reset or
   rollback by migration reversal. Obtain explicit landing permission
   before updating any shared release branch. Report actual deployed
   digests and remaining gaps separately from source completion.
