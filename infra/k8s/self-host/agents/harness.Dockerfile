# syntax=docker/dockerfile:1
# Builds the upstream agent harness service (chat, cognition and routines)
# for the private workspace. Build from the repository root:
#   git -c core.autocrlf=false archive HEAD | docker build --platform linux/amd64 \
#     -f infra/k8s/self-host/agents/harness.Dockerfile -t workspace-agents:<sha> -
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS assets
WORKDIR /app
# Only copy the SDK inputs so Rust-only changes reuse the generated assets.
# Bun needs the root lockfile's patches even for workspaces not copied here.
COPY package.json bun.lock bunfig.toml ./
COPY apps/web/patches/ ./apps/web/patches/
COPY packages/code-mode-sdk/ ./packages/code-mode-sdk/
COPY packages/sdk/ ./packages/sdk/
COPY packages/sdk-docs/ ./packages/sdk-docs/
COPY packages/sdk-mcp/ ./packages/sdk-mcp/
RUN bun install --frozen-lockfile && cd packages/sdk && bun install --frozen-lockfile
# The service embeds these generated files; its build script would otherwise
# need Bun and the JavaScript workspace inside the Rust stage.
RUN bun packages/code-mode-sdk/scripts/generate.ts /code-mode-assets

# The same Deno release as upstream's images. Mirror it and pin the digest you
# verified in the installation's build, as for the other base images.
FROM denoland/deno:2.9.6 AS deno

FROM rust:1.94.0-trixie AS builder
ARG CARGO_BUILD_JOBS
ENV SQLX_OFFLINE=true CODE_MODE_ASSETS_DIR=/code-mode-assets
WORKDIR /app
# rdkafka-sys compiles librdkafka from source.
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY . .
COPY --from=assets /code-mode-assets /code-mode-assets
# Default features only: never `local` or `local_auth`.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
  --mount=type=cache,target=/usr/local/cargo/git/db,sharing=shared \
  --mount=type=cache,target=/app/target,id=rust-target-release,sharing=locked \
  cargo +"$RUST_VERSION" build --locked --release --bin agent_harness_service \
  && strip target/release/agent_harness_service \
  && cp target/release/agent_harness_service /workspace-agents

FROM debian:trixie-slim
# git: the service refuses to start without `git` and `git http-backend`.
# dumb-init: the service spawns Deno and git children; reap them as upstream does.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates dumb-init git \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
# Code mode runs agent programs in Deno; DENO_BINARY points here.
COPY --chmod=755 --from=deno /usr/bin/deno /usr/local/bin/deno
COPY --chmod=755 --from=builder /workspace-agents /usr/local/bin/workspace-agents
USER 1000:1000
ENV PORT=8101 DENO_BINARY=/usr/local/bin/deno
EXPOSE 8101
ENTRYPOINT ["dumb-init", "/usr/local/bin/workspace-agents"]
