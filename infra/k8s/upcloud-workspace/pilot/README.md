# Managed pilot on UpCloud

This OpenTofu root owns one pilot's network, UKS cluster and application data
services. It does not manage the account, DNS zone, other projects, or the
bucket that holds its state. For the December candidate, start with the
[engineering handoff](HANDOFF.md). Deferred work and known gaps are in
[`TODO.md`](TODO.md); the design is in the
[architecture doc](../../../../docs/architecture/self-hosted.md).

## Project boundary

- Name services `macro-pilot-<role>` and label them `project=macro`,
  `environment=pilot`, and `managed-by=opentofu` where the provider supports
  labels. Application resources go in the `macro-pilot` namespace.
- Reserve the worker subnet in `main.tf` in the operator's network inventory.
  Do not peer the pilot router, attach other projects to it, share its
  database or reuse its application keys.
- Give each new project its own stack, state bucket/key, network allocation and
  deployment credentials. Do not use a company-wide API token in pods.
- Adding nodes, load balancers or managed services changes the monthly cost:
  report the amount and wait for the owner's approval.

## Current release

The cluster, not Git, records what is deployed.

- ConfigMap `pilot-release-overlay` holds the installation overlay
  (`kustomization.yaml`, `default.conf`, network policies and other
  non-secret inputs) including the image digest pins. ConfigMap
  `pilot-candidate-images` records verified image references; it deploys
  nothing by itself.
- To render: copy `infra/k8s/` from the release commit into an empty
  directory with LF line endings (CRLF changes generated ConfigMap names),
  write each `data` entry of `pilot-release-overlay` as a file at the top of
  that copy, and run `kubectl kustomize` there.
- Always `kubectl diff` before `kubectl apply`, then write the changed overlay
  files back to the ConfigMap. Before changing it, copy it to
  `pilot-release-overlay-<previous release>` for rollback.
- The namespace denies all ingress and egress by default
  ([`cluster/isolation.yaml`](cluster/isolation.yaml)); every new pod needs
  explicit policies, including DNS.

The pilot opts into KLIPY for the chat GIF picker. In the overlay's
`default.conf` CSP, allow `https://api.klipy.com` and `https://static.klipy.com`
in `connect-src` for searches and GIF downloads, and only `https://static.klipy.com`
in `img-src` for previews. Keep the base gateway same-origin. Searches go
directly from the browser to KLIPY. Selected GIFs are uploaded to workspace
storage. To disable external requests, remove those sources and roll the gateway.
- Each service has its own non-owner MacroDB login. The database is private:
  reach it only from a pod in the namespace with a matching egress policy.
- Kafka's recovery archive lives in the separate versioned
  `macro-pilot-kafka-backup` bucket. Its identity is scoped to the backup
  prefix; never give it to application pods.

### Replacing a pilot without keeping application data

Render the non-secret overlay against its release commit outside the old
cluster. Before deleting the registry, verify each pinned digest is available
from the replacement registry. If rebuilding gives a different digest, pin
and qualify that image. Check the destination state bucket and key, database
endpoints and bucket identities before applying. The default state key is
fixed. Never use empty state to manage existing resources. Issue fresh scoped
credentials for empty stores; do not restore application data or archives.

The render is not a full inventory. The public load balancer, TLS binding,
private registry access and [Kafka claim](../../self-host/storage-deps/kafka-durable/claim.yaml)
need separate provisioning. Arrange the public CNAME change before deleting
the old load balancer: recreating a Service with the same name does not
preserve its provider hostname. Bind a trusted certificate and verify HTTPS
for the public hostname: a `dynamic` certificate bundle for the hostname,
added as `tls_configs` in the Service's load balancer annotation, is issued
and renewed by UpCloud once the CNAME points at the new load balancer. Update
egress, ingress and Nginx's trusted proxy addresses (`set_real_ip_from`,
`pilot-web-ingress`) to its private backend address, and the
link-preview exclusions to the new NAT, relay and load balancer IPs. Update
the new endpoints. For a live cutover, retire the old edge after DNS
propagation; for a destroy-first reset, agree on the outage before teardown.

