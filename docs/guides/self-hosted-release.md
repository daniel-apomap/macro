# Self-hosted release

How to change, build, qualify and ship the self-hosted pilot. Read
[the architecture](../architecture/self-hosted.md) first. Merging upstream
into the fork is in the [upgrade runbook](../../infra/k8s/self-host/upgrade/README.md).

## Change

1. Branch from `fully-self-hosted-macro`, not `main` (`main` mirrors upstream).
2. Prefer a new component under `infra/k8s/self-host/` or a new crate; keep
   upstream edits minimal. Give a component a `README.md` (enable, grants,
   rollback).
3. New tables: `sqlx migrate add` in `crates/macro_db/macro_db_client/migrations`.
   DSS uses route-all's broad `public` grants; grant a new `public` table to
   its login by name in `storage-api/route-all/release-grants.sql`. A component `grants.sql` is only for
   private schemas, functions, the room service login and dedicated logins
   that never got the public bootstrap (notifications, calendar).
4. Gateway changes: extend `storage-api/route-all/test_gateway.py` or the
   component's `test_proxy.py`; run them in a Linux container with Nginx.
5. Put test evidence in the commit message, not in docs.

## Build

For unified workspace admins, migrate through `workspace_admin_handoff` and
rerun `services/workspace-auth/grants.sql`. Roll out auth with the private
agent directory listener and policies before DSS, agents and the web app.
Verify **Mail and calendar** on an admin's own row and the acting user's
profile and teammate search from an agent session.

For the Employees CRM controls, apply the `workspace_invite_crm_access`
migration and rerun `services/workspace-auth/grants.sql` before replacing
auth pods. Finish the auth rollout before enabling the new client: old auth
pods accept invitations with the upstream CRM-on membership default. Pause
invitation acceptance across the transition if there are pending invitations.

