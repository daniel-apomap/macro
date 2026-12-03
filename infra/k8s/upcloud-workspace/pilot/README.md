# Managed pilot on UpCloud

This OpenTofu root owns one pilot's network, UKS cluster and application data
services. It does not manage the account, DNS zone, other projects, or the
bucket that holds its state. The private services do not expose an application
URL. Install the application only after migrations, grants and bucket
versioning are ready.

## Project boundary

- Name services `macro-pilot-<role>` and label them `project=macro`,
  `environment=pilot`, and `managed-by=opentofu` where the provider supports
  labels. Create application resources in a `macro-pilot` Kubernetes namespace.
  Labels identify the owner; they do not grant or restrict access.
- Reserve the worker subnet in `main.tf` in the operator's network inventory.
  Check for conflicts before first apply. Do not peer the pilot router, attach
  other projects to it, share its database or reuse its application keys.
- Give each new project its own stack, state bucket/key, network allocation and
  deployment credentials. For separate billing, quotas and administrative
  access, choose the target UpCloud account or
  [Workspace](https://upcloud.com/docs/getting-started/workspaces/) **before**
  creating resources. Do not use a company-wide API token in application pods.

## Release images

Use UpCloud Managed Container Registry Starter for the pilot's **application
images**. Find `macro-pilot-managed` under **Container Registry** in the
Control Panel. The registry stores software in `europe-1`; the running
application, database and employee file buckets remain in `de-fra1`. The
pinned OpenTofu provider does not manage this beta service. Manage it through
the [registry API](https://developers.upcloud.com/api/1.3/container-registry)
or the Control Panel, separately from the infrastructure state.

- Keep anonymous pulls off. Starter uses public HTTPS, not SDN peering.
  Allow the pilot NAT IPv4 `/32`; temporarily allow the publisher's `/32` if
  different. Remove temporary publisher access after copying the images.
- Use a separate `read,create` registry user for new release tags. Give UKS
  only `read` via the `pilot-managed-registry-pull` image pull Secret in
  `macro-pilot`. This is a registry credential, **not** an UpCloud API token.
- Pin all four managed references in the installation-specific release
  overlay's Kustomize `images:` entries (`workspace-web`, `workspace-auth`,
  `workspace-documents` and `workspace-lexical`). The `pilot-candidate-images`
  ConfigMap records verified references; it does not by itself deploy pods.
  Read it with `kubectl -n macro-pilot get configmap pilot-candidate-images
  -o json | jq '.data'`. Use the repository as `newName` and the `sha256:…`
  after `@` as `digest`, not a mutable tag.
- Keep previous release digests in the managed registry for rollback. Test a
  worker pull with `imagePullPolicy: Always` before changing the candidate
  references. The pilot does not need a second registry, load balancer,
  storage identity or worker group to publish images.

## Meeting relay

Set `TF_VAR_host_ssh_public_key` to the pilot operator's **public** Ed25519
key. Only the relay VM receives it at creation. Never supply the private key.
Set `TF_VAR_app_worker_ips` to a JSON array of the two current app worker
`InternalIP` addresses. Check that `172.24.17.0/27` is free for the relay's
second interface. Its default route stays on the public interface; its route
to workers uses the project router.

The relay admits SSH with keys only (`pilotadmin`) from the operator IP or
the app workers. Use a team-approved management path; employee web access is
not SSH access. TURN/TLS stays encrypted to LiveKit. Each new media flow is
forwarded to a worker's NodePort; this pilot does not provide media failover.
When replacing app workers, reconcile the relay's nftables destinations.
Changing bootstrap data is not an in-place rollout: review the plan, retain
the relay address or update TURN DNS, and do not bypass `prevent_destroy`.

## State and apply

The `macro-pilot-recording` group reserves one private Starter worker with
4 vCPUs and 8 GB for LiveKit room-composite MP4 encoding. It is not a
requirement for joining a call. Its `NoSchedule` taint keeps ordinary app
pods off it. Use the `pilot/recording` component only after qualifying
per-call opt-in and participant notices. Starting capture requires a
participating internal call initiator, workspace owner or administrator,
never a guest. Provisioning the node does not enable capture. Set
`enable_call_recording_storage=true` alongside `enable_drive_object_storage`
to provision the dedicated private bucket and its write-only identity.
DSS reads and deletes recordings using its existing object identity.
Replace `recording-objects.pilot.invalid` with that object's private
HTTPS hostname and the documentation `/32` in `pilot-call-processing-relay`
with the exact media relay IPv4. Verify those two egress rules in the
rendered installation; do not broaden them to the Internet or the subnet.
For the recording bucket only, apply
[`recording/lifecycle.json`](recording/lifecycle.json) through the S3
administrative endpoint and read the policy back before enabling capture.
The rule expires `calls/` objects after 30 days. Use an unversioned private
bucket for recordings so expiry does not retain previous copies. Do not
replace other lifecycle rules or apply this policy to the Drive bucket.

1. Bootstrap `macro-pilot-recovery` separately from this root. Enable service
   termination protection. Create the private `macro-pilot-state` bucket and
   enable S3 versioning. Do not store the only state copy on a runner. Files
   and media use a different service that has no public network attachment.
2. For the state user, restrict bucket listing, location and version checks to
   `macro-pilot-state`. Grant object reads/writes only for the key in
   `versions.tf` and its `.tflock`; grant deletes only for the lock. The
   bootstrap administrator enables versioning. Do not grant the application
   access to the state bucket: state can contain database credentials.
3. In an operator shell inject `UPCLOUD_TOKEN` for infrastructure and the
   **separate** `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for the state
   backend. Set `STATE_ENDPOINT` to the recovery service's HTTPS S3 endpoint,
   and `TF_VAR_operator_ipv4` to the trusted operator's public IPv4 address.
   List any other **persistent** UKS administrators' individual IPv4 addresses
   in `TF_VAR_additional_api_operator_ipv4s` (a JSON array). This extends the
   API filter without extending relay SSH access. Before planning, compare
   the combined list with the live filter. Remove a temporary runner entry
   after its deployment; do not replace another operator's entry.
   These are not employee network restrictions. Do not pass secrets on the
   command line or put them in backend files.

   ```sh
   umask 077
   # Keep the existing pilot's storage resources and exact-version reads enabled.
   export TF_VAR_enable_drive_object_storage=true
   export TF_VAR_enable_drive_object_version_reads=true
   export TF_VAR_enable_static_file_storage=true
   export TF_VAR_enable_call_recording_storage=true
   tofu init -lockfile=readonly -backend-config="endpoints={s3=\"$STATE_ENDPOINT\"}"
   tofu validate
   tofu plan -lock=true -out=pilot.tfplan
   ```

   Confirm the expected account, state and resource list before applying the
   saved plan. Do not bypass locking, import by a name match, or apply an empty
   state to an existing pilot. After an interrupted apply, refresh against the
   same backend and reconcile any partially created resources first. Do not
   purge `.tflock` history before running a plan. For a failed conditional
   write or a readable lock left by an interrupted client, see the
   [lock recovery checks](drive-objects/README.md#if-the-pilot-state-lock-fails).

## Application handoff

- Back up the installation overlay outside the cluster. For an installed
  pilot, `kubectl -n macro-pilot get configmap pilot-release-overlay -o json`
  returns its non-secret inputs under `data`, including `kustomization.yaml`
  and the network policies for enabled services. To render it again, copy
  `infra/k8s/` from the matching release into an empty directory, write each
  `data` entry as its named file at the top of that copy, then run
  `kubectl kustomize` on it. Review the rendered diff before applying it.
  This ConfigMap contains neither credentials nor backups of employee data.
- For a private DSS qualification, include `self-host/storage-deps` in the
  release resources and [`storage-reader/`](storage-reader/) in components.
  This gives only the candidate access to the existing private database
  policy and the image pull secret. It does not forward employee requests,
  open object or media egress, or scale the candidate above zero. See the
  [required settings and acceptance checks](../../self-host/storage-api/README.md).
  Supply a worker-verified `registry.invalid/workspace-storage` image override
  and the restricted probe credentials before starting it.
- Create scoped runtime roles and run both the [MacroDB and Better Auth
  migrations](../../self-host/README.md). Verify the managed PostgreSQL CA,
  hostname and assigned port. Fetch the public PEM from the authenticated
  `GET /1.3/database/certificate` endpoint, field `certificate`. This is
  account-wide, not a path below the service UUID. In the Control Panel,
  open the database's **Overview**, then **Auth**, **CA certificate**, and
  **Download**. See [Check the server's certificate](https://upcloud.com/docs/guides/get-started-managed-postgresql/#check-the-servers-certificate).
  Do not trust a certificate solely because the database served it. Use
  `sslmode=verify-full` and mount the trust bundle for both the migration
  client and the runtime clients. Enable and verify versioning on **both** app
  buckets with an operator key before uploads. Use a separate app key for
  `private-files/*` and `private-documents/*`.
- For upstream DSS Drive uploads, opt in to the
  [separate Drive bucket, identity and egress component](drive-objects/).
  Do not reuse the folder-file and media writer's access key.
  PDF and raster uploads do not need a parser. For DOCX, PPTX, ZIP and text
  extraction, use the [current worker and CNI checks](drive-objects/worker-qualification.md).
  Retain the worker-free profile until those gates pass.
- For folder copying or permanent deletion on the worker-free profile, use
  the [Drive lifecycle release](drive-lifecycle/README.md). These are separate
  opt-ins; neither requires provisioning a parser.
- Base the installation-specific release overlay on [`cluster/`](cluster/),
  not the parent `upcloud-workspace` data overlay. The pilot namespace defaults
  to denying both ingress and egress. Patch the `.invalid` destinations and
  database port in [`cluster/data-policy.yaml`](cluster/data-policy.yaml)
  with the private service hostnames and primary port. Permit the chosen
  SMTP submission endpoint separately, only from auth.
  Pin release image digests; keep the test mail sink private.
- For **public employee HTTPS only**, create the namespace and its default
  deny first, then apply [`edge/service.yaml`](edge/service.yaml) to allocate
  the named Essentials load balancer. Use its reported hostname for the DNS
  CNAME, not its current IP. In DNS editors that append the zone, enter the
  target as an absolute name with a trailing dot. Verify that the published
  CNAME equals the load balancer hostname before issuing a certificate.
  Wait for a trusted certificate for the workspace hostname. Allow ingress
  to the Nginx pods on TCP 8080 only from the load
  balancer's [private backend source addresses](https://upcloud.com/docs/products/managed-load-balancer/hostnames-and-ip-addresses/)
  (`listen: false`, one `/32` per node). Overwrite forwarded client IPs at
  the trusted proxy; configure Nginx to trust only those same addresses before
  enabling login. Verify distinct client IPs and WebSocket upgrades.
- Without the company sender, leave auth at zero replicas and return 503
  for `/auth/`. Do not deliver real sign-in codes to a test inbox. To enable
  sign-in, add `WORKSPACE_SMTP_URL` and `WORKSPACE_SMTP_FROM` to the existing
  `workspace-auth-config` Secret without replacing its database or signing
  keys. Permit only the selected SMTP host and port from auth. Remove the
  503 and zero-replica overrides in the release overlay, then enroll a
  verified pilot mailbox and check code delivery and session creation.
- To change the sender or rotate its password, update the operator's secret
  source and the two SMTP fields in `workspace-auth-config`. If the relay
  host or port changes, also update the auth egress policy. Run `kubectl -n
  macro-pilot rollout restart deployment/workspace-auth` to reload the
  settings, verify a test email, then revoke the old credential. Keep the
  session and signing keys unchanged; employees do not need to re-enroll.
- The mixed TCP/UDP `workspace-turn` Service uses private NodePorts, not UpCloud's HTTP load
  balancer. Forward TCP 443 and UDP 3478 from the dedicated relay to worker
  TCP 30443 and UDP 30478 respectively; do not terminate TLS at the relay.
  Only return DNS targets once allocated. The web load balancer's certificate
  does not supply the private key for TURN. Provision a renewable certificate
  with the TURN hostname in its SAN and install the full chain and matching
  key in the `workspace-turn-tls` TLS Secret. Until then, leave LiveKit at
  zero replicas and leave the `meetings/storage` component out of the
  overlay. Remove the override and add the component after installing the
  Secret. Keep the LiveKit admin API private. Run the [meeting
  checks](../../self-host/meetings/README.md#checks) before claiming that
  calls work.
- Keep the restore copy separate from live data. A second service in the
  same zone protects against some operator mistakes, **not** loss of the
  zone. Before employee use, rehearse the [coordinated restore](../../self-host/upgrade/README.md)
  with the PostgreSQL rows and exact file versions, and check that a revoked
  user cannot download a restored file.

### PostgreSQL connection budget

The 2 GiB instance has 50 PostgreSQL connections, 3 reserved for maintenance.
MacroDB and Better Auth are separate logical databases on that one
instance, so both count toward the same 47 slots. No managed connection pool
is configured. Provider logs during the AI incident showed rejected DSS and
auth-profile connections. The fullest of five subsequent provider samples
showed 46 idle connections, 21 from DSS and 9 from the harness. Provider CPU
peaked at about 13% in the three-hour metrics sample. This was slot pressure,
not evidence that the database needed more CPU.

Budget connections by role across all replicas, including deployment
overlap and operator tasks. Start with DSS: its primary and readonly pools
have separate budgets even when both connect to the same primary, and its
sync stream and email follow-up locks have separate pools. Qualify smaller
pool caps and shorter idle lifetimes while exercising OTP, session checks,
edits, search and an AI reply. Alert on slot usage and refused connections.
Keep `LISTEN` and session advisory locks on direct or session-mode
connections. Do not send all clients through transaction-mode PgBouncer.

If headroom is needed before pool changes can ship, the 4 GiB Developer
plan has [97 usable connections](https://upcloud.com/docs/products/managed-postgresql/maximum-connections/)
and the same CPU count. At current rates it adds about €10 per 30 days
before VAT at the same storage and backup tier. A compute change can
[close open connections at switchover](https://upcloud.com/docs/guides/scale-managed-database/);
obtain approval for the cost and rollout window. It does not replace a
connection budget.

### Meeting media without a relay certificate

Use this when DNS for the relay hostname cannot be automated. Add
[`direct-media/`](direct-media/) to `components` in the installation overlay
and set `media-address` in `workspace-meeting-network` to the relay's public
IPv4 address. The meeting server then binds UDP 3478 and TCP 443, which the
relay already forwards, and advertises that address for media. Media stays
DTLS-SRTP encrypted end to end with the server; signaling keeps using the
workspace HTTPS origin. Embedded TURN is off, so no `workspace-turn-tls`
Secret, certificate or renewal is needed. Remove the zero-replica override
and add the `meetings/storage` component in the same change.

A network that only permits TLS on port 443 (a TLS-inspecting proxy) cannot
use the TCP fallback, which is ICE over plain TCP; such a site needs the
certificate path below instead. When the relay address changes, update
`media-address` and restart the meeting server. Run the [meeting
checks](../../self-host/meetings/README.md#checks), once over UDP and once with
UDP blocked, before relying on calls.

### Issue a TURN certificate without an existing key

Leave the relay's address record in place. The relay already uses TCP 443 for
TURN and does not forward HTTP on port 80. Use
[ACME DNS validation](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)
to issue the certificate without interrupting calls or opening another port.

1. Install cert-manager and configure a namespaced ACME `Issuer` named
   `pilot-turn-issuer` in `macro-pilot` for an approved public CA. Give its
   DNS solver access only to the `_acme-challenge` TXT record for the TURN
   hostname. If the DNS provider cannot scope updates to a record, delegate
   that challenge name to a validation-only zone as described in
   [cert-manager's DNS guide](https://cert-manager.io/docs/configuration/acme/dns01/#delegated-domains-for-dns01).
   Keep DNS credentials in a Secret, out of the application and Git.
2. Add [`turn-certificate/`](turn-certificate/) to `components` in the
   installation overlay that supplies `workspace-meeting-network`. It reads
   `turn-domain` from that ConfigMap. Check the rendered `Certificate` lists
   only the intended hostname. Cert-manager generates the private key in the
   cluster and maintains the `workspace-turn-tls` Secret; no operator needs
   to transmit a private key. Do not reuse a staging CA's Secret in production.
3. Wait for `kubectl -n macro-pilot wait --for=condition=Ready
   certificate/workspace-turn --timeout=10m` before enabling the meeting
   workloads. Check the certificate actually served at the relay with
   `openssl s_client -connect "$TURN_HOST:443" -servername "$TURN_HOST"
   -verify_hostname "$TURN_HOST" -verify_return_error </dev/null`.
   After renewal, compare the served certificate with the public leaf in
   the Secret. If they differ, restart LiveKit in a maintenance window:
   restarting the pilot's single replica interrupts active calls.