Follow the [install order](../../self-host/README.md#install-order) on empty
databases. Use the [new-login grants](../../self-host/upgrade/README.md#public-runtime-grants)
for DSS and the harness. Logins created through the UpCloud API default to
`INHERIT`; set `NOINHERIT` on each service login before its grant file. A
blank claim cannot start the durable Kafka broker. For an empty install, run
the durable Deployment's pod spec once as a helper on the new claim: start
Kafka, create the declared topics, stop it cleanly, then write the SHA-256 of
`meta.properties` to `.workspace-kafka-meta.sha256`. Do not restore an old
broker just to pass the disk check. Enroll the intended login, then follow the
[first owner procedure](../../../../services/workspace-auth/README.md#first-team-bootstrap).

## Release images

Use UpCloud Managed Container Registry (`macro-pilot-release`) for
application images. The pinned OpenTofu provider does not manage it; use the
[registry API](https://developers.upcloud.com/api/1.3/container-registry) or
the Control Panel.

- Keep anonymous pulls off. Allow the pilot NAT IPv4 `/32`. To publish, add a
  temporary `read,create` user and allow the publisher's IPv4 `/32`. Push the
  images, record their digests, then remove the temporary user and allowlist
  entry. The API answers `409` while a previous change settles; retry.
- UKS pulls with `read` only, via the `pilot-managed-registry-pull` Secret
  (a registry credential, not an UpCloud API token).
- Pin digests (`newName` plus `digest`) in the overlay's `images:`, never a
  mutable tag. Keep previous digests in the registry for rollback.

## Sales branding

On the first [sales installation](../../self-host/sales/README.md), before
anyone saves settings, run this from the pilot directory in a POSIX shell:

```sh
kubectl -n macro-pilot exec -i deploy/workspace-sales -- node --input-type=module -e "$(cat sales-brand.mjs)" < wordmark.png
```

This sets the same wordmark and accent for customer links and PDFs. It
refuses to replace existing settings or a logo. Use Sales setup for later
changes and for the company details. The customer page serves Inter locally
with its license under `/offer/assets/OFL.txt`.

## Meeting relay

Set `TF_VAR_host_ssh_public_key` to the operator's **public** Ed25519 key and
`TF_VAR_app_worker_ips` to a JSON array of the app workers' `InternalIP`
addresses. The relay admits key-only SSH (`pilotadmin`) from the operator IP or
the app workers, and forwards TCP 443 and UDP 3478 to worker NodePorts 30443
and 30478 without terminating TLS. It provides no media failover. When
replacing app workers, reconcile the relay's nftables destinations. Changing
bootstrap data is not an in-place rollout: keep the relay address and do not
bypass `prevent_destroy`.

[`direct-media/`](direct-media/) is how the pilot carries media: set
`media-address` in `workspace-meeting-network` to the relay's public IPv4.
LiveKit binds UDP 3478 and TCP 443, which the relay forwards, and media stays
DTLS-SRTP encrypted; embedded TURN is off, so no certificate is needed. A
network that only passes TLS on 443 cannot use this TCP fallback. When the
relay address changes, update `media-address` and restart LiveKit. Run the
[meeting checks](../../self-host/meetings/README.md#checks) over UDP and with
UDP blocked before relying on calls.

The pilot has two workers: `macro-pilot-app` (one 2 vCPU node) and
`macro-pilot-app-large` (one 4 vCPU node). Both run application services;
LiveKit is pinned to the large one with a core reserved
([`direct-media/`](direct-media/kustomization.yaml)). The relay forwards to
both workers' NodePorts, which route to LiveKit. OpenTofu ignores later
changes to the relay's first-boot data: after replacing a worker, render
`/etc/nftables.conf` from `relay-init.sh.tftpl` with the new addresses,
check it with `nft -c -f`, install it and restart `nftables` over SSH.

The [direct media component](direct-media/processing-relay.yaml) owns
`pilot-call-processing-relay`. Patch its destination to `media-address/32`
even for transcription alone. Signaling can succeed on port 7880 while the
worker cannot receive audio on the advertised TCP 443 or UDP 3478. See the
[call processing incident](call-processing-incident.md) for the regression check.

The [Voxtral Small Transcribe 3 worker](../../self-host/meetings/transcription/README.md)
detects the spoken language by default. For German-only installations, set
`CALL_TRANSCRIPTION_LANGUAGE=de` on `post-call`, not `transcriber`. Changing
the interface language does not configure speech recognition.

Voice recording uses the existing workers, not a dedicated video node.
Keep `enable_call_recording_storage=true` for private storage. Deploy the
audio-only DSS before enabling the recorder. Add `upcloud-workspace/pilot/recording` after
`self-host/meetings/storage` in `pilot-release-overlay` and run the
[recording checks](../../self-host/meetings/recording/README.md). Patch
the `.invalid` object hostname in `pilot-call-recording-object-egress` and apply
[`recording/lifecycle.json`](recording/lifecycle.json) (30-day expiry of
`calls/`) to that bucket only.

## State and apply

1. `macro-pilot-recovery` is bootstrapped separately, with termination
   protection, holding the versioned private `macro-pilot-state` bucket.
2. The state user may list only that bucket, read and write only the state key
   and its `.tflock`, and delete only the lock. Never give the application
   access to the state bucket: state contains database credentials.
3. In an operator shell set `UPCLOUD_TOKEN`, the **separate** state
   `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`, `STATE_ENDPOINT`, and
   `TF_VAR_operator_ipv4`. List other permanent UKS administrators in
   `TF_VAR_additional_api_operator_ipv4s`. A runner may add a temporary `/32`
   for a release; remove only that entry afterwards and never apply a plan
   that removes another operator. Do not pass secrets on the command line.

   ```sh
   umask 077
   export TF_VAR_enable_drive_object_storage=true
   export TF_VAR_enable_drive_object_version_reads=true
   export TF_VAR_enable_static_file_storage=true
   export TF_VAR_enable_call_recording_storage=true
   tofu init -lockfile=readonly -backend-config="endpoints={s3=\"$STATE_ENDPOINT\"}"
   tofu validate
   tofu plan -lock=true -out=pilot.tfplan
   ```

   Confirm the account, state and resource list before applying the saved
   plan. Do not bypass locking, import by a name match, or apply an empty
   state to the existing pilot. For lock failures see
   [drive-objects](drive-objects/README.md#if-the-state-lock-fails).

### PostgreSQL connection budget

MacroDB and Better Auth share one instance. The 4 GiB plan has
[97 usable connections](https://upcloud.com/docs/products/managed-postgresql/maximum-connections/);
the 2 GiB plan's 47 ran out and surfaced as auth `503`s. Before adding
replicas or services, add up their maximum pool sizes, including rollout
overlap. Changing the plan can briefly close open connections.

## Application wiring

- Base the release overlay on [`cluster/`](cluster/). Patch the `.invalid`
  destinations and port in [`cluster/data-policy.yaml`](cluster/data-policy.yaml)
  with the private service hostnames. Permit the SMTP relay only from auth.
- Add [`storage-reader/`](storage-reader/) to components so DSS joins the
  private database policy and uses the pull Secret.
- Verify the managed PostgreSQL CA from the authenticated
  `GET /1.3/database/certificate` endpoint, not from what the server presents.
  Use `sslmode=verify-full` with the mounted CA for every client.
- Enable and verify versioning on the app buckets with an operator key before
  uploads. Drive uploads use their [own bucket and identity](drive-objects/).
- Public HTTPS: apply [`edge/service.yaml`](edge/service.yaml) for the named
  load balancer, point DNS at its hostname (CNAME), and allow ingress to Nginx
  on TCP 8080 only from the load balancer's
  [private backend addresses](https://upcloud.com/docs/products/managed-load-balancer/hostnames-and-ip-addresses/).
  Nginx must trust forwarded client IPs only from those addresses; DSS's
  per-IP guest limits key on them.
- Sign-in mail: put `WORKSPACE_SMTP_URL` and `WORKSPACE_SMTP_FROM` in
  `workspace-auth-config` and permit only that host and port from auth. To
  rotate, update those fields, restart `workspace-auth`, verify a test email,
  then revoke the old credential. Session and signing keys stay unchanged.
- Keep the restore copy separate from live data. Rehearse the
  [coordinated restore](../../../../docs/guides/self-hosted-release.md#qualify)
  with PostgreSQL rows and exact file versions.
