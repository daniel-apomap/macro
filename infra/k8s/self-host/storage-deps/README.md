# Storage dependencies

This layer runs one Dragonfly instance and one Apache Kafka KRaft broker in
the `macro-pilot` namespace. It does not own the Namespace, PostgreSQL,
object storage or the services that use them. Add `self-host/storage-deps` to
`resources` in the release overlay. Together the pods request 350m CPU,
768 MiB of memory and 288 MiB of ephemeral storage.

| Service | Pod label | Client setting |
| --- | --- | --- |
| `workspace-dragonfly` | `app: workspace-dragonfly` | `REDIS_URI=redis://workspace-dragonfly:6379` |
| `workspace-kafka` | `app: workspace-kafka` | `KAFKA_BROKERS=workspace-kafka:9092` |

Both listeners are plaintext without application authentication; rely on the
NetworkPolicies and limit who can create or label pods. The base admits only
`app: workspace-storage`; other components add their own client policies.
Kafka's controller and internal listener bind to loopback. Keep
`ENVIRONMENT=prod` and the storage release's explicit private Kafka mode: the
broker address alone does not switch off hosted Kafka authentication.

## Durability

- **Dragonfly** snapshots to a 1 GiB volume every minute and reloads it on
  restart, standing in for upstream's MemoryDB. Writes after the last
  snapshot are lost on a crash. It rejects writes at its 256 MiB memory
  threshold rather than evicting keys.
- **Kafka** in this base uses a 1 GiB `emptyDir`, which loses records,
  offsets and KRaft metadata with the Pod. The pilot runs the retained
  [`kafka-durable`](kafka-durable/README.md) component instead; keep it in
  every release. Default topic retention is six hours or 32 MiB per
  partition; monitor disk use.
- Neither has replicas or failover, and a retained volume is not a backup.

## Images

The base pins the OCI indexes for Dragonfly `v2.1.0` and Kafka `3.9.1`.
Mirror the linux/amd64 manifests into the private registry by digest and pin
`newName` and `digest` in the overlay:

```sh
mirror=${PILOT_REGISTRY:?set PILOT_REGISTRY}
dragonfly=sha256:1936953db764986adfdcc8ffd347e50665299ad0c1e761c8fe2b888330821022
kafka=sha256:5862db4a63a6dd7d46fd14771b10a1b39e069c2c47f17d8e4640f960720a0ead
skopeo copy --preserve-digests \
  "docker://ghcr.io/dragonflydb/dragonfly@$dragonfly" "docker://$mirror/dragonfly:v2.1.0"
skopeo copy --preserve-digests \
  "docker://docker.io/apache/kafka@$kafka" "docker://$mirror/kafka:3.9.1"
```

Attach `pilot-managed-registry-pull` to both Deployments.

## Topics

Kafka auto-creates topics, but services fetch topic metadata at startup and
consumers log errors while a topic is missing. Create every topic declared in
`crates/platform/events/macro_event_topics/src/lib.rs` on a fresh broker and after an upstream
sync adds one. Creating a missing topic is safe; never recreate topics to fix
a durable broker after a restart or migration.

```sh
topics=$(grep -oE 'Topic => "macro\.[a-z_]+"' crates/platform/events/macro_event_topics/src/lib.rs |
  grep -oE 'macro\.[a-z_]+' | grep -vx macro.example | tr '\n' ' ')
# The broker image has no env binary; set the heap through sh.
kubectl -n macro-pilot exec deploy/workspace-kafka -- sh -c "for t in $topics; do
  KAFKA_HEAP_OPTS=-Xmx128m /opt/kafka/bin/kafka-topics.sh --bootstrap-server 127.0.0.1:29092 \
    --create --if-not-exists --partitions 1 --replication-factor 1 --topic \$t; done"
```

From a temporary `app: workspace-storage` pod, check a Redis `PING` and a
Kafka metadata request; from an unlabelled pod, connections to both Service
IPs must fail.
