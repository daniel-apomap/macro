# Private call recording

Add this component after `meetings/storage` to record calls with the
installation's LiveKit Egress and S3-compatible store. It adds no public
service and calls no AI provider. A connected, verified call initiator or
workspace owner or admin must choose **Start recording**
(or **Start recording and transcription**)
inside each standalone or channel call. Starting, joining and rejoining never
start recording. A recording failure does not block joining or hangup.

1. Use a private, installation-owned bucket for `calls/` MP4s. Supply
   `workspace-call-recording` with `bucket`, `region`, `access-key` and
   `secret-key`. Limit the upload credential to this prefix and the required
   write and multipart operations. Separately grant the existing DSS storage
   credential read and delete on this bucket's `calls/` prefix. Do not make
   the bucket or Egress reachable from the workspace gateway.
2. Keep `AWS_ENDPOINT_URL_S3` on the explicit HTTPS origin reachable by DSS
   and Egress. Set a policy for the **egress pod** to reach only that endpoint,
   using the site's DNS-aware policy or confirmed private endpoint addresses.
   The component supplies no external network allowance. DSS and Egress sign
   against the actual endpoint without rewriting its host. Check TLS trust
   in both images before admitting media.
3. Mirror the pinned Egress and Redis images, keep LiveKit's room API, Redis
   and the local composite template private, and review the Egress pod's
   isolation and storage budget. The upstream image runs Chromium inside
   the Egress pod without its optional Chromium sandbox. Do not give the
   pod `SYS_ADMIN`, host networking, or a service account token. If this
   isolation is not acceptable, leave recording off until the sandbox can be
   verified on the installation.
4. With an approved notice and storage retention policy, build DSS and web
   from the same revision. Start the optional worker at one replica in the
   installation's test overlay. Confirm an explicit opt-in captures synthetic media and
   the signed `egress_ended` webhook makes it available in **Calls**. Confirm
   an authorized viewer can play, seek, and download it, and that a guest,
   nonmember and an expired session cannot read the bytes.

The Redis instance holds LiveKit signaling and recording coordination, not
recording content. It is not HA. The Egress process needs room-composite
capacity and temporarily stages output in pod storage. Configure the bucket's
30-day expiry, including noncurrent versions, and failed multipart cleanup.
DSS keeps the recording's database fields with the transcript, so before
turning recording on, give `capture_kept_until` in `crates/call` a deadline that
matches the bucket expiry. Bucket lifecycle owns deletion of the underlying
objects.
DSS serves the MP4 at `/dss/call/record/{call_id}/recording`, not a bearer
URL to S3. No public object URL or preview image is issued.

To pause new recordings without dropping previously saved access, drain
active Egress jobs and scale the worker to zero. Recording attempts can now
fail and log an error; calls still work. Removing the
recording component also removes DSS's bucket configuration and makes previous
recordings unavailable until it is restored. Removing its Redis configuration
restarts LiveKit and interrupts calls, so do that in a maintenance window.
