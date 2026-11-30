# Migrate the private pilot Kafka disk

This component keeps the single `workspace-kafka` Deployment, Service,
listeners, KRaft cluster and node IDs, and Kafka 3.9.1 image. It changes only
the broker's disk and startup command. It will not format a blank claim. The
base still renders the legacy `emptyDir` so an unrelated release cannot start
the migration. Kubernetes rejects a normal in-place apply over the legacy
Deployment because the durable Deployment adds an immutable selector. Do not
force-replace it. This procedure is for a populated broker, not a fresh install.

## Storage and approval

- Request **one 4 GiB** filesystem claim using
  `upcloud-block-storage-maxiops-encrypted` and `ReadWriteOncePod`. The PVC is
  separate from the workload overlay and must not be included in release
  pruning. No storage is created by rendering or enabling the component alone.
- UpCloud documents a [1 GiB block volume minimum](https://upcloud.com/docs/products/block-storage/)
  and the [CSI driver has the same minimum](https://github.com/UpCloudLtd/upcloud-csi/blob/v1.5.2/internal/controller/controller_utils.go#L21-L31).
  The example claims and the 10 GB minimum on the
  [pricing change notice](https://upcloud.com/global/pricing/2026-11-16/#block-storage)
  do not establish a UKS minimum. Check the pilot's actual CSI version and
  confirm the requested size with UpCloud before approval if the account
  reports a different minimum. Do not increase the claim without new approval.
- Before booking maintenance, measure the apparent source size with
  `du -sb /var/lib/kafka/data` in the legacy container. Allocated blocks alone
  can undercount what `tar` copies. The approved off-cluster backup location
  needs space for a full archive. The claim needs space for the archive **and**
  the extracted log at import, plus filesystem and operating headroom. The
  legacy 1 GiB limit is not a sizing rule for higher traffic.
- Use the [pilot worker zone](../../../upcloud-workspace/pilot/main.tf). UpCloud
  [offers MaxIOPS there](https://upcloud.com/docs/products/block-storage/availability/);
  an attached volume cannot follow a broker to another zone. The published
  [MaxIOPS rate](https://upcloud.com/global/products/block-storage/) puts 4 GiB
  at about €0.88 (US$1) for 30 days before taxes or backups. Encryption is free.
  Confirm the account currency and per-GiB hourly rate for the zone in the
  Control Panel or [price API](https://developers.upcloud.com/api/1.3/price).
  Get approval for four times that rate before creating the claim. A
  [detached volume still incurs charges](https://upcloud.com/docs/guides/managing-storage-devices/).
- Coordinate a write and consumer maintenance window with the release owner.
  Pause controllers or automation that could recreate the legacy broker or
  resume its clients. Keep the source node in service. During verification the
  source Pod can still reserve resources, so budget for one extra Kafka Pod
  (250m CPU, 512 MiB memory, 256 MiB ephemeral storage requested) and the copy
  helper. This is one broker, not HA. Schedule downtime from the client pause
  until the clients pass their health checks after restart. Set a decision
  deadline that leaves time for rollback. Use measured source bytes, archive
  transfer and import time, CSI attach time and client recovery to size the
  window. A rollout timeout is not the downtime budget. Keep an independent
  backup and monitor disk headroom and retention.

## Preflight without restarting Kafka

Only read-only checks and the private render precede approval. The owner must
approve the volume cost and the timing for live changes, including staging the
import Pod and attaching the reader. Stage those before the client pause.

1. Use an explicit operator context and confirm it targets the intended pilot.
   Save the release overlay inputs and render, Kafka Deployment and ReplicaSet
   inventory, client replica counts and Kafka network policies. Verify there
   is exactly one Ready legacy broker and record its Pod name and UID, Kafka
   image digest, ReplicaSet owner and node. Inspect the actual Pod for the
   legacy `data` and `config` mounts and image pin. Stop if the running image
   or storage layout differs from the documented Apache JVM image and legacy
   manifest.
   Inspect the provider-managed [encrypted StorageClass](https://upcloud.com/docs/products/managed-kubernetes/encrypted-clusters/)
   and the worker CSI registration:

   ```sh
   kubectl --context "$approved_context" version
   kubectl --context "$approved_context" get storageclass upcloud-block-storage-maxiops-encrypted -o yaml
   kubectl --context "$approved_context" get csidriver storage.csi.upcloud.com -o yaml
   kubectl --context "$approved_context" get csinodes \
     -o 'custom-columns=NODE:.metadata.name,DRIVERS:.spec.drivers[*].name'
   ```

   Require provisioner `storage.csi.upcloud.com`, `tier: maxiops`,
   `encryption: data-at-rest` and `reclaimPolicy: Retain`. Note
   `volumeBindingMode` and any topology restrictions. Verify the driver is
   registered on eligible workers in the same UpCloud zone and supports
   filesystem ownership via `fsGroup` (`fsGroupPolicy: File`). Use Kubernetes
   1.29 or later and `kubectl` with `debug --custom` support. Check the
   managed CSI sidecar versions for [Kubernetes `ReadWriteOncePod` support](https://kubernetes.io/blog/2023/12/18/read-write-once-pod-access-mode-ga/):
   `csi-provisioner` 3.0.0+, `csi-attacher` 3.3.0+ and `csi-resizer` 1.3.0+.
   If those workloads are not visible, confirm their versions with UpCloud.
   Stop if the class is missing or does not match. Do not modify the shared
   class, fall back to an unencrypted class, or install a second CSI driver.
2. In a private **copy** of the release overlay, with its existing
   `self-host/storage-deps` resource, add:

   ```yaml
   components:
     - self-host/storage-deps/kafka-durable
   ```

   Render with `kubectl kustomize`. Prepare an apply file with **only** the
   rendered `Deployment/workspace-kafka` and generated
   `ConfigMap/workspace-kafka-disk-*`. Check the image and pull Secret against
   the running broker. Check `replicas: 1`, `strategy: Recreate`, the same
   Service selector and IDs, and the extra Deployment selector
   `workspace-kafka-storage: durable`. Check that the Pod uses the exact
   hashed ConfigMap name in the same namespace and mounts the named claim
   instead of a data `emptyDir`. Do not apply it yet.
3. After approval, apply [`claim.yaml`](claim.yaml) on its own. Do not use any
   previously populated claim as a staging target. In a local copy of
   [`import-pod.yaml`](import-pod.yaml), set the broker's verified mirror digest
   and its existing `imagePullSecrets`. Apply the helper Pod, not the durable
   broker. A `WaitForFirstConsumer` claim stays `Pending` until the scheduler
   places the helper; do not set `spec.nodeName` on the helper.
   Verify the bound PV has `Retain`, the expected CSI driver and class,
   `ReadWriteOncePod`, `Filesystem`, `4Gi`, and topology that matches the
   eligible workers. Record its name and CSI volume handle, and confirm that
   the UpCloud device is 4 GiB of encrypted MaxIOPS in the expected zone.
   Verify the helper is Running, is not selected by the Kafka Service, and
   has a writable `/kafka-disk` with enough free space. The helper runs as
   UID/GID 1000 and never runs a broker. If binding or attachment fails or the
   volume does not match the approved claim, stop before pausing any client.
4. Check permission for `pods/exec` and `pods/ephemeralcontainers` and rehearse
   the procedure in a disposable cluster. Attach the reader to the **same**
   source Pod before shutdown. Its image must be the exact approved digest.
   Do not add a sidecar to the Deployment or delete the Pod to add a mount.

   In the commands below, `k` runs `kubectl --context "$approved_context"
   -n macro-pilot`. Use a Bash operator shell that stops on errors
   (`set -euo pipefail`), and set `dir` to this runbook directory, `source`
   to the original Pod name, `source_uid` to its UID, and `image` to its pinned
   image reference. Set `backup` to a new directory on approved encrypted
   backup storage outside the cluster, with access restricted to the operator.
   Do not put raw data or Kafka inventory into a release artifact.

   ```sh
   umask 077
   disk=$(cat "$dir/disk.sh")
   k debug "$source" --image="$image" --container=kafka-source-reader \
     --profile=restricted --custom="$dir/source-profile.yaml" \
     -- /bin/sh -c 'exec sleep 86400'
   k wait "pod/$source" --timeout=2m \
     --for='jsonpath={.status.ephemeralContainerStatuses[?(@.name=="kafka-source-reader")].state.running.startedAt}'
   k exec "$source" -c kafka-source-reader -- sh -ec \
     'test -r /source/meta.properties && test -w /source-config/server.properties'
   ```

## Fence, copy, verify, switch

1. Put the writing application paths in maintenance. Drain Kafka producers
   and consumers, including `workspace-storage` and `workspace-notification`,
   then stop their Pods and verify none remain. Include any operator Jobs or
   other clients allowed by the installation. Wait for in-flight sends and
   commits; check application outbox/backlog and any publish failures. Block
   Kafka ingress by temporarily setting `spec.ingress: []` in
   `workspace-kafka-private`, `workspace-notification-kafka-ingress` if
   installed, and any other matching policy. Keep the policies and their
   `Ingress` policy type. NetworkPolicies are additive; a new deny policy
   alone does not remove an existing allow. Keep the namespace's default deny
   in effect even after the original Pod is relabelled. Verify the fence against
   the broker Pod IP as well as the Service; close any admin forwarding sessions.
   Keep this fence and the client pause through verification. Do not
   acknowledge writes that bypass the paused producers.
2. From the source container on `127.0.0.1:29092`, record metadata before
   shutdown. Collect `/var/lib/kafka/data/meta.properties` including `directory.id`,
   `kafka-metadata-quorum.sh describe --status`, `kafka-topics.sh --describe`,
   `kafka-get-offsets.sh --time earliest` and `--time latest`, and
   `kafka-consumer-groups.sh --all-groups --describe --offsets`. Pass
   `--bootstrap-server 127.0.0.1:29092` to each command. Use
   `env KAFKA_HEAP_OPTS=-Xmx128m` when running each CLI in the broker
   container, as in the [pilot checks](../README.md#pilot-checks-and-limits).
   Keep topic IDs, partition sets/ranges and
   `(group, topic, partition, current offset)`; member IDs and KRaft epochs
   can change at restart. Record the source
   `CLUSTER_ID` and `KAFKA_NODE_ID` for the import. Check actual topic retention
   overrides and plan a verification window that will not cross expiration
   for data being checked. If retention would invalidate the comparison,
   do not cut over without a separate approved retention plan.
3. Prevent a controller from starting a fresh `emptyDir` broker during the
   window. With reconciliation stopped, delete the **legacy** Deployment
   with `--cascade=orphan`. Delete its recorded ReplicaSets, including old
   zero-replica ones, with `--cascade=orphan`. Confirm the original Pod by UID
   after each step. The original Pod must have no owner, no deletion timestamp
   and no replacement. Do not run this if the controller or Pod inventory
   changed unexpectedly.

   ```sh
   k delete deployment workspace-kafka --cascade=orphan --timeout=2m
   test "$(k get pod "$source" -o jsonpath='{.metadata.uid}')" = "$source_uid"
   # Use only the ReplicaSet names recorded as owned by that Deployment.
   k delete replicaset "${legacy_sets[@]}" --cascade=orphan --timeout=2m
   test "$(k get pod "$source" -o jsonpath='{.metadata.uid}')" = "$source_uid"
   test -z "$(k get pod "$source" -o jsonpath='{.metadata.ownerReferences[*].uid}')"
   test -z "$(k get pod "$source" -o jsonpath='{.metadata.deletionTimestamp}')"
   ```

   Signal Kafka only after its generated config file is made read-only. The
   3.9.1 launcher cannot regenerate it, so kubelet restarts fail before they
   can open the log. The reader uses a separate read-only mount of that same
   `emptyDir`. Check that the old Kafka process shut down cleanly in the
   container's logs and its ports closed. A setup error on the subsequent
   restart about `server.properties` is expected. A missing shutdown marker,
   changed UID or unexpectedly running broker is a stop.

   ```sh
   k logs "$source" -c kafka --follow >"$backup/source-shutdown.log" &
   shutdown_log=$!
   k exec "$source" -c kafka -- sh -ec "$disk" -- stop-source
   wait "$shutdown_log"
   # Inspect that log for a clean shutdown before exporting.
   sha=$(k exec "$source" -c kafka-source-reader -- sh -ec "$disk" -- checksum)
   sha=${sha%% *}
   k exec "$source" -c kafka-source-reader -- sh -ec "$disk" -- export >"$backup/kafka.tar"
   printf '%s  %s\n' "$sha" "$backup/kafka.tar" | sha256sum -c -
   test "$(k get pod "$source" -o jsonpath='{.metadata.uid}')" = "$source_uid"
   ```

   Confirm the backup storage committed the archive and save the hash
   separately with the backup inventory. This copies the entire quiesced log
   directory, including dotfiles, internal offsets and transaction state, plus
   KRaft and user topics. It is not a producer replay.
4. Import from that backup with the source values `cluster_id` and `node_id`.
   The helper checks the incoming bytes, identity and clean shutdown marker.
   It syncs a staging directory before publishing the disk with an atomic
   rename. It refuses to overwrite an existing disk. Do not add the startup
   seal manually. If interrupted, check whether `data/` was published and if
   the archive is intact before taking any action. Do not remove a populated
   `data/` directory to retry.

   ```sh
   k exec -i workspace-kafka-import -- env CLUSTER_ID="$cluster_id" KAFKA_NODE_ID="$node_id" \
     sh -ec "$disk" -- import "$sha" <"$backup/kafka.tar"
   k delete pod workspace-kafka-import --timeout=2m
   ```

5. Keep the original Pod offline and remove it from the Service selector.
   Verify its UID and shutdown fence once more (the reader's `checksum`
   must still match). Relabel the original Pod only **after** orphaning it.
   Apply only the prepared broker and ConfigMap, not the whole release. Wait
   for a single Ready broker on the claim. Do not force-delete a Pod using
   the claim or attach a second mount during recovery.

   ```sh
   now=$(k exec "$source" -c kafka-source-reader -- sh -ec "$disk" -- checksum)
   test "${now%% *}" = "$sha"
   test "$(k get pod "$source" -o jsonpath='{.metadata.uid}')" = "$source_uid"
   k label "pod/$source" app=workspace-kafka-source --overwrite
   k apply -f "$broker_only_render"
   k rollout status deployment/workspace-kafka --timeout=5m
   ```

6. On the new broker, repeat the metadata commands over loopback. Read
   `meta.properties` at `/kafka-disk/data` this time. Compare all three IDs
   (cluster, node, directory), topic IDs and partitions, earliest and latest
   offsets, and committed offsets. Check broker logs and available disk.
   Inspect EndpointSlices and check there is only the new Ready endpoint.
   Recheck the client fence. Do not create startup topics, reset offsets or
   publish probe records to pass this gate. Keep clients paused on a mismatch.
   Do not confuse regular retention with a successful comparison.
7. After acceptance, delete the fenced original Pod normally and wait for
   it to be gone. Its `emptyDir` is now gone too. Do not later apply a legacy
   render or force-replace the durable Deployment. Record the durable component
   in the release overlay and the claim and PV in the separate inventory
   **before** resuming reconciliation. Restore the saved Kafka allow rules and
   client replicas. Remove application maintenance only after dependency health
   checks pass. Check backlog and consumer lag.
   Refresh backup coverage for the durable broker; the migration archive
   does not contain writes accepted after it was made.

## Rollback and incident recovery

- **Before clients resume, with the original Pod intact:** Keep clients and
  broker ingress fenced. Stop and remove the durable Deployment if applied,
  wait for **all** its Pods to leave, and keep the PVC. Verify the original
  UID and checkpoint, relabel it `app=workspace-kafka` and restore
  `chmod u+w /source-config/server.properties` via `kafka-source-reader`.
  Kubelet can retry Kafka in that original Pod. Compare the same inventory
  and check the endpoint before reopening traffic. This is temporarily an
  unmanaged Pod. Do not recreate the legacy Deployment while it is running
  or remove it to restore management. Keep reconciliation paused and
  schedule a retry. If writes resume on this Pod, the archive and staged
  claim are now stale; a retry needs a new offline capture and new unused
  target (or a separately approved recovery of the old claim).
- **Without the original Pod:** Keep clients fenced. Use the retained PVC,
  or restore the verified offline archive to an unused retained claim before
  starting the broker. An `emptyDir` restart cannot recover the source.
- **After writes resume on the claim:** Roll back application/configuration
  changes with the same retained claim and compatible Kafka image. If the
  claim is lost, stop clients and use the latest independently verified
  backup/snapshot and its known recovery point. Neither a pre-cutover archive
  nor the original Pod contains later writes. Never reformat, clear or
  silently restore older data to make Kafka Ready.

Kafka's retention and flush rules are unchanged. A retained volume does not
provide replication, protection from every abrupt node failure, or recovery
after loss of the volume itself.

## Disposable rehearsal

Use an isolated cluster with the CSI [hostpath test driver](https://github.com/kubernetes-csi/csi-driver-host-path)
and a `Retain` StorageClass with `Immediate` or `WaitForFirstConsumer` binding.
The test refuses other provisioners. It creates and deletes its own namespace
and uses only synthetic data. The `Retain` volume persists until the disposable
cluster or fixture disk is removed. Do not point this at the pilot. This test
does not verify the UpCloud CSI driver, encryption, billing, worker topology
or pilot client downtime.

```sh
bash infra/k8s/self-host/storage-deps/kafka-durable/test-migration.sh \
  "$fixture_kubeconfig" "$fixture_context" "$fixture_storage_class"
```
