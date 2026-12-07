# syntax=docker/dockerfile:1
# Builds upstream email_service (the API and the pubsub_workers binary) for the
# private workspace. Build from an exported source tree:
#   git -c core.autocrlf=false archive HEAD | docker build --platform linux/amd64 \
#     -f infra/k8s/self-host/mail/email.Dockerfile -t workspace-email:<sha> -
FROM rust:1.94.0-trixie AS builder
ARG CARGO_BUILD_JOBS
ENV SQLX_OFFLINE=true
WORKDIR /app
# rdkafka-sys (pulled in through workspace-hack) compiles librdkafka from source.
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY . .
# Default features only: never `local_auth` or `local_queue`.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
  --mount=type=cache,target=/usr/local/cargo/git/db,sharing=shared \
  --mount=type=cache,target=/app/target,id=rust-target-release,sharing=locked \
  cargo +"$RUST_VERSION" build --locked --release -p email_service \
    --bin email_service --bin pubsub_workers \
  && strip target/release/email_service target/release/pubsub_workers \
  && mkdir /out && cp target/release/email_service target/release/pubsub_workers /out/

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --chmod=755 --from=builder /out/ /usr/local/bin/
USER 1000:1000
ENV PORT=8080
EXPOSE 8080
# The Deployments choose the binary.
CMD ["/usr/local/bin/email_service"]
