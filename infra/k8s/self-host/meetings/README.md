# Private team video meetings

Use this profile for instant, link-based meetings in the Macro web app. Employees
join with their existing Better Auth login. Neither the host nor a participant
needs Gmail, a calendar account, LiveKit Cloud, or an AWS account.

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
3. In the same namespace supply `workspace-livekit-auth` from your secret
   manager: `api-key` is a random identifier, `api-secret` is an independent
   random secret of at least 32 bytes. Generate both as hex for safe YAML
   interpolation. Neither is the Better Auth or Macro JWT secret. Do not put
   the values in manifests or web build variables. Rotate the server and API
   together in a maintenance window.
4. After `web/documents-grants.sql`, run the meeting-specific grants as the
   database owner. No additional tables, migration or application-role DDL is
   required. The operator DSN below is for MacroDB, not the Better Auth DB.

   ```sh
   psql "$MACRODB_OPERATOR_URL" -v documents_role=YOUR_RUNTIME_ROLE \
     -f infra/k8s/self-host/meetings/grants.sql
   ```

5. Build the updated app and native API as described under [browser
   routing](../README.md#browser-routing). In your Kustomize overlay of
   `meetings/`, select your reviewed private image digests, mirror the pinned
   LiveKit image, and configure the `workspace-turn` Service for your L4
   controller. Use a private or VPN-accessible load balancer and firewall
   rules appropriate for your employees. Render and review before applying:

   ```sh
   kubectl kustomize infra/k8s/self-host/meetings
   kubectl -n workspace apply -k YOUR_MEETINGS_OVERLAY
   kubectl -n workspace rollout status deploy/workspace-livekit
   kubectl -n workspace rollout status deploy/workspace-documents
   kubectl -n workspace rollout status deploy/workspace-gateway
   ```

   Confirm DNS points to the **actual** LB address, not just a pending Service.
   An on-premises cluster needs its own implementation of `LoadBalancer`. An
   HTTP ingress controller alone does not implement it.

## Network paths

| Path | Destination | Requirement |
| --- | --- | --- |
| Browser signaling | Existing workspace HTTPS origin, TCP 443, `/rtc` and `/rtc/*` | Preserve WebSocket upgrades and long-lived connections. Gateway strips cookies and proxies only RTC signaling to port 7880. Never expose `/twirp`. |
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

In the shared web app, choose **Create > Call** or open `/app/meet/new`. Check the microphone and
enable the camera in the preview, then choose **Start call**. Use **Copy
Meeting Url** and send it through your company messenger. Coworkers open
the link, sign in if needed and choose **Join call**. **Calls > New call >
Manage call links** lists the organizer's reusable links and lets them revoke
one. The same screen also lets the organizer rejoin.

An invitation admits **any enrolled member of this workspace who has that
link**, not just the people it was sent to. There is no public guest join.
Revoking an invitation stops future admission through it; it does not kick
participants already connected or revoke issued RTC bearer credentials.
The standard Macro RTC join credential is valid for six hours. LiveKit
terminates WebRTC transport encryption; this profile does not implement
end-to-end encryption that hides media from the company's SFU.
Keep signaling URLs, invitation paths and authorization headers out of
load-balancer logs. Empty rooms are archived by the normal call lifecycle;
the reconciliation worker handles abandoned connections. LiveKit is not
allowed to recreate a deleted room solely because a client held an old token.

Recording, transcription, summaries, ringing, in-call text discussion and
calendar scheduling are not enabled here. The configuration caps each room
at 32 participants; that is **not** a throughput guarantee. This is one
media server, not an HA topology. A pod or node restart interrupts live media.
Measure realistic participant counts, codecs, bandwidth and TURN capacity
before rollout. Do not scale this Deployment into independent LiveKit nodes
without configuring LiveKit's shared routing and a multi-node media topology.

## Acceptance check

The browser fixture below uses controls in the pre-cutover Home image.
It does not qualify the new shared UI. On a disposable workspace with that
image and a private Mailpit relay, set `WORKSPACE_E2E_ORIGIN`,
`WORKSPACE_E2E_MAILPIT`, `WORKSPACE_E2E_OWNER_EMAIL`, `WORKSPACE_E2E_EDITOR_EMAIL`,
`WORKSPACE_E2E_THIRD_EMAIL`, `WORKSPACE_E2E_TURN_DOMAIN` and `WORKSPACE_E2E_SFU_IP`
(the current LiveKit pod IP). Run:

```sh
node services/workspace-documents/tests/meetings.mjs
WORKSPACE_E2E_RELAY_ONLY=true node services/workspace-documents/tests/meetings.mjs
```

Allow at least one full OTP rate-limit window between runs from the same IP.
The test uses synthetic devices but real WebRTC transport: each of three
isolated browsers must receive audio samples and decode video frames from both
other browsers. The second run requires a selected relay candidate and filters
out every ICE server except TURN/TLS. It also checks guest denial, non-owner
revocation denial, last-participant cleanup and invalidation of the link.
Repeat on actual employee devices from different networks; a cluster-local
check does not validate your DNS, certificate distribution or perimeter firewall.
