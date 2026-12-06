#!/bin/sh
# Run from the repository root, with locked workspace dependencies installed.
# No registry push. Mirror/tag the resulting images in the company's registry.
set -eu
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/documents" "$staging/lexical/node_modules"
if [ -z "${WORKSPACE_DOCUMENTS_BIN:-}" ]; then
    SQLX_OFFLINE=true cargo build --locked --release -p workspace_documents
    WORKSPACE_DOCUMENTS_BIN="${CARGO_TARGET_DIR:-target}/release/workspace_documents"
fi
cp "$WORKSPACE_DOCUMENTS_BIN" "$staging/documents/workspace_documents"
cp infra/k8s/self-host/web/documents.Dockerfile "$staging/documents/Dockerfile"
bun build services/lexical_service/src/server.ts --target=bun --external loro-crdt --outfile="$staging/lexical/lexical.js"
cp -RL node_modules/loro-crdt "$staging/lexical/node_modules/loro-crdt"
cp infra/k8s/self-host/web/lexical.Dockerfile "$staging/lexical/Dockerfile"
docker build -t workspace-documents:local "$staging/documents"
docker build -t workspace-lexical:local "$staging/lexical"
