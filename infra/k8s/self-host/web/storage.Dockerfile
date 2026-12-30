# syntax=docker/dockerfile:1
# Builds the upstream document storage service for the private workspace.
# Build from the repository root:
#   docker build --platform linux/amd64 -f infra/k8s/self-host/web/storage.Dockerfile -t workspace-storage:local .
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

FROM rust:1.94.0-trixie AS builder
ARG CARGO_BUILD_JOBS
ENV SQLX_OFFLINE=true CODE_MODE_ASSETS_DIR=/code-mode-assets
WORKDIR /app
# rdkafka-sys compiles librdkafka from source.
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY . .
COPY --from=assets /code-mode-assets /code-mode-assets
# Use the preinstalled native toolchain rather than installing the repository's
# mobile and Wasm targets for this build.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
  --mount=type=cache,target=/usr/local/cargo/git/db,sharing=shared \
  --mount=type=cache,target=/app/target,id=rust-target-release,sharing=locked \
  cargo +"$RUST_VERSION" build --locked --release --bin document_storage_service \
  && strip target/release/document_storage_service \
  && cp target/release/document_storage_service /workspace-storage

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --chmod=755 --from=builder /workspace-storage /usr/local/bin/workspace-storage
USER 1000:1000
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/workspace-storage"]
