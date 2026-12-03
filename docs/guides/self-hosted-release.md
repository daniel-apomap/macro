# Self-hosted release

How to change, build and ship the self-hosted pilot. Read
[the architecture](../architecture/self-hosted.md) first.

## Change

1. Branch from `fully-self-hosted-macro`, not `main` (`main` mirrors upstream).
2. Prefer a new component under `infra/k8s/self-host/` or a new crate; keep
   upstream edits minimal. Add a `README.md` (enable, grants, rollback).
3. New tables: `sqlx migrate add` in `crates/macro_db_client/migrations`.
   DSS uses route-all's broad `public` grants; grant a new `public` table to
   its login by name after migrating. A component `grants.sql` is only for
   private schemas, functions and the room service login.
4. Gateway changes: extend `storage-api/route-all/test_gateway.py` or the
   component's `test_proxy.py`; run them in a Linux container with nginx.

## Build (Windows laptop or Linux runner)

- Use the repository's `nix develop` shell, or `nvm install && nvm use` at
  the repository root, for Node 24 LTS. Bun remains the package manager;
  the `oxlint` executable in `just check` runs under Node. Before publishing,
  run `CHECK_BASE=<previous-release-commit> just check` so the check covers
  the whole release even if the build host has a shallow clone.
- Export sources with `git -c core.autocrlf=false archive`; plain `git archive`
  on a CRLF checkout breaks shell scripts and SQL checksums.
- Never build from a working tree containing `.claude/worktrees/`.
- **Web flag policy**: run `python3 infra/k8s/self-host/web/selfhost-flags.py --check`.
  Review new or retired upstream flags before building. Do not copy a hosted
  enabled value without checking the private route and service.
- **Storage**: `git -c core.autocrlf=false archive HEAD | docker build -f infra/k8s/self-host/web/storage.Dockerfile -t workspace-storage:<sha> -` (about 40 min cold).
- **Auth**: `git -c core.autocrlf=false archive HEAD:services/workspace-auth | docker build -t workspace-auth:<sha> -`.
- **Agents** (optional harness): `git -c core.autocrlf=false archive HEAD | docker build --build-arg CARGO_BUILD_JOBS=<n> -f infra/k8s/self-host/agents/harness.Dockerfile -t workspace-agents:<sha> -`
  (adds Deno and git; shares the storage build's cargo cache).
- **Static files, link previews, image proxy**: `git -c core.autocrlf=false archive HEAD | docker build -f infra/k8s/self-host/web/service.Dockerfile --build-arg SERVICE=<static_file_service|unfurl_service|image_proxy_service> -t <workspace-static-files|workspace-unfurl|workspace-image-proxy>:<sha> -`.
- **Web**: in a Linux container with Rust 1.94, wasm-pack 0.14, just ≥ 1.43 and
  bun 1.4.5: `bun install --frozen-lockfile`, then in `apps/web`
  `just build-wasm && just bundle selfhost`. Give the build a `git` that
  answers `rev-parse` so the app shows its version. Package `apps/web/dist`
  with `infra/k8s/self-host/web/Dockerfile`, keeping the Dockerfile outside
  the context.
- **Call background assets**: the self-hosted build copies MediaPipe from the
  locked LiveKit dependency and the SelfieSegmenter model from
  `vendor/mediapipe-selfie-segmenter/` into `assets/call-background-*`; the
  build needs no network for them and the browser no CDN.
- **Call processing**: [recording](../../infra/k8s/self-host/meetings/recording/README.md)
  uses the pinned Egress and Redis images and the DSS and web images above.
  Build [transcription](../../infra/k8s/self-host/meetings/transcription/README.md)
  with `git -c core.autocrlf=false archive HEAD:services/transcription | docker build --build-arg TRANSCRIPTION_REQUIREMENTS=requirements-selfhost.txt -t workspace-call-transcriber:<sha> -`.
  Qualify both using generated media. [Summaries](../../infra/k8s/self-host/meetings/summaries/README.md)
  are a separate step after the Mistral-only harness is qualified.

## Publish

The registry (`macro-pilot-managed`) needs a temporary `read,create` user and
an allow-list entry for the publisher's IP, both created with the UpCloud API
(`UPCLOUD_API_TOKEN`) and deleted right after the push. Record the pushed
digests.

## Qualify and promote

Run the [restore and runtime checks](../../infra/k8s/self-host/upgrade/README.md#4-qualify-the-actual-release-before-promoting-it)
on the candidate before promoting it. Test the published image digests on
isolated dependencies. A build or a signed-out health check is not runtime
qualification. If the agents profile is installed, also run the [signed-in
chat check](../../infra/k8s/self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately)
with the candidate web, DSS and harness together. A reply saved by the
harness does not prove that the browser received it. Fast-forward the release
branch to the tested candidate only after the checks pass and the merge is
approved. Deploy the tested digests without rebuilding them.

## Deploy

1. Kubeconfig: `upctl kubernetes config <cluster-id> --write <file>`.
2. The private overlay is the `pilot-release-overlay` ConfigMap. Copy
   `infra/k8s/` to a temp dir with LF endings, write the ConfigMap's files at
   its root, set the image digests, and run `kubectl kustomize`.
3. `kubectl diff` the render; apply only the objects you meant to change.
4. Migrations: first remove the legacy [DSS and harness public defaults](../../infra/k8s/self-host/upgrade/README.md#public-runtime-grants)
   on existing installs. Run sqlx-cli 0.8.6 `migrate info`, then `migrate run`,
   as the database owner from a short-lived pod (the database is private).
   Stop on any checksum mismatch. If Soup does not use `source_items`,
   [disable its write triggers](../../infra/k8s/self-host/upgrade/README.md#optional-soup-listing-projection)
   before applying the changed `grants.sql` files and named grants for new
   objects.
5. Roll out, watch `kubectl logs` for errors, run signed-out probes
   (`/dss/*` → 401, private paths → 404).
6. Write the changed overlay files back to `pilot-release-overlay` and record
   what is live in `pilot/HANDOFF.md`.

## Never

- Paste secrets into chat, commits or argv; read them from env vars or stdin.
- Force-push, deploy, or change production data without the owner's approval.
- Overwrite a database value you have not read first.
