# syntax=docker/dockerfile:1
# Builds the ai-editing worker (services/ai_editing_service) for the private
# workspace and runs it on workerd, Cloudflare's open-source Workers runtime,
# with no Cloudflare services. Build from the repository root:
#   git -c core.autocrlf=false archive HEAD | docker build --platform linux/amd64 \
#     -f infra/k8s/self-host/ai-editing/worker.Dockerfile -t workspace-ai-editing:<sha> -
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS bundle
WORKDIR /app
# Only the worker and the workspace packages it imports. Bun needs the root
# lockfile's patches even for workspaces not copied here.
COPY package.json bun.lock bunfig.toml ./
COPY apps/web/patches/ ./apps/web/patches/
COPY packages/collaboration/ ./packages/collaboration/
COPY packages/graphics/ ./packages/graphics/
COPY packages/lexical-core/ ./packages/lexical-core/
COPY packages/loro-mirror/ ./packages/loro-mirror/
COPY packages/observability/ ./packages/observability/
COPY packages/spreadsheet/ ./packages/spreadsheet/
COPY vendor/ironcalc/pkg/ ./vendor/ironcalc/pkg/
COPY services/ai_editing_service/ ./services/ai_editing_service/
RUN bun install --frozen-lockfile
ENV WRANGLER_SEND_METRICS=false
WORKDIR /app/services/ai_editing_service
# The same steps as `just deploy-*`, bundling [env.selfhost] instead of
# uploading it; the bundle's file names carry content hashes, so its module
# list for config.capnp is generated here.
RUN bun scripts/generate-sandbox.ts \
  && bunx wrangler deploy --dry-run --env selfhost --outdir /worker/bundle \
  && rm /worker/bundle/index.js.map /worker/bundle/README.md
COPY infra/k8s/self-host/ai-editing/config.capnp infra/k8s/self-host/ai-editing/bundle-modules.ts /worker/
RUN bun /worker/bundle-modules.ts /worker/bundle /worker/modules.capnp \
  && rm /worker/bundle-modules.ts
# The workerd release wrangler bundled for, so the runtime matches the one
# `wrangler dev` uses. The platform package is the build platform's.
RUN cp /app/node_modules/@cloudflare/workerd-linux-*/bin/workerd /workerd \
  && /workerd --version

# workerd links only glibc (2.35+).
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
# ca-certificates: `trustBrowserCas` in config.capnp verifies against the
# system store; without it every HTTPS fetch (the Mistral API) fails.
# dumb-init runs as PID 1 and forwards the pod's SIGTERM to workerd.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates dumb-init \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --chmod=755 --from=bundle /workerd /usr/local/bin/workerd
COPY --from=bundle /worker/ /worker/
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["dumb-init", "/usr/local/bin/workerd", "serve", "/worker/config.capnp"]
