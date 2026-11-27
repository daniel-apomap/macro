# Connection Gateway

A service responsible for managing connections, and allowing services to send messages to a specific entity over a websocket connection.

## Local Development
*runs on port 8085*

```bash
cp .env.sample .env
cargo run --features local_auth
```

## Redis connection registry

Set `CONNECTION_REGISTRY=redis` to store registrations in the same standalone
Redis-compatible service used for Pub/Sub (`REDIS_HOST`). When this setting is
unset, the gateway continues to use DynamoDB. Do not mix registry backends
across replicas of one gateway deployment.

Redis leases are separate from presence. Idle open sockets renew every five
minutes without counting their entities as active. A dead socket's entries
expire within 15 minutes, and its expired indexes never route messages. A
restarted broker loses ephemeral registrations; the next renewal closes the
stale sockets so their clients can reconnect. Use a private Redis service
that does not evict live entries in production.

To test against a disposable local Redis or Dragonfly, start it with TCP
listening disabled and a Unix socket. Then run:

```sh
CONNECTION_REGISTRY_TEST_REDIS_URL=redis+unix:///path/to/redis.sock \
  cargo test -p connection_gateway --lib service::redis_registry::test -- --ignored
```

See the [private connection gateway layer](../../infra/k8s/self-host/connections/README.md)
for the Kubernetes pilot configuration.

## Utility Scripts

### Stale Connections

This utility scans the DynamoDB table for stale WebSocket connections using the same timeout logic as the service (60 seconds).

#### Running the script:

```bash
# Basic usage - shows statistics only
cargo run --bin stale_connections -- your-table-name

# Using environment variable
export CONNECTION_GATEWAY_TABLE=your-table-name
cargo run --bin stale_connections

# Delete stale connections (with confirmation prompt)
DELETE_STALE=1 cargo run --bin stale_connections -- your-table-name
```
