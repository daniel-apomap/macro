# Private connection gateway

This opt-in layer adds an internal `workspace-connection-gateway:8080` Service
for the pilot. The Deployment starts at zero replicas. Browser routing is a
separate component below. Render the private Service offline with:

```sh
kubectl kustomize infra/k8s/self-host/connections
```

## Before deploying

- Use the same namespace as the storage deployment and the `workspace-dragonfly`
  Service from [`storage-deps`](../storage-deps/README.md). The default namespace
  is `macro-pilot`. This layer admits `workspace-storage` to port 8080; other
  components add their own caller policies.
- Build `connection_gateway_service` without `local_auth`. Use the
  `deploy-service-binaries-connection-gateway` Nix target and
  `docker/Dockerfile.prebuilt` with `SERVICE_NAME=connection_gateway_service`.
  In the installation overlay, replace the reserved image reference with the
  private registry digest, add the registry pull Secret if needed, and set
  `replicas` to 1. This layer does not build or publish the image.
- For the managed pilot database, add `workspace-connection-gateway` to the
  installation's `pilot-database-egress` selector for the private database
  hostname and port. Use the migrated MacroDB and a dedicated non-owner
  login. Apply [gateway-grants.sql](gateway-grants.sql) with
  `psql -X -v gateway_role=<login> -f gateway-grants.sql`. This grants
  channel membership, active stream reads, and writes for tracking and seen
  times. It does not grant message access, API-key lookup or access to the
  Better Auth database. The private WebSocket accepts a live session cookie.
  Set `sslmode=verify-full` and
  `sslrootcert=/trust/ca.crt` in the URL. No extra table or DynamoDB is needed.

The manifests reference but do not create `workspace-ca` or any Secret.
Supply `workspace-connection-gateway-config` through the installation's
secret manager:

| Key | Value |
| --- | --- |
| `MACRO_DB_URL` | TLS URL for the gateway's MacroDB role. |
| `REDIS_HOST` | `redis://workspace-dragonfly:6379` for the private, plaintext pilot broker. For a TLS Redis service, use `rediss://`, supply its CA in `workspace-ca`, and allow only its Redis port in the policies. |
| `INTERNAL_API_KEY` | The gateway's internal credential. Storage must use the same `INTERNAL_API_KEY`. |
| `MACRO_API_TOKEN_ISSUER`, `MACRO_API_TOKEN_PUBLIC_KEY` | Installation-controlled Macro API token issuer and RSA public key in PEM format. |

The pod reuses `BETTER_AUTH_URL`, `WORKSPACE_JWT_AUDIENCE` and
`WORKSPACE_JWT_SECRET` from `workspace-auth-config`. The gateway runs in `prod`
with mounted secret files and the existing JWT validator. It sends the cookie
used for the upgrade and the browser's Origin to the private
`WORKSPACE_SESSION_VERIFIER_URL`. The same JWT is checked every 15 seconds.
Logout, expiry, or an unavailable verifier closes the socket by the next check
(two-second verifier timeout). Another session for the same user stays open.
No credential, cookie replacement, or provider fallback extends the socket.

## Browser cutover component

