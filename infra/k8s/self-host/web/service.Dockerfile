# syntax=docker/dockerfile:1
# Builds one upstream Rust service that needs no generated assets, for the
# private workspace: static_file_service, unfurl_service or image_proxy_service.
# Build from an exported source tree (see docs/guides/self-hosted-release.md):
#   git -c core.autocrlf=false archive HEAD | docker build --platform linux/amd64 \
#     -f infra/k8s/self-host/web/service.Dockerfile --build-arg SERVICE=static_file_service \
#     -t workspace-static-files:<sha> -
FROM rust:1.94.0-trixie AS builder
ARG SERVICE
# The Cargo package, when it is not named like the binary (connection_gateway).
ARG PACKAGE
ARG CARGO_BUILD_JOBS
ENV SQLX_OFFLINE=true
WORKDIR /app
# rdkafka-sys (pulled in through workspace-hack) compiles librdkafka from source.
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY . .
# Use the preinstalled native toolchain rather than installing the repository's
# mobile and Wasm targets for this build.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
  --mount=type=cache,target=/usr/local/cargo/git/db,sharing=shared \
  --mount=type=cache,target=/app/target,id=rust-target-release,sharing=locked \
  test -n "$SERVICE" \
  && cargo +"$RUST_VERSION" build --locked --release -p "${PACKAGE:-$SERVICE}" --bin "$SERVICE" \
  && strip "target/release/$SERVICE" \
  && cp "target/release/$SERVICE" /service

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --chmod=755 --from=builder /service /usr/local/bin/service
USER 1000:1000
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/service"]
