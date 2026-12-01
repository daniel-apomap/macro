# Private team video meetings

Use this profile for calls in the Macro web app: Quick Calls and meeting links,
channel calls, call history, rename, team sharing, the invite picker and in-call
chat. Employees use their Better Auth login. Anyone with a standalone meeting
link can join as a guest without an account; channel-call links still require
sign-in. Nobody needs Gmail, a calendar account, LiveKit Cloud or AWS.

The calls run in upstream storage (DSS), as on hosted Macro. This directory
adds the LiveKit SFU, TURN and the `/rtc` signaling route;
[`storage/`](storage/) connects storage's call service to it and opens the
guest routes.

## Install

1. Complete the [workspace setup](../README.md), including MacroDB migrations,
   two or more enrolled employees, private images, and HTTPS for the workspace.
   `meetings/` includes `web/` and `auth/`, **not** the data StatefulSets. Apply
   it instead of `web/`, not as a second independently managed deployment.
2. Reserve a dedicated company L4 load-balancer address and a DNS name such as
   `turn.example.test` for it. Create `workspace-meeting-network` in the
   workspace namespace with the key `turn-domain` set to that **hostname**
   (no scheme or port). Create the TLS Secret `workspace-turn-tls` with a
   full certificate chain and matching private key for that name. Devices must
   trust the issuing CA, including their WebRTC stack. Do not disable TLS checks.
   Guests use their own devices and networks: to admit them, the workspace
   origin and TURN must be publicly reachable with a publicly trusted
   certificate.
3. In the same namespace supply `workspace-livekit-auth` from your secret
   manager: `api-key` is a random identifier, `api-secret` is an independent
   random secret of at least 32 bytes. Generate both as hex for safe YAML
   interpolation. Neither is the Better Auth or Macro JWT secret. Do not put
   the values in manifests or web build variables. Rotate the server and API
   together in a maintenance window.
4. Run storage with [route-all](../storage-api/route-all/README.md) and its
   grants, which already cover the call and chat tables; no migration is
   needed. Ringing, the invite picker's invitations and live call lists use
   the in-app notifications and connection gateway of
   [`connections/browser`](../connections/README.md); without them those
   requests fail with an error and calls still work. Members' call chat
   refreshes every 3 seconds while open. An installation upgraded from the
   room-service meetings can revoke the call-table grants that version gave
   the room service's role.