Keep `connections/browser` out of installation overlays until the
[notification release checks](../notifications/README.md#release-checks) and
the live gateway checks below pass. Do not expose the Channels routes with
in-app mode off; that would select the hosted notification adapter.

For disposable qualification, compose `connections/browser` with the
meetings-profile web ConfigMaps, `storage-api`, `storage-api/browser-graphql`
(for its shared cookie map, read and write verifiers, and storage policies),
and [`notifications`](../notifications/README.md).
The component opts DSS into in-app notification ingress and points it at the
private connection gateway. It allowlists `/connection-gateway` upgrades and
selected Channels, channel Messages, and Notification REST routes. It does not
route gateway `/message/*`, `/track/*`, health, docs, DSS internals, bot
management, media uploads, or the GraphQL subscription WebSocket. The proxy
checks each method and raw path. It forwards only the checked cookie and
marks user-specific responses `private, no-store`. Only allowlisted GET
reads can use the shared read verifier. If a browser omits `Origin`, those
reads require affirmative same-origin Fetch Metadata; a mismatched Origin is
always rejected. Writes and POST reads require the original canonical Origin.

**Copy invite link** gets or creates a reusable private channel code through
`POST /dss/channels/{channel_id}/join-link`. Chromium omits `Origin` on the old
same-origin GET, but supplies it on POST. The proxy refuses GET, HEAD and
OPTIONS for this path and sends POST through the unchanged strict Origin and
live-session verifier. DSS still requires current channel participation and
a private channel. The response and `/app/channel-invite?code=…` links are
unchanged. The browser, DSS and proxy must move together; do not bridge a
mixed release by admitting GET to the read verifier.

Build the existing web UI with `MODE=selfhost` and
`VITE_ENABLE_UPSTREAM_WORKSPACE_CHANNELS=true` only for this installation
overlay. It moves channel message subscriptions to the upstream WebSocket;
document discussions retain the existing private event source. Keep
`VITE_ENABLE_BEARER_TOKEN_AUTH` off. The Notifications and Home live feeds still
need the session-bound DSS GraphQL WebSocket, a separate integration.

Presence uses current MacroDB participants, not a Redis lease alone. Removing a
private channel participant excludes their lease and socket on the next
presence publication, including publications from another replica. On a clean
socket close, remaining viewers receive a refreshed roster. Multiple tabs for
one user count once.

### Read the conversation list without enabling the channel writer

The standard Chat sidebar uses `ChannelListSoup` on the existing
`POST /dss/items/soup/graphql`. The joined directory uses
`ChannelDirectoryPage` or `SoupChannelDirectoryBackfill` on that same route.
`GET /dss/comms/channels` is a different client contract. An older version
of the base role lacked access to `comms_activity`; the sidebar received
HTTP 200 with a GraphQL error.

The [base DSS runtime grants](../storage-api/runtime/grants.sql) include the
reads for both lists. Apply them to the DSS login used by both pools. The
channel grants in that file do not enable posting, delivery, or a public route.
Use a private channel with a message: the member's Channels and Recents
lists and directory must contain the channel; a nonmember's must not.
Check the GraphQL `errors` field, not just the HTTP status.

On disposable PostgreSQL 18, the shipped browser's four `ChannelListSoup`
requests (Channels, DMs, Recents, Teams) and both directory operations were
replayed against the verified `4ccb45a` DSS binary. All six failed before
the grants for both users. All six passed afterward: the member saw the
private channel, its roster and message preview where applicable, and the
unrelated user did not. The login still had no channel or message writes.
This tests the sidebar reads, not sending messages, live updates, or the
employee deployment.

### Channel writer qualification

Apply `channel-writer-grants.sql` as the MacroDB migration owner with
`psql -X -v storage_role=<DSS login>` after the normal DSS and notification
grants. Use that same non-owner login on both DSS pools. These grants cover
channel records, roster changes, shared messages and activity. A timeline
containing a call root also reads `id`, `started_at`, `ended_at` and
`duration_ms` from `call_entities`; no call payload or recording is needed.
Without these reads, loading the channel can return 500 before Find opens. The grants do not
enable media storage, provider integrations, or access to the auth database.

On a disposable loopback stack, use the three enrolled synthetic accounts
from the upstream [data-workflows fixture](../storage-api/data-workflows/README.md).
Pipe their fixture cookies to:

```sh
python3 infra/k8s/self-host/connections/check_channels.py \
  "$GATEWAY_PORT" "$PGSOCKET" "$PGPORT" --database feature_macro \
  --with-notification-rest
```

Omit `--with-notification-rest` only when exercising DSS without the
notification service. The check exercises the REST channel list, creates a
private channel, posts a mention, and marks its notification-caused Home
entry done and then undone. After removal, the same member cookie must
be denied access to the channel messages but can still mark its previously
delivered notification seen.

The loopback proxy tests require Nginx with `http_auth_request_module`:

```sh
python3 infra/k8s/self-host/connections/browser/test_proxy.py
```

Before routing employee traffic, verify channel create/read/write and the
roster with the actual storage role. Test members on separate gateway replicas,
an unrelated account, loss of membership without reconnecting, and logout of
one of two sessions for the same account. The proxy fixture is not that full
workflow.

On a disposable stack with `websockets==15.0.1`, point DSS at replica A.
Route the two loopback socket ports to A and B respectively, with the same
auth verifier, MacroDB and Dragonfly instance on both. Pipe the synthetic
cookies used by `check_channels.py` to:

```sh
python3 infra/k8s/self-host/connections/check_delivery.py \
  "$GATEWAY_PORT" "$REPLICA_A_SOCKET_PORT" "$REPLICA_B_SOCKET_PORT"
```

The test waits for both members' presence, posts to a private channel and
reads the committed body back. After removing the member it keeps the same
socket open. The owner must receive the next message; the removed member
must receive the still-shared control update without seeing the revoked one.

For the packaged UI, run `node infra/k8s/self-host/connections/check-chat-browser.mjs`
with the [disposable browser settings](../README.md) and two enrolled users.
It signs both in through email codes, copies a link from Chat's Participants tab
and checks that another account can join through that link. It posts through the
Chat composer, waits for the other browser to show the message without a refresh,
then reloads the timeline. It also signs the member in a second time: logging
out of one session must close its original socket while the other still answers
a ping. A successful POST or WebSocket upgrade alone does not pass this check.

The registry and relay are disposable. Redis Pub/Sub does not replay missed
pushes. A gateway crash leaves entries for at most 15 minutes; a broker restart
loses them immediately. On the next five-minute renewal, affected sockets close
so clients can reconnect and resubscribe. Do not put durable notifications or
event logs on this broker.
