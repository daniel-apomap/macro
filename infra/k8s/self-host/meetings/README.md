# Private team video meetings

Calls in the Macro web app (Quick Calls and meeting links, channel calls,
history, sharing, invitations and in-call chat) run in upstream DSS, as on
hosted Macro. This directory adds the LiveKit SFU, TURN and the `/rtc`
signaling route; [`storage/`](storage/) connects DSS's call service to it and
opens the guest routes. Members use their workspace login; anyone with a
standalone meeting link can join as a guest. Channel-call links require
sign-in and channel membership.

## Install

1. `meetings/` includes `web/` and `auth/`; apply it instead of `web/`.
2. Create ConfigMap `workspace-meeting-network` with `turn-domain` (a bare
   hostname) and, for embedded TURN/TLS, the Secret `workspace-turn-tls` with
   a publicly trusted chain for it. The UpCloud pilot uses
   [direct media](../../upcloud-workspace/pilot/README.md#meeting-relay)
   instead, which needs no certificate.
3. Create `workspace-livekit-auth` with `api-key` and `api-secret` (random
   hex, the secret at least 32 bytes). Rotate both with the server in a
   maintenance window.
4. Run DSS with [route-all](../storage-api/route-all/README.md); its grants
   cover the call and chat tables. Ringing, invitations and live call lists
   need [`connections/browser`](../connections/README.md); without it those
   requests fail and calls still work.
5. Add the `meetings/storage` component after `storage-api`,
   `storage-api/route-all` and `storage-api/browser-graphql`, with DSS and web
   built from the same commit. It points DSS at `http://workspace-livekit:7880`,
   gives browsers the workspace origin for signaling and switches DSS's
   LiveKit keys to `workspace-livekit-auth`.

## Network paths

| Path | Destination | Requirement |
| --- | --- | --- |
| Browser signaling | Workspace origin, TCP 443, `/rtc` | WebSocket upgrades; the gateway strips cookies and never exposes `/twirp`. |
| Room API and webhooks | DSS to `workspace-livekit:7880`; LiveKit to `workspace-storage:8080/call/webhook` | Cluster-internal; the gateway never serves `/dss/call/webhook`. |
| Media with UDP blocked | TURN hostname, TCP 443 to port 5349 | TLS passthrough, not HTTP termination. |
| STUN and UDP TURN | TURN hostname, UDP 3478 | The same load balancer must carry TCP and UDP. |
| Direct media | SFU pod, UDP 7882 or TCP 7881 | Optional; never expose the admin API to make ICE work. |

Keep the private-peer allowlist at the SFU's own `/32`. For a network that
does not trust node-to-node traffic, enable CNI transport encryption.

## Guest access

A standalone link admits **anyone who has it**, a guest can start its call,
and links do not expire. [Offboarding](../README.md#members) cancels the
employee's standalone links. Only the isolated operator job can disconnect
the employee's current participant, not other guests. On self-hosted LiveKit,
[removal does not revoke issued tokens](https://docs.livekit.io/frontends/reference/tokens-grants/#self-hosted).
The [call client](../../../../crates/comms/call/outbound/src/livekit_rtc_client.rs)
issues six-hour join tokens. A holder can rejoin with a valid token. LiveKit
can refresh tokens for connected clients, so six hours is not a disconnect
deadline. Revoking a link in **Manage call links** stops future admission
only. Guests get audio, video, screen sharing, chat and live polls, nothing
else. Only these DSS routes are public
([`storage/meeting-calls.conf`](storage/meeting-calls.conf)); the gateway
forwards only the `Authorization` bearer and its client address:

| Route | Use |
| --- | --- |
| `GET`/`POST /dss/call/join/{token}` | Link metadata; guest join |
| `GET /dss/call/join/{token}/participants` | Setup screen roster |
| `POST /dss/call/join/{token}/leave` | Leave, authorized by the RTC token |
| `/dss/call/guest-chat/{call_id}/…` | Guest chat, authorized by the RTC token |
| `GET /dss/call/guest/{call_id}/polls` | Read polls with the connected guest's RTC token |
| `POST /dss/call/guest/{call_id}/polls/{poll_id}/vote` | Submit or change that guest's ballot |

DSS applies upstream's per-address limits in Dragonfly. Behind another proxy,
set the gateway's trusted real-IP addresses first.

## Capacity

The RTC join credential lasts six hours. LiveKit terminates WebRTC
encryption; there is no end-to-end encryption from the SFU. Rooms are capped
at 32 participants on one media server, not an HA topology; a pod restart
interrupts live media. Do not scale the Deployment into independent nodes
without LiveKit's shared routing.

## Optional processing

Each is a separate decision; tell participants what is enabled before they
join. A connected call initiator, or a participating owner or admin of the
initiator's team, starts and stops capture with the control bar's record
button; guests and ordinary participants cannot, and everyone sees the
Recording pill. A stop ends the stretch and refuses late recorders; starting
again records a new part with the same features. DSS keeps transcript
segments and summaries: archive stamps a capture deadline at the end of 9999,
which the expiry sweeper never reaches. Object deletion is the bucket
lifecycle's job. Apply the capture migration and reapply the route-all grants before
switching traffic.

- [`recording/`](recording/README.md): LiveKit Egress to the installation's
  object store; no AI provider.
- [`transcription/`](transcription/README.md): microphone files to Voxtral Small Transcribe 3 after hangup.
- [`summaries/`](summaries/README.md): transcript text to Mistral through the
  [agents](../agents/README.md) model settings.

## Checks

[`test_gateway.py`](../storage-api/route-all/test_gateway.py) checks the guest,
member and webhook routes on a rendered gateway. On a disposable installation
start a call as a member, join its link signed out as a guest, chat, share a
screen and confirm **Calls** lists the guest. Repeat on real devices from
different networks, over UDP and with UDP blocked.
