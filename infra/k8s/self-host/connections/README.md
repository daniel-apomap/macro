# Private connection gateway

This layer adds upstream's `connection_gateway_service` as the internal
`workspace-connection-gateway:8080` Service (zero replicas, placeholder
image). [`browser/`](browser/) is a separate component that routes Channels
to it.

## Install

- Use the namespace of the storage deployment and the `workspace-dragonfly`
  Service from [`storage-deps`](../storage-deps/README.md). The layer admits
  `workspace-storage` to port 8080; other components add their own callers.
- Build `connection_gateway_service` without `local_auth`
  (`deploy-service-binaries-connection-gateway` and `docker/Dockerfile.prebuilt`
  with `SERVICE_NAME=connection_gateway_service`). Pin the digest and set one
  replica in the overlay.
- Add the pod to the installation's database egress policy. Create a
  non-owner login and apply [`gateway-grants.sql`](gateway-grants.sql)
  (`psql -X -v gateway_role=<login>`): channel membership, active stream
  reads, tracking and seen times, frecency aggregation, and the upstream
  entity access checks for live subscriptions. Reapply the grants when
  upgrading: a shared document or a session attached to a call needs more
  metadata than an owner's standalone session. The gateway cannot read cell
  values, message bodies, API keys or the auth database.

`workspace-connection-gateway-config`:

| Key | Value |
| --- | --- |
| `MACRO_DB_URL` | MacroDB, the login above, `sslmode=verify-full&sslrootcert=/trust/ca.crt`. |
| `REDIS_HOST` | `redis://workspace-dragonfly:6379`. |
| `INTERNAL_API_KEY` | Same value as DSS's `INTERNAL_API_KEY`. |
| `MACRO_API_TOKEN_ISSUER`, `MACRO_API_TOKEN_PUBLIC_KEY` | The installation's token issuer and RSA public key. |

The pod reuses `BETTER_AUTH_URL`, `WORKSPACE_JWT_AUDIENCE` and
`WORKSPACE_JWT_SECRET` from `workspace-auth-config`. It sends the upgrade's
cookie and Origin to the private session verifier and rechecks the JWT every
15 seconds; logout, expiry or an unavailable verifier closes the socket.

## Browser component

`connections/browser` opts DSS into in-app notification ingress, points it at
the gateway, and allowlists `/connection-gateway` upgrades plus selected
Channels, channel message and notification REST routes. It needs the
meetings-profile web ConfigMaps, `storage-api`, `storage-api/browser-graphql`
and [`notifications`](../notifications/README.md). Do not expose Channels with
in-app notifications off; that selects the hosted notification adapter.

The proxy checks each method and raw path, forwards only the checked cookie
and marks user responses `private, no-store`. GET reads use the read verifier
(same-origin Fetch Metadata when the browser omits `Origin`); writes need the
exact Origin. **Copy invite link** uses upstream's
`GET /dss/channels/{channel_id}/join-link`, which can create the code, so only
GET is admitted; DSS still requires current participation.

Build the web app with `VITE_ENABLE_UPSTREAM_WORKSPACE_CHANNELS=true` for this
overlay; keep `VITE_ENABLE_BEARER_TOKEN_AUTH` off. Channel lists read
`ChannelListSoup` through DSS GraphQL. Reads, posting and roster changes
use route-all's broad DSS grants.

Presence uses current MacroDB participants, so a removed member drops out on
the next publication, even from another replica.

## Checks and limits

[`browser/test_proxy.py`](browser/test_proxy.py) checks the routes in a real
Nginx with `http_auth_request_module`. Before routing employees, verify
create, read, write and roster with the actual DSS login, members on separate
replicas, membership loss without reconnecting, and logout of one of two
sessions.

The registry and relay live in Dragonfly. Redis Pub/Sub does not replay missed
pushes. A gateway crash leaves registrations for at most 15 minutes; sockets
close on the next five-minute renewal so clients resubscribe. Do not put
durable notifications on this broker.