For managed employee creation, apply `workspace_managed_employees` and run the
new auth grants before replacing the auth and web images. Use the private
credential Secret and optional provider egress component described in
[workspace auth](../../services/workspace-auth/README.md#invitation-behavior).

For **Offboard employee**, apply `workspace_employee_offboarding` and
`workspace_plus_address_guard`, rerun the auth grants and provision the
[isolated cleanup job](../../infra/k8s/self-host/README.md#members) before
rolling out auth and then web. Never add operator credentials to auth pods.
Qualify sign-in, first membership, CRM denial, duplicate creation, and retry
after a login database failure before promoting the new employee flow.

- Use `nix develop`, or `nvm install && nvm use` for Node 24 LTS. Run
  `CHECK_BASE=<previous-release-commit> just check` so the check covers the
  whole release on a shallow clone.
- Export sources with `git -c core.autocrlf=false archive`; a CRLF checkout
  breaks shell scripts and SQL checksums. Never build from a tree containing
  `.claude/worktrees/`.
- **Web flag policy**: `python3 infra/k8s/self-host/web/selfhost-flags.py --check`.
  Review new or retired upstream flags before building.
- **Storage**: `git -c core.autocrlf=false archive HEAD | docker build -f infra/k8s/self-host/web/storage.Dockerfile -t workspace-storage:<sha> -` (about 40 min cold).
- **Auth**: `git -c core.autocrlf=false archive HEAD:services/workspace-auth | docker build -t workspace-auth:<sha> -`.
- **Sales**: `git -c core.autocrlf=false archive HEAD:services/workspace-sales | docker build -t workspace-sales:<sha> -`. Apply its migrations and rerun its grants first; `macro.sales` for agents also needs a new Agents image. See the [sales component](../../infra/k8s/self-host/sales/README.md).
- **Agents**: `git -c core.autocrlf=false archive HEAD | docker build --build-arg CARGO_BUILD_JOBS=<n> -f infra/k8s/self-host/agents/harness.Dockerfile -t workspace-agents:<sha> -`.
- **Static files, link previews, image proxy**: `git -c core.autocrlf=false archive HEAD | docker build -f infra/k8s/self-host/web/service.Dockerfile --build-arg SERVICE=<static_file_service|unfurl_service|image_proxy_service> -t <workspace-static-files|workspace-unfurl|workspace-image-proxy>:<sha> -`.
- **Calendar**: `git -c core.autocrlf=false archive HEAD | docker build -f infra/k8s/self-host/web/service.Dockerfile --build-arg SERVICE=calendar_service -t workspace-calendar:<sha> -`. Its migrations and grants are in the [calendar component](../../infra/k8s/self-host/calendar/README.md#enable).
- **Room service and Lexical**: `sh infra/k8s/self-host/web/package-documents.sh`.
- **Web**: in a Linux container with `llvm-objcopy`, Rust 1.94, wasm-pack 0.14, just ≥ 1.43
  and bun 1.4.5: `bun install --frozen-lockfile`, then in `apps/web`
  `just build-wasm && just bundle selfhost`. Give the build a `git` that
  answers `rev-parse` so the app shows its version. Package `apps/web/dist`
  with `infra/k8s/self-host/web/Dockerfile`, keeping the Dockerfile outside
  the context. Call background assets come from the locked LiveKit
  dependency and `vendor/mediapipe-selfie-segmenter/`; no CDN is needed.
- **Company web pilot:** after `just build-wasm`, replace the generic bundle
  command with the [pilot check](../../infra/k8s/self-host/upgrade/README.md#3-check-the-pilot)
  using `--render` and `--bundle` from the repository root. This sets managed
  mail, CalDAV, draft replies, routine events, templates and suggestions, and
  session notification preferences for the matched installation. The
  [CRM mail worker profile](../../infra/k8s/self-host/storage-api/data-workflows/crm-email-workers/README.md)
  also enables the policy editor. Never retag an earlier build as a later source revision.
- **Transcription**: `git -c core.autocrlf=false archive HEAD:services/transcription_service | docker build --build-arg TRANSCRIPTION_REQUIREMENTS=requirements-selfhost.txt -t workspace-call-transcriber:<sha> -`.

## Publish

Follow the
[pilot registry publishing procedure](../../infra/k8s/upcloud-workspace/pilot/README.md#release-images).

## Qualify

Test the published digests, not a rebuild, on isolated dependencies before
promoting them. A build or signed-out health check is not qualification.

1. Restore a consistent backup of MacroDB, the Better Auth database and the
   referenced object versions into an isolated namespace with staging-only
   credentials and a mail sink. `infra/k8s/self-host/upgrade/verify_media.py`
   compares restored object versions, lengths and SHA-256 with the database.
2. Review migration locks, order and backfills, then migrate the restore as
   in [Deploy](#deploy).
3. Prefer additive changes that let old and new binaries coexist. Otherwise
   plan a write freeze and a final coordinated backup. Reject an upgrade with
   no tested recovery.
4. Test two members through the built app under the production egress
   policy: OTP, edits, share and revoke, search, attachments and each enabled
   optional profile. Restart pods and reopen pre-upgrade data.
5. Fast-forward the release branch to the tested candidate after the merge is
   approved.

Roll back images alone only if the old release passed against the migrated
schema. Otherwise stop writers and restore the coordinated backup; never use
`sqlx migrate revert` as a generic rollback.

## Deploy

1. Kubeconfig: `upctl kubernetes config <cluster-id> --write <file>`.
2. Render the overlay from `pilot-release-overlay` as described in the
   [pilot README](../../infra/k8s/upcloud-workspace/pilot/README.md#current-release)
   and set the tested image digests.
3. `kubectl diff` the render; apply only the objects you meant to change.
4. Migrations, as the database owner from a short-lived pod:
   - On existing installs, first remove the legacy
     [DSS and harness public defaults](../../infra/k8s/self-host/upgrade/README.md#public-runtime-grants).
   - sqlx-cli 0.8.6 `migrate info`, then `migrate run`. Stop on a failed,
     unknown or modified migration; never replay SQL by hand or edit
     `_sqlx_migrations`.
   - If Soup does not use `source_items`,
     [disable its write triggers](../../infra/k8s/self-host/upgrade/README.md#optional-soup-listing-projection).
   - Reapply the changed `grants.sql` files (find the gaps with the
     [grant check](../../infra/k8s/self-host/upgrade/README.md#4-find-missing-database-access)), including the
     [PostgreSQL search grants](../../crates/search/search_service/self_host_search_grants.sql)
     for the storage login, then
     `storage-api/route-all/release-grants.sql` for DSS. Check the upgrade's
     new tables against it: an ungranted table fails only the requests that
     use it.
5. Create or renew the [internal gRPC certificates](../../infra/k8s/self-host/internal-rpc/README.md)
   before rolling out DSS, agents, mail or calendar: they do not start without.
6. Check the [mail connection budget](../../infra/k8s/self-host/mail/README.md#connection-budget)
   before overlapping pods. For [company enrichment](../../infra/k8s/self-host/mail/crm-enrichment/README.md),
   roll out the updated preview service before the mail workers. For policy
   editing, roll out the workers before DSS and the matched browser bundle.
   Watch `kubectl logs` and run signed-out probes (`/dss/*` → 401,
   private paths → 404).
7. Write the changed overlay files back to `pilot-release-overlay`.
