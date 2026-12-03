# Retained Kafka disk

This component keeps the single `workspace-kafka` Deployment, Service,
listeners, cluster and node IDs and image, and moves the broker's log to the
`workspace-kafka-data` claim ([`claim.yaml`](claim.yaml): 4 GiB,
`upcloud-block-storage-maxiops-encrypted`, `ReadWriteOncePod`, `Retain`). The
pilot already runs it; keep it in every release overlay and keep the claim out
of release pruning. Never reapply the base's `emptyDir` broker over it.

The broker refuses to format a blank claim, so the claim must be populated
from an existing broker. The base still renders `emptyDir` so an unrelated
release cannot start a migration, and the durable Deployment adds an immutable
selector, so a normal apply over the legacy one fails; do not force-replace it.

## Migrating a populated broker

Get approval for the volume cost and a maintenance window first. Use a Bash
shell with `set -euo pipefail` and an explicit, approved kube context.

1. **Preflight.** Confirm exactly one Ready legacy broker and record its Pod
   name, UID, image digest, ReplicaSets and node. Check the storage class
   (`storage.csi.upcloud.com`, `tier: maxiops`, `encryption: data-at-rest`,
   `reclaimPolicy: Retain`). Measure `du -sb /var/lib/kafka/data`; the claim
   needs room for the archive and the extracted log. Render a private copy of
   the overlay with this component and keep only the `Deployment` and
   generated `workspace-kafka-disk-*` ConfigMap as the apply file.
2. **Stage.** Apply `claim.yaml` alone, then a copy of
   [`import-pod.yaml`](import-pod.yaml) with the broker's image digest and pull
   Secret. Verify the bound PV. Attach the read-only reader to the **same**
   source Pod with `kubectl debug --custom=source-profile.yaml` (never add a
   sidecar or restart the Pod).
3. **Fence.** Stop all producers and consumers (`workspace-storage`,
   `workspace-notification`, operator Jobs), wait for in-flight work, and set
   `spec.ingress: []` on every Kafka allow policy. Record broker metadata
   over `127.0.0.1:29092`: `meta.properties`, quorum status, topic
   descriptions, earliest and latest offsets and consumer group offsets.
4. **Copy.** Delete the legacy Deployment and its ReplicaSets with
   `--cascade=orphan`, checking after each step that the Pod's UID is
   unchanged and it has no owner. Stop Kafka with [`disk.sh`](disk.sh)
   `stop-source`, confirm a clean shutdown in the logs, then `checksum` and
   `export` from the reader into an approved encrypted backup location outside
   the cluster and verify the SHA-256.
5. **Import.** `disk.sh import "$sha"` in the helper with the source
   `CLUSTER_ID` and `KAFKA_NODE_ID`. It verifies bytes, identity and the
   shutdown marker and refuses to overwrite a disk. Delete the helper.
6. **Switch.** Relabel the orphaned source Pod `app=workspace-kafka-source`,
   apply only the prepared broker and ConfigMap, and wait for one Ready
   endpoint. Compare cluster, node and directory IDs, topic IDs, partitions
   and all offsets with step 3. Do not create topics, reset offsets or publish
   probes to pass this check.
7. **Finish.** Delete the source Pod, record the component in the overlay
   and the claim in the inventory, restore the Kafka allow rules and client
   replicas, and refresh backups.

## Rollback

- **Before clients resume:** remove the durable Deployment (keep the PVC),
  relabel the source Pod `app=workspace-kafka`, restore write access to its
  `server.properties` through the reader, and let kubelet restart Kafka there.
  A retry then needs a new capture and an unused claim.
- **Without the source Pod:** restore the verified archive to an unused
  retained claim before starting a broker.
- **After writes resume:** keep the claim; on its loss, use the latest
  independent backup. Never reformat or clear data to make Kafka Ready.

## Rehearsal

[`test-migration.sh`](test-migration.sh) runs the whole procedure on a
disposable cluster with the CSI hostpath driver and synthetic data:

```sh
bash infra/k8s/self-host/storage-deps/kafka-durable/test-migration.sh \
  "$fixture_kubeconfig" "$fixture_context" "$fixture_storage_class"
```
