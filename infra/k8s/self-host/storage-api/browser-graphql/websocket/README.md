# Workspace GraphQL WebSocket

See [the storage guide](../../README.md#enable-home-and-drive-subscriptions-separately)
for configuration and release checks. Local tests:

- `python3 test_websocket.py` runs the Nginx config against a loopback
  `graphql-transport-ws` peer (Nginx on `PATH` or `WORKSPACE_NGINX_BIN`,
  Python 3.11+ with `websockets==15.0.1`).
- `cargo test -p document_storage_service --lib api::graphql_soup::websocket`
  covers DSS admission, rechecks, expiry and the subscription allowlist.
- `npm test` in `services/workspace-auth` with a disposable
  `TEST_DATABASE_URL` covers the session verifier.