5. Build the storage image from this repository (it reads
   `LIVEKIT_BROWSER_URL`) and the web app as described under [browser
   routing](../README.md#browser-routing). In your overlay, keep `meetings/`
   as a resource and add the `meetings/storage` component after
   `storage-api`, `storage-api/route-all` and `storage-api/browser-graphql`.
   Select your reviewed private image digests, mirror the pinned LiveKit
   image, and configure the `workspace-turn` Service for your L4 controller.
   Use load balancer and firewall rules that match who may join: a private or
   VPN-accessible origin keeps guests out. Render and review before applying:

   ```sh
   kubectl kustomize YOUR_MEETINGS_OVERLAY
   kubectl -n workspace apply -k YOUR_MEETINGS_OVERLAY
   kubectl -n workspace rollout status deploy/workspace-livekit
   kubectl -n workspace rollout status deploy/workspace-storage
   kubectl -n workspace rollout status deploy/workspace-gateway
   ```

   `meetings/storage` points storage at `http://workspace-livekit:7880`, gives
   browsers the workspace origin (`BETTER_AUTH_URL`) for signaling and switches
   storage's `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` to `workspace-livekit-auth`,
   so the keys in `workspace-storage-config` are no longer used for calls.

   Confirm DNS points to the **actual** LB address, not just a pending Service.
   An on-premises cluster needs its own implementation of `LoadBalancer`. An
   HTTP ingress controller alone does not implement it.

## Network paths

| Path | Destination | Requirement |
| --- | --- | --- |
| Browser signaling | Existing workspace HTTPS origin, TCP 443, `/rtc` and `/rtc/*` | Preserve WebSocket upgrades and long-lived connections. Gateway strips cookies and proxies only RTC signaling to port 7880. Never expose `/twirp`. |
| Room API and webhooks | Storage to `workspace-livekit:7880`; LiveKit to `workspace-storage:8080/call/webhook` | Cluster-internal only. LiveKit signs webhooks with the API key; the gateway never serves `/dss/call/webhook`. |
| Media with UDP blocked | TURN hostname, TCP 443 forwarded unchanged to port 5349 | **TLS passthrough**, not HTTP, HTTPS termination, or an HTTP proxy. LiveKit supplies time-limited TURN credentials to the client. |
| STUN and UDP TURN | Same TURN hostname, UDP 3478 | Same LB must support TCP and UDP. Explicit private STUN prevents a public STUN fallback even on TLS-only reconnect. |
| Direct media where routable | SFU pod address, UDP 7882 or TCP 7881 | Optional for devices. A client that cannot route to the pod uses TURN/TLS. Never expose the LiveKit admin API to make ICE work. |

The supplied IPv4 single-SFU profile uses the pod IP for ICE and embedded TURN.
Relayed packets go to that SFU's media ports. Peers do **not** need routes to
all pod IPs or an exposed public relay port range to use TURN/TLS. Keep
the private-peer allowlist at the SFU's own `/32`; do not widen it to the
cluster CIDR. Company DNS must resolve for end-user devices. The internal API
uses `http://workspace-livekit:7880`; the browser receives `wss://` on the
workspace origin. For a network that doesn't trust node-to-node traffic,
enable CNI transport encryption or authenticated internal transport.

## Run a meeting

In the shared web app, choose **Create > Call** or open `/app/meet/new`.
Check the microphone and enable the camera in the preview, optionally pick
teammates to ring, then choose **Start call**. Use **Copy Meeting Url** and
send the link. Signed-in members join as themselves; anyone else enters a
name and joins as a guest. **Calls > New call > Manage call links** lists the
organizer's reusable links and lets them revoke one. Ended calls appear in
**Calls** with their attendees, including guests by name.

A standalone link admits **anyone who has it**, not just the people it was
sent to, and a guest can start its call before any member joins. Links do not
expire; offboarding a member does not revoke theirs, so revoke them first in
**Manage call links**. Guests get audio, video, screen sharing and the call's chat. They
never see the channel, saved records or other workspace data. Previewing or
joining a channel call from its link requires current channel membership.
Revoking a link stops future
admission through it; it does not kick participants already connected or
revoke issued RTC bearer credentials.

## Public routes

Only these storage routes are reachable without a session
([`storage/meeting-calls.conf`](storage/meeting-calls.conf)). The gateway
forwards no cookie, only the `Authorization` bearer, and sets
`X-Forwarded-For` to its client address:

| Route | Use |
| --- | --- |
| `GET`/`POST /dss/call/join/{token}` | Link metadata; guest join with a name |
| `GET /dss/call/join/{token}/participants` | Setup screen roster |
| `POST /dss/call/join/{token}/leave` | Leave, authorized by the RTC token |
| `/dss/call/guest-chat/{call_id}/…` | Guest chat, authorized by the RTC token |

Storage applies upstream's per-client-address limits in Dragonfly, shared by
every gateway and storage replica: 120 lookups, joins and leaves an hour,
600 roster polls an hour and 30,000 guest chat requests an hour. Behind
another proxy, configure the gateway's trusted real-IP addresses first, or
every client shares one budget.

## Credentials and capacity

The standard Macro RTC join credential is valid for six hours. LiveKit
terminates WebRTC transport encryption; this profile does not implement
end-to-end encryption that hides media from the company's SFU.
Keep signaling URLs, invitation paths and authorization headers out of
load-balancer logs. Empty rooms are archived by the normal call lifecycle;
the reconciliation worker handles abandoned connections. LiveKit is not
allowed to recreate a deleted room solely because a client held an old token.

The base profile does not enable recording, transcription, summaries or
calendar scheduling. None is needed to join or leave a call. The configuration
caps each room at 32 participants; that is **not** a throughput guarantee. This is one
media server, not an HA topology. A pod or node restart interrupts live media.
Measure realistic participant counts, codecs, bandwidth and TURN capacity
before rollout. Do not scale this Deployment into independent LiveKit nodes
without configuring LiveKit's shared routing and a multi-node media topology.

## Optional processing

Each component is a separate operator decision. Keep all three out of the
overlay until the installation has approved the relevant retention, notice and
provider policies. The workspace must tell participants what is enabled before
they join. Mistral transcription sends audio to Mistral. Mistral summaries
send transcript text and speaker context. Recording itself uses only the
installation's LiveKit and object store.

DSS uses explicit opt-in in this profile. A verified workspace member can
start capture from the in-call banner if they initiated the call or are a
current owner or admin of the initiator's team. They must be admitted and
connected as a human participant on that call. A role does not grant call
access. Guests, ordinary participants and programs cannot start capture.
The waiting room and active call show recording and
transcription separately. When starting, DSS publishes a `Starting` state
before giving the media workers permission. A failure or lost acknowledgement
is shown as unconfirmed, not off. There is one attempt per live call; it does
not retry on join or after an ambiguous error. The call can continue.

Apply the capture migration and reapply the route-all grants before switching
traffic to the new DSS. Keep the sweeper running when disabling workers so
past capture expires on schedule. At 30 days after the call ends, readers hide
capture artifacts and the sweeper clears recording fields, segments and the
generated summary. Attendance, records, organizer titles and chat remain.
Configure separate object-store lifecycle deletion and account for copies
outside the live application database, including backups.

- [`recording/`](recording/README.md) runs a private LiveKit Egress worker
  and Redis coordination. DSS serves the private MP4 with a fresh session and
  record access check on each request.
- [`transcription/`](transcription/README.md) adds a private LiveKit agent
  that sends live audio directly to Mistral Voxtral. It does not need Egress,
  object storage or the agent harness.
- [`summaries/`](summaries/README.md) requires the qualified Mistral-only
  router from [`agents`](../agents/README.md). It does not need recording.
  Merely installing the harness does not enable call summary processing.

## Checks

[`test_gateway.py`](../storage-api/route-all/test_gateway.py) checks the
public guest routes, member routes behind the session and the private webhook
paths on a rendered gateway. On a disposable installation, start a call as a
member, join its link from a signed-out browser as a guest, chat both ways,
share a screen, leave, and confirm the record in **Calls** lists the guest.
Use [the disposable RTC and HTTP fixture](qualification/README.md) to check
the server contracts without a microphone or camera.
Repeat on actual employee devices from different networks; a cluster-local
check does not validate your DNS, certificate distribution or perimeter firewall.
