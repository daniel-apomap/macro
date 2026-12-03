# Pilot storage dependencies

This layer runs one Dragonfly instance and one Apache Kafka KRaft broker and
controller. It targets the existing `macro-pilot` namespace. It does not own
the Namespace, PostgreSQL, object storage, or the `workspace-storage` Deployment.

## Render

```sh
kubectl kustomize infra/k8s/self-host/storage-deps
```

Add `self-host/storage-deps` to `resources` in the pilot release overlay when
the overlay is at the top of a copy of `infra/k8s/`. Keep the pilot isolation
policy. The dependencies have their own ingress allowlists and deny outbound
connections. Before applying, check the worker capacity. Together the pods
request 350m CPU, 768 MiB of memory, and 288 MiB of node ephemeral storage.
Dragonfly snapshots to a 1 GiB volume every minute and reloads it on restart,
standing in for upstream's durable MemoryDB. For an
existing pilot, use the [Kafka durability runbook](kafka-durable/README.md) to
move Kafka state to a retained volume without losing the old Pod's data. The
component is opt-in. Do not use a routine release apply for the first cutover.

## Workspace storage wiring

Put `app: workspace-storage` on the client **pods**, in `macro-pilot`. Both
Services have type `ClusterIP`. The Deployment and Service share a name, and
the Service selects the following pod label:

| Deployment and Service | Dependency pod label | Storage configuration |
| --- | --- | --- |
| `workspace-dragonfly` | `app: workspace-dragonfly` | `REDIS_URI=redis://workspace-dragonfly:6379` |
| `workspace-kafka` | `app: workspace-kafka` | `KAFKA_BROKERS=workspace-kafka:9092` |

Keep `ENVIRONMENT=prod` and enable the storage release's explicit private
Kafka mode. The broker address alone does not switch off the hosted Kafka
authentication mode. Dragonfly here is for `REDIS_URI`, not the TLS snapshot
cache used by `SNAPSHOT_CACHE_URL`.

Both client listeners are plaintext and have no application authentication.
Use them only in this isolated pilot with a NetworkPolicy-capable CNI. Limit
who can create or label pods in `macro-pilot`. Only same-namespace pods with
`app: workspace-storage` are allowed to connect. The storage egress policy
allows the two service ports and TCP/UDP 53 to `kube-dns` or `coredns` pods in
`kube-system`. Use separate policies for other storage destinations. Kafka
advertises `workspace-kafka:9092` to clients. Its controller and internal
broker listener bind to loopback only. No connection gateway access is granted.

## Mirror the images

The base pins the OCI indexes for Dragonfly `v2.1.0` and Apache Kafka `3.9.1`.
The digests match the tag manifest responses from the
[GHCR registry API](https://ghcr.io/v2/dragonflydb/dragonfly/manifests/v2.1.0)
and [Docker Hub registry API](https://registry-1.docker.io/v2/apache/kafka/manifests/3.9.1).
For Linux/amd64 workers, mirror the verified child manifests into the
existing registry. Authenticate Skopeo separately and set `PILOT_REGISTRY`
to the destination registry and repository prefix.

```sh
mirror=${PILOT_REGISTRY:?set PILOT_REGISTRY}
dragonfly=sha256:1936953db764986adfdcc8ffd347e50665299ad0c1e761c8fe2b888330821022
kafka=sha256:5862db4a63a6dd7d46fd14771b10a1b39e069c2c47f17d8e4640f960720a0ead
skopeo copy --preserve-digests \
  "docker://ghcr.io/dragonflydb/dragonfly@$dragonfly" "docker://$mirror/dragonfly:v2.1.0"
skopeo copy --preserve-digests \
  "docker://docker.io/apache/kafka@$kafka" "docker://$mirror/kafka:3.9.1"
skopeo inspect --raw "docker://$mirror/dragonfly:v2.1.0" | sha256sum
skopeo inspect --raw "docker://$mirror/kafka:3.9.1" | sha256sum
```

Check that each destination hash equals its source hash. Pin the mirror
repository and verified digest, not the copy tag. For the authenticated
pilot registry, attach the existing pull Secret to both Deployments. Merge
these entries into the release overlay's Kustomization:

```yaml
images:
  - name: ghcr.io/dragonflydb/dragonfly
    newName: registry.example.invalid/macro-pilot/dragonfly
    digest: sha256:1936953db764986adfdcc8ffd347e50665299ad0c1e761c8fe2b888330821022
  - name: docker.io/apache/kafka
    newName: registry.example.invalid/macro-pilot/kafka
    digest: sha256:5862db4a63a6dd7d46fd14771b10a1b39e069c2c47f17d8e4640f960720a0ead
patches:
  - target: {group: apps, version: v1, kind: Deployment, name: "workspace-(dragonfly|kafka)"}
    patch: |
      - op: add
        path: /spec/template/spec/imagePullSecrets
        value: [{name: pilot-managed-registry-pull}]
```

Render the release overlay and check both image references and pull Secret
before reviewing the deployment diff.

## Pilot checks and limits

Wait for both Deployments to roll out. Kafka auto-creates topics with
replication factor 1, but storage fetches topic metadata at startup. For a
fresh, intentionally empty broker, create the startup topics before starting
storage. Do not recreate topics to fix a missing topic after a durable broker
restart or migration. DSS consumers (webhook stream, activity
materializer and others) subscribe to many of the topics declared in
`crates/macro_event_topics/src/lib.rs` and log errors while any is missing.
After an upstream sync, create newly declared topics the same way; creating a
missing one on an existing broker is safe because no data depends on it. Run this from an operator shell for a fresh broker:

```sh
kubectl -n macro-pilot rollout status deployment/workspace-dragonfly
kubectl -n macro-pilot rollout status deployment/workspace-kafka
topics=$(grep -oE 'Topic => "macro\.[a-z_]+"' crates/macro_event_topics/src/lib.rs |
  grep -oE 'macro\.[a-z_]+' | grep -vx macro.example | tr '\n' ' ')
# The broker image has no env binary; set the heap through sh.
kubectl -n macro-pilot exec deploy/workspace-kafka -- sh -c "for t in $topics; do
  KAFKA_HEAP_OPTS=-Xmx128m /opt/kafka/bin/kafka-topics.sh --bootstrap-server 127.0.0.1:29092 \
    --create --if-not-exists --partitions 1 --replication-factor 1 --topic \$t; done"
```

From a temporary `app: workspace-storage` pod, check a Redis `PING` and a
Kafka metadata request through the Services. Repeat TCP connection checks
against both Service IPs from an unlabelled pod. Connections must fail
without relying on DNS being blocked. Remove the probe pods afterwards.

Dragonfly writes no snapshots. Any Dragonfly process restart loses its
keys, streams, and consumer groups. It rejects writes at its 256 MiB memory
threshold rather than evicting keys. Kafka uses a 384 MiB JVM heap and a
1 GiB node-local `emptyDir` in the legacy base. A container restart can reuse
it, but loss of the Pod loses records, consumer offsets, and KRaft metadata.
The optional retained Kafka claim preserves that state across Pod replacements.
Kafka's default user-topic retention is six hours or 32 MiB per partition.
Segment deletion is asynchronous and does not cap total disk use. Monitor the
disk budget even for short pilot runs. Neither dependency has replicas or
automatic failover. Retained storage is not a backup.
