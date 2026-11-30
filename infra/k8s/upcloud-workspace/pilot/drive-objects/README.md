# UpCloud object storage for Drive

This opt-in adds one bucket on the existing private managed object service.
It does not change the folder-file or media buckets, their application
credential, or their network policy.

## Prepare the bucket and identity

1. Initialize the [pilot root](../README.md#state-and-apply) against its existing
   backend. Use the normal pilot inputs and save a full plan with locking enabled.

   ```sh
   umask 077
   tofu plan -lock=true -var=enable_drive_object_storage=true -out=drive-objects.tfplan
   ```

   Review the saved plan locally. Apply it only if it adds exactly
   `macro-pilot-drive-documents`, the `macro-pilot-dss-objects` user, its policy,
   and their attachment, with no changes to existing resources. Keep the saved
   plan out of Git and logs. Leave the input unset for a pilot without Drive
   uploads. The bucket has `prevent_destroy` because the management API can
   delete a nonempty bucket. Once provisioned, keep the input on even when
   rolling the application back.
2. With a separate administrative S3 credential, [enable versioning](https://upcloud.com/docs/guides/enable-and-manage-s3-object-versioning/)
   on `macro-pilot-drive-documents` and confirm it reports `Enabled`. The
   pinned UpCloud bucket resource does not set versioning. Do not grant DSS
   `PutBucketVersioning` or create public bucket policies, ACLs or CORS rules.
3. Issue an access key for `macro-pilot-dss-objects` into the installation's
   secret manager. Do not manage the key in OpenTofu; the provider would
   retain the secret in state. The user needs only its Drive policy, with
   no other policy or group. The policy allows `GetBucketVersioning` on this
   one bucket, and `GetObject`, `PutObject`, and `DeleteObjectVersion` on
   `macro|*/*/*` inside it. This covers the existing human-owner document keys
   and `converted.pdf`. It does not authorize bare deletes, listing, versioned
   reads, bucket administration, bot or team keys, sync snapshots, or other
   buckets. DSS, not S3, checks ownership, file type and revision. S3 does
   not know which version a failed transaction wrote; DSS must specify that
   exact version when compensating.

   Leave `enable_drive_object_version_reads` off for ordinary uploads and
   previews. An installation that copies or indexes files by recorded object
   version can opt in with this variable on the **same pilot root**. The only
   extra action is `s3:GetObjectVersion` on the same human document keys. It
   allows DSS to read older bytes, so it is not a substitute for checking the
   viewer's current grant and revision. It does not grant version listing.

### If the pilot state lock fails

The Control Panel can manage buckets and users without acquiring the pilot's
OpenTofu state lock. Its success does not test the recovery endpoint's S3 data
path. OpenTofu acquires the lock with `PutObject` and `If-None-Match: *` on the
state key's `.tflock` object. A current delete marker makes `GetObject` return
404, but it should permit [conditional creation](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html#conditional-write-behavior).

1. If lock acquisition returns 412, let any active run release its lock
   normally. A subsequent 404 does not prove that there was no lock at the time
   of the PUT. With writers paused, have the state owner confirm the endpoint,
   workspace and exact key. Compare the latest lock version type and timestamp
   with the failed attempt. Use an identity already allowed to read exact-key
   version metadata; a version listing denied to the state writer is not
   evidence about the lock. If 412/404 persists with a delete marker that
   predates the attempt, stop. Do not print state, credentials or raw traces.
   A 403 signing error is a separate credential problem: wait for a newly
   issued key to authenticate consistently before retrying. Check whether the
   failed client acquired a lock before it exited. If the lock is readable,
   only the owner of that operation should release it, after verifying the
   exact backend, lock ID, operation, writer, timestamp and process exit. An
   ID-checked OpenTofu unlock of one's own abandoned lock is not a remedy
   for a 412/404 with no readable lock.
2. Validate any proposed fix on an authorized disposable versioned probe key
   on the proposed endpoint. Do not copy pilot state to it. Hold the probe lock
   with one client and confirm a second client cannot acquire it. After normal
   release, run two sequential locked plans over the probe's delete markers.
   A passing probe does not establish that locking works on the real key.
3. Resume only after two sequential plans acquire and release the lock on the
   original pilot backend and the saved Drive plan passes the review above.
   If the real key still fails, leave Drive unprovisioned pending separate
   state-owner recovery. Do not create unmanaged resources in the console,
   bypass locking, guess a lock ID, or delete state or lock versions as
   part of routine operation.
   [`tofu init -migrate-state`](https://github.com/opentofu/opentofu/blob/v1.10.7/internal/command/meta_backend_migrate.go#L348-L384)
   acquires the source lock before copying state. A working probe key cannot
   fix that requirement. Keep the original state and do not copy it manually to
   resume work.

One recovery removed 17 historical lock records and their delete markers
with writers paused, without deleting state versions. Subsequent locked
plans and the Drive apply succeeded on the original key. That establishes
recovery, not a time threshold: a failure after 52 hours and a success
after nine hours do not prove age is the cause. Do not turn this into a
pre-plan purge or require version-delete privileges of routine writers.

For an IAM review, inspect **both managed and inline policies** and count
access keys without printing them. The two old diagnostic users had no
managed policies, but still had three keys between them. Their inline
grants were restricted to synthetic diagnostic keys and listing those
prefixes; every allow statement had an expired `DateLessThan` condition.
They are not the state writer. Check outstanding diagnostic experiments
before retiring their objects or identities. The state writer's additional
`ListBucketVersions` permission is bucket-scoped; its `DeleteObjectVersion`
permission applies to the lock key only, not to saved state versions.

### If the resources already exist

The normal rollout above creates all four resources with OpenTofu. If any
of their names exist already, stop before apply. Confirm who owns them.
Do not adopt an existing bucket, grant, or credential based only on its name.
Creating resources through the management API while the state lock is broken
would leave them temporarily outside state. That requires a separate,
explicit owner decision and a freeze on competing infrastructure applies;
it is not a lock repair.

For an authorized reconciliation, keep the original backend and require its
normal lock. Provider `5.49.1` supports declarative import at these addresses.
Each ID below starts with the **application** object service UUID, not the
recovery service UUID:

| Address | Import ID |
| --- | --- |
| `upcloud_managed_object_storage_bucket.drive[0]` | `<app-uuid>/macro-pilot-drive-documents` |
| `upcloud_managed_object_storage_user.drive[0]` | `<app-uuid>/macro-pilot-dss-objects` |
| `upcloud_managed_object_storage_policy.drive[0]` | `<app-uuid>/macro-pilot-drive-objects` |
| `upcloud_managed_object_storage_user_policy.drive[0]` | `<app-uuid>/macro-pilot-dss-objects/macro-pilot-drive-objects` |

With the feature input set, review a full locked plan: exactly four imports
with those IDs, zero creations, updates, replacements or deletions, and no
unrelated changes. Do not apply a plan that would replace the user or rewrite
the policy to make adoption succeed. After applying the approved import plan,
require a second locked plan with no changes. Separately verify bucket
versioning and every effective policy on the runtime identity: even a clean
four-import plan does not detect an extra policy attached outside this root.

## Wire the release

Create a Secret named `workspace-storage-drive-objects` in the pilot
namespace. Supply these four keys out of band. Do not put their contents in
the release ConfigMap, a rendered manifest stored in Git, or command-line
arguments.

| Key | Value |
| --- | --- |
| `AWS_ENDPOINT_URL_S3` | Bare HTTPS origin of the private S3 endpoint, on port 443. Use its certificate hostname and let DSS verify TLS. |
| `DOCUMENT_STORAGE_BUCKET` | `macro-pilot-drive-documents`. Do not reuse a media, staging or state bucket. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | The new DSS user's access key pair, not the `workspace-documents` writer's or an infrastructure key. |

Add `upcloud-workspace/pilot/drive-objects` under `components:` in the release
overlay rooted at `infra/k8s/`. Include `pilot/storage-reader` and use its
existing Cilium DNS inspection rule for DSS. Provisioning storage alone does
not enable uploads. On workers without the converter sandbox, use
`self-host/storage-api/drive-files/browser` for PDF and images. Enable the
[full Drive files component](../../../self-host/storage-api/drive-files/README.md)
instead only after a worker passes the Word conversion probe. Both profiles
use the same bucket, credentials and OpenTofu state.
Do not widen `pilot-object-egress`, which remains for `workspace-documents`.
In the private overlay, patch `matchName` to the **same exact hostname** as
in the Secret. Do not add a wildcard, IP range, port 4443, or new ingress.

```yaml
patches:
  - target: {kind: CiliumNetworkPolicy, name: pilot-dss-drive-object-egress}
    patch: |-
      - op: replace
        path: /spec/egress/0/toFQDNs/0/matchName
        value: private-objects.example.test
```

Render with `kubectl kustomize` and review the DSS Secret references and the
single FQDN TCP 443 rule. Verify the resolver still matches the Cilium DNS
policy. Neither the converter nor the browser should reach S3. Follow the
[Drive rollback instructions](../../../self-host/storage-api/drive-files/README.md#roll-back)
to stop new uploads. Keep the paired DSS reads, object component and committed
versions so existing originals and previews stay readable. Rotate by replacing
only the DSS access key pair, checking the new credential and then revoking the
old one.

## UKS node options

The recorded image pull succeeded on both pilot workers. Both denied the
nested namespace setup under `RuntimeDefault` and lacked the required
`Localhost` profile. That leaves Word uploads, folder ZIP extraction and
attachment text blocked on the current pilot workers. The browser component
serves PDF and raster uploads independently. Its bucket, scoped login, policy
and attachment are now in the original pilot state.

- A [Kubernetes `Localhost` profile](https://kubernetes.io/docs/reference/node/seccomp/)
  is a file on each worker, not a ConfigMap in the release. The
  [pinned UKS node group provider](https://github.com/UpCloudLtd/terraform-provider-upcloud/blob/v5.49.1/docs/resources/kubernetes_node_group.md)
  supports kubelet arguments and SSH key provisioning, not distributing
  seccomp profiles or installing a different runtime. Verify that the node
  administrator has a private management path and can repeat the installation
  on a replacement. Access to the UKS API is not SSH access to a worker.
  Do not use a privileged profile installer or run the parser on the relay.
- The [optional parser group](../parser-worker.tf) reserves one private
  `STARTER-2xCPU-4GB` worker. The existing application group stays at two
  nodes. The preview pod and its probe tolerate `dedicated=drive-parser:NoSchedule`;
  ordinary application pods do not. The group does **not** set the
  `workspace-drive-preview-sandbox` label, even on replacement. The preview
  pod requests 250m CPU and 256 MiB and can use up to 2 CPU and 768 MiB.
  One qualified worker does not provide failover.
- A [RuntimeClass](https://kubernetes.io/docs/concepts/containers/runtime-class/)
  requires a configured runtime handler on the node. A manifest alone cannot
  install gVisor or Kata, and a pod user namespace (`hostUsers: false`) does
  not replace the per-request Bubblewrap sandbox or the seccomp rules.
  Treat these as separate designs. The [gVisor runtime qualification](#gvisor-runtime-qualification)
  found a compatible candidate, not a live node.

Before paying for another worker, establish how the operator will provision
the sandbox on a replacement node and how the runtime will let the nested
parser mount its own private `/proc`. A disposable OCI run with the packaged
processor failed this second check under the default outer `/proc` masks.
More CPU or a seccomp profile by itself does not establish compatibility.

Once the private management path is available, set
`TF_VAR_parser_worker_ssh_public_key` to the operator's **public** Ed25519 key
(algorithm and base64 fields only). Keep all existing pilot inputs. Use the
[original locked state](../README.md#state-and-apply) and apply only a saved
plan that creates `upcloud_kubernetes_node_group.parser[0]` and changes
nothing else. Keep that input in subsequent plans while the group is wanted.
Install the reviewed runtime configuration, then run the probe below.
If qualification fails, remove the probe and leave the node unlabelled.
Unset the public-key input and review a new locked plan: it must delete only
that group. Confirm it hosts no application pods or persistent volumes before
applying, then check that the original two nodes are Ready.

Keep the full writer and processing off when the sandbox is unqualified.
Do not use `Unconfined`, extra capabilities, host volumes, a broader network
policy or the trusted-import Job to get an upload working.

### gVisor runtime qualification

On a disposable Linux host, gVisor `release-20261123.2` (`systrap`, amd64)
ran the seven processing-probe tests with the packaged worker root filesystem
at `sha256:36a588223ebaad21ecfdd9787f201d781cd1e684478a7d825689f21384f3c997`.
The OCI bundle retained the outer `/proc` masks, read-only paths, zero
capabilities, UID/GID 1000, read-only root and the test seccomp profile.
A separate control ran the same harmless `getppid` call twice: it succeeded
under the original policy and returned `EPERM` when removed from the allowlist.
The worker converted a DOCX, unpacked ZIPs, extracted PDF text and rejected
invalid inputs. This test had no network except loopback and used no UKS node.
The same seven tests also passed through `crictl` 1.36.0 and containerd
2.2.4 with the named handler, the staged `Localhost` profile, a 64 MiB
scratch mount and the release CPU and memory limits. This checked a real
CRI pod sandbox in a disposable network namespace, not UKS admission or
Cilium enforcement on a pilot node.

Prepare the dedicated node's filesystem overlay on the build machine
(Python 3.11.4+ with tar extraction filters). This does not open a connection,
read a credential, install software on the build machine or register a node:

```sh
python3 infra/k8s/upcloud-workspace/pilot/drive-objects/parser-runtime/stage.py \
  /path/to/gvisor.tar.bz2 /path/to/new-staging-directory
```

If the dedicated VM supports first-boot initialization, a private management
login isn't needed to install these files. Put `stage.py`, `containerd.toml`,
`workload-seccomp.json` and `gvisor.tar.bz2` on a read-only seed disk.
Create `SHA256SUMS` for those files. Supply its SHA-256 **independently** in
trusted initialization data, alongside the [first-boot script](parser-runtime/first-boot.sh)
and expected hostname. Mount the seed read-only and invoke
`sh first-boot.sh "$EXPECTED_HOST" "$MANIFEST_SHA256" "$SEED_MOUNT"`.
This is for a fresh machine: it refuses active kubelet/containerd services
and existing parser runtime files. It neither joins a cluster nor certifies
a worker. UKS node groups in the pinned provider have no `user_data` input.

For the existing UKS cluster, keep **provisioning** separate from **runtime
qualification**. The [node-group API](https://developers.upcloud.com/api/1.3/kubernetes#create-node-group)
accepts a storage template UUID at group creation. That does not establish
that UKS supports a private worker image or preserves it across replacement
and upgrades. Provider `5.49.1` has no node-group template input. Importing a
group created through the API would not make its custom image reproducible
in this state. Do not use an out-of-band group, an unmanaged node join, or
replace the application's NAT gateway to qualify a parser. Confirm a
supported bootstrap method for a new managed group before provisioning it.

For a dedicated node image or its administrator's bootstrap:

1. Install the **complete** pinned [upstream gVisor bundle](https://gvisor.dev/docs/user_guide/install/),
   including `containerd-shim-runsc-v1` and `gvisor-bin/`. The qualified
   amd64 `.tar.bz2` has SHA-256 `476ad90adc3eb66c825fda773a862510d521bbd06e750329c8367776abe29860`.
2. Include the [containerd v3 config fragment](parser-runtime/containerd.toml)
   in the dedicated node's existing imports. Do not replace its main config.
   Verify the merged config retains the existing default handler, registry
   and CNI settings. The staged [workload profile](parser-runtime/workload-seccomp.json)
   is deny-by-default and permits Bubblewrap's namespace and mount setup
   inside gVisor's userspace kernel. It is not a `runc` policy. Install it
   only on a dedicated node with operator-controlled pod admission; do not
   let tenants submit pods or select this profile with another runtime.
   Keep gVisor's host syscall filter and OCI workload seccomp enforcement on.
3. Register the [RuntimeClass](parser-runtime/runtime-class.yaml) only after
   the node has that handler. Use `--runtime-class drive-parser --processing`
   for the per-node probe. For the release, include the
   [pilot runtime component](parser-runtime/kustomization.yaml) after the
   full Drive component to select the same class on the serving pod. A class,
   label or local pass does not prove pod networking, CNI isolation or
   cross-user search on the installation. Do not enable employee routes
   until the installation checks below pass.

## Qualify a conversion worker

In a separately authorized qualification, use an eligible node that already
has the reviewed `Localhost` profile. In the installation overlay, pin the
same digest the probe will run, and reuse the existing pull-only Secret:

```yaml
images:
  - name: registry.invalid/workspace-drive-preview
    newName: registry.example.test/workspace-drive-preview
    digest: sha256:<manifest-digest>
patches:
  - target: {group: apps, version: v1, kind: Deployment, name: workspace-drive-preview}
    patch: |-
      - op: add
        path: /spec/template/spec/imagePullSecrets
        value: [{name: pilot-managed-registry-pull}]
```

Render the probe from the same source revision as the image. `NODE_HOSTNAME`
is the target node's `kubernetes.io/hostname` label. For the
[processing extension](../../../self-host/storage-api/drive-files/processing/README.md),
include `--processing`; omit it for the Word-only profile.

```sh
python3 infra/k8s/upcloud-workspace/pilot/tests/render_preview_probe.py \
  "$NODE_HOSTNAME" "$CONVERTER_IMAGE_BY_DIGEST" "$PULL_SECRET_NAME" --processing > "$PROBE_YAML"
kubectl -n macro-pilot create -f "$PROBE_YAML"
kubectl -n macro-pilot wait --for=condition=complete \
  job/workspace-drive-preview-probe --timeout=160s
kubectl -n macro-pilot get pods -l job-name=workspace-drive-preview-probe \
  -o 'custom-columns=NODE:.spec.nodeName,IMAGE:.status.containerStatuses[0].imageID'
kubectl -n macro-pilot logs job/workspace-drive-preview-probe
```

Run one probe at a time. Confirm the node and the running image against the
intended release. Require a completed Job and passing fixture results, not
just a successful pull or a healthy HTTP process. If the installation uses
a dedicated runtime handler, pass `--runtime-class "$PARSER_RUNTIME_CLASS"`
and set the preview Deployment's `spec.template.spec.runtimeClassName` to
that same installed class. This option does not install a handler or change
the required seccomp profile.

The probe uses the release pod's isolation and limits. It verifies DOCX
preview text and parser isolation from parent files, environment and
network. With `--processing` it also tests
ZIP acceptance and rejection and bounded PDF text extraction. It logs fixture
results without exporting a PDF. It has no Service, token, or storage
credentials and does not install profiles or label nodes.

On failure, inspect Job and Pod events and leave the node unlabelled. Delete
only the probe resources created by this run with
`kubectl -n macro-pilot delete --ignore-not-found -f "$PROBE_YAML"`. The Job's
TTL does not remove the probe ConfigMap or NetworkPolicy. Label only passing
nodes. Retest after replacement, runtime or profile changes. Test peer-only
ingress and denied egress under the site's Cilium policy and run the paired
browser and DSS checks before opening any employee routes. The Job only tests
the parser and its inner sandbox; a deny policy in the render does not prove
Cilium enforced it.

## Offline qualification

Run these commands in a **disposable copy** of `pilot/` with no credentials or
backend files. `tofu init -backend=false` downloads the locked provider if it
is not cached. `tofu test` uses a mock provider and plan-only runs.

```sh
tofu init -backend=false -lockfile=readonly
tofu validate
tofu test
```

From the checkout, with Python, `PyYAML` and a current `kubectl` client. These
tests render in a temporary directory without talking to the cluster:

```sh
tests=infra/k8s/upcloud-workspace/pilot/tests
timeout 30s python3 -B "$tests/test_drive_object_overlay.py"
timeout 10s python3 -B "$tests/test_render_preview_probe.py"
```

For a real S3 protocol check, save `tofu test -json -verbose` from the
disposable copy, then run the loopback test from the checkout. It requires
`boto3`, the RustFS binary (tested with 1.0.6), and its `rc` CLI (tested
with 0.1.38). It starts its own temporary server, attaches the actual two
planned policies to throwaway users, and checks signed writes, range reads,
and denied prefixes and bucket operations. It also replays exact-version
deletion of the original DOCX and converted preview after an interrupted
attempt and checks that newer versions and adjacent keys survive. The
version-read opt-in also checks a pinned copy, a conditional destination
write and recovery of its exact version after losing the PUT receipt.
The test never connects to a configured S3 endpoint.

```sh
RUSTFS_BIN=/path/to/rustfs RUSTFS_RC_BIN=/path/to/rc \
  python3 infra/k8s/upcloud-workspace/pilot/tests/test_drive_object_store.py < plan.jsonl
```

This does not qualify UpCloud's IAM enforcement or the cluster's Cilium
policy. In a separately authorized rollout, repeat the positive and negative
S3 checks with disposable objects using the scoped UpCloud credential. Verify
that deleting only the returned test version leaves another version readable
and does not create a delete marker. Confirm denies for unauthenticated
requests and DSS access to the other buckets. Do not relax permissions to
make a failed check pass.
