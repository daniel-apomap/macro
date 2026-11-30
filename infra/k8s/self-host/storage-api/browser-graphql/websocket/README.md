# Workspace GraphQL WebSocket transport checks

See [the storage cutover guide](../../README.md#enable-home-and-drive-subscriptions-separately)
for configuration, supported operations, and the signed-in release checks.
These tests run locally. None requires a cluster.

- `python3 test_websocket.py` in this directory runs the actual Nginx config
  with a loopback `graphql-transport-ws` peer. It requires Nginx on `PATH`
  (or `WORKSPACE_NGINX_BIN`) and Python 3.11+ with `websockets==15.0.1`. It
  tests `101`, compression, frames, header filtering and rejected upgrades.
  `../test_proxy.py` tests the existing POST proxy separately.
- `cargo test -p document_storage_service --lib api::graphql_soup::websocket`
  in the repo root runs the DSS adapter on TCP. It exercises signed-cookie
  admission, original Origin, rechecks of the same credential, exact expiry,
  reconnect, the subscription allowlist and existing hosted compression.
  It uses a small GraphQL schema and a test verifier to drive those cases.
- `npm test` in `services/workspace-auth` with a disposable PostgreSQL
  `TEST_DATABASE_URL` exercises real Better Auth login, issuer and audience,
  exact session binding, logout, offboarding, and verifier database failures.
