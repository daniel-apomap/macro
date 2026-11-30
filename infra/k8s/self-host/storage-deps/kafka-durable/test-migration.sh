#!/usr/bin/env bash
# Requires a disposable Kubernetes cluster with the hostpath CSI test driver.
set -euo pipefail

kubeconfig=${1:?pass a kubeconfig for the disposable cluster}
context=${2:?pass the disposable context explicitly}
storage_class=${3:?pass its Retain hostpath CSI StorageClass}
dir=$(realpath "$(dirname "$0")")
scratch=$(mktemp -d)
namespace="kafka-durability-${scratch##*.}"
namespace=${namespace,,}

cluster() { kubectl --kubeconfig "$kubeconfig" --context "$context" "$@"; }
k() { cluster -n "$namespace" "$@"; }
cleanup() {
    cluster delete namespace "$namespace" --ignore-not-found --wait=false
    rm -rf "$scratch"
}
rejects() {
    local expected=$1 output
    shift
    if output=$("$@" 2>&1) || ! grep -Fq "$expected" <<<"$output"; then
        printf 'Expected failure containing %s:\n%s\n' "$expected" "$output" >&2
        exit 1
    fi
}
broker() {
    k exec "$1" -c kafka -- env KAFKA_HEAP_OPTS=-Xmx128m "/opt/kafka/bin/$2.sh" \
        --bootstrap-server 127.0.0.1:29092 "${@:3}"
}
single_pod() {
    k get pod -l "$1" -o jsonpath='{.items[0].metadata.name}'
}
uid() { k get pod "$1" -o jsonpath='{.metadata.uid}'; }
inventory() {
    local pod=$1 prefix=$2
    # Expand KAFKA_LOG_DIRS in Kafka's container, not in this shell.
    # shellcheck disable=SC2016
    k exec "$pod" -c kafka -- sh -ec 'cat "$KAFKA_LOG_DIRS/meta.properties"' >"$prefix.meta"
    broker "$pod" kafka-topics --describe | sort >"$prefix.topics"
    broker "$pod" kafka-get-offsets --time earliest | sort >"$prefix.earliest"
    broker "$pod" kafka-get-offsets --time latest | sort >"$prefix.latest"
    broker "$pod" kafka-consumer-groups --all-groups --describe --offsets |
        awk '$1 == "durability-fixture" && $2 == "durability-fixture" {print $1, $2, $3, $4}' |
        sort >"$prefix.groups"
}
check_data() {
    inventory "$1" "$scratch/check"
    for part in meta topics earliest latest groups; do
        diff -u "$scratch/source.$part" "$scratch/check.$part"
    done
    broker "$1" kafka-console-consumer --topic durability-fixture --partition 0 \
        --offset earliest --max-messages 3 --timeout-ms 5000 >"$scratch/check.records"
    diff -u "$scratch/records" "$scratch/check.records"
}
prepare_import_pod() {
    cluster patch --local --type=merge -f "$dir/import-pod.yaml" \
        -p "{\"metadata\":{\"namespace\":\"$namespace\"}}" -o yaml | k apply -f -
    k wait --for=condition=Ready pod/workspace-kafka-import --timeout=2m
    k exec workspace-kafka-import -- test -w /kafka-disk
}
stop_source() {
    k exec "$source" -c kafka -- sh -ec "$disk" -- stop-source
    k wait --for='jsonpath={.status.containerStatuses[0].state.waiting.reason}=CrashLoopBackOff' \
        "pod/$source" --timeout=2m
}
start_durable() {
    k apply -f "$scratch/rendered.yaml"
    k rollout status deployment/workspace-kafka --timeout=3m
}

trap 'rm -rf "$scratch"' EXIT
class=$(cluster get storageclass "$storage_class" \
    -o jsonpath='{.provisioner}/{.reclaimPolicy}/{.volumeBindingMode}')
case "$class" in
    hostpath.csi.k8s.io/Retain/Immediate|hostpath.csi.k8s.io/Retain/WaitForFirstConsumer) ;;
    *)
        printf 'Expected a Retain hostpath CSI class, got %s\n' "$class" >&2
        exit 1
        ;;
esac
cluster create namespace "$namespace"
trap cleanup EXIT

mkdir -p "$scratch/base" "$scratch/fixture"
cp "$dir/../kafka.yaml" "$scratch/base/"
cp -r "$dir" "$scratch/base/"
# Render the namespaced base before moving it to the disposable namespace.
# A namespace on the first overlay would mask a broken ConfigMap reference.
cat >"$scratch/base/kustomization.yaml" <<'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: macro-pilot
resources: [kafka.yaml]
EOF
cat >"$scratch/kustomization.yaml" <<'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources: [base]
components: [base/kafka-durable]
EOF
kubectl kustomize "$scratch" >"$scratch/fixture/pilot.yaml"
cat >"$scratch/fixture/kustomization.yaml" <<EOF
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: $namespace
resources: [pilot.yaml]
EOF
kubectl kustomize "$scratch/fixture" >"$scratch/rendered.yaml"
k apply -f "$dir/../kafka.yaml"
k rollout status deployment/workspace-kafka --timeout=3m
source=$(single_pod app=workspace-kafka)
source_uid=$(uid "$source")
legacy_set=$(k get pod "$source" -o jsonpath='{.metadata.ownerReferences[0].name}')
image=$(k get pod "$source" -o jsonpath='{.spec.containers[0].image}')
disk=$(cat "$dir/disk.sh")
rejects 'field is immutable' k apply --dry-run=server -f "$scratch/rendered.yaml"
test "$(uid "$source")" = "$source_uid"

broker "$source" kafka-topics --create --topic durability-fixture --partitions 1 --replication-factor 1
printf '%s\n' fixture-one fixture-two fixture-three >"$scratch/records"
k exec -i "$source" -c kafka -- env KAFKA_HEAP_OPTS=-Xmx128m /opt/kafka/bin/kafka-console-producer.sh \
    --bootstrap-server 127.0.0.1:29092 --topic durability-fixture --producer-property acks=all <"$scratch/records"
broker "$source" kafka-consumer-groups --group durability-fixture --topic durability-fixture:0 \
    --reset-offsets --to-offset 2 --execute
inventory "$source" "$scratch/source"
grep -Fx 'durability-fixture:0:3' "$scratch/source.latest"
grep -Fx 'durability-fixture durability-fixture 0 2' "$scratch/source.groups"
cluster_id=$(sed -n 's/^cluster.id=//p' "$scratch/source.meta")
node_id=$(sed -n 's/^node.id=//p' "$scratch/source.meta")

cluster patch --local -f "$dir/claim.yaml" --type=merge \
    -p "{\"metadata\":{\"namespace\":\"$namespace\"},\"spec\":{\"storageClassName\":\"$storage_class\"}}" \
    -o yaml | k apply -f -
# With WaitForFirstConsumer, scheduling the import Pod triggers provisioning.
prepare_import_pod
claim_pv=$(k get pvc workspace-kafka-data -o jsonpath='{.spec.volumeName}')
test "$(cluster get pv "$claim_pv" -o jsonpath='{.spec.persistentVolumeReclaimPolicy}')" = Retain

k debug "$source" --image="$image" --container=kafka-source-reader --profile=restricted \
    --custom="$dir/source-profile.yaml" -- /bin/sh -c 'exec sleep 86400'
k wait --for='jsonpath={.status.ephemeralContainerStatuses[?(@.name=="kafka-source-reader")].state.running.startedAt}' \
    "pod/$source" --timeout=2m
rejects 'Source needs a clean shutdown' k exec "$source" -c kafka-source-reader -- sh -ec "$disk" -- checksum
k delete deployment workspace-kafka --cascade=orphan --timeout=2m
k delete replicaset "$legacy_set" --cascade=orphan --timeout=2m
test "$(uid "$source")" = "$source_uid"
test -z "$(k get pod "$source" -o jsonpath='{.metadata.ownerReferences[*].uid}')"
stop_source
sha=$(k exec "$source" -c kafka-source-reader -- sh -ec "$disk" -- checksum)
sha=${sha%% *}
k exec "$source" -c kafka-source-reader -- sh -ec "$disk" -- export >"$scratch/source.tar"
printf '%s  %s\n' "$sha" "$scratch/source.tar" | sha256sum -c -
k label pod "$source" app=workspace-kafka-source --overwrite

k apply -f "$scratch/rendered.yaml"
selector=workspace-kafka-storage=durable
k wait --for=create pod -l "$selector" --timeout=2m
durable=$(single_pod "$selector")
k wait "pod/$durable" --for=condition=PodScheduled=false --timeout=1m
k get events --field-selector="involvedObject.name=$durable,reason=FailedScheduling" \
    -o jsonpath='{.items[*].message}' | grep -F 'ReadWriteOncePod'
k delete pod workspace-kafka-import --timeout=2m
k wait --for='jsonpath={.status.containerStatuses[0].state.waiting.reason}=CrashLoopBackOff' \
    "pod/$durable" --timeout=2m
k logs "$durable" -c kafka --previous | grep -F 'No verified Kafka disk import'
k delete deployment workspace-kafka --timeout=2m
k wait --for=delete "pod/$durable" --timeout=2m

prepare_import_pod
k exec workspace-kafka-import -- test ! -e /kafka-disk/data
import_archive() {
    k exec -i workspace-kafka-import -- env CLUSTER_ID="$1" KAFKA_NODE_ID="$node_id" \
        sh -ec "$disk" -- import "$2" <"$scratch/source.tar"
}
rejects 'Kafka archive checksum mismatch' import_archive "$cluster_id" "$(printf '%064d' 0)"
rejects 'broker identity mismatch' import_archive wrong-cluster "$sha"
import_archive "$cluster_id" "$sha"
rejects 'did not overwrite' import_archive "$cluster_id" "$sha"
k delete pod workspace-kafka-import --timeout=2m

start_durable
durable=$(single_pod "$selector")
check_data "$durable"
k delete deployment workspace-kafka --timeout=2m
k wait --for=delete "pod/$durable" --timeout=2m
k label pod "$source" app=workspace-kafka --overwrite
k exec "$source" -c kafka-source-reader -- chmod u+w /source-config/server.properties
k wait --for=condition=Ready "pod/$source" --timeout=5m
test "$(uid "$source")" = "$source_uid"
check_data "$source"
printf '%s\n' 'Rollback restarted the same legacy Pod with its original data.'
stop_source
k delete pod "$source" --timeout=2m

start_durable
durable=$(single_pod "$selector")
durable_uid=$(uid "$durable")
restarts=$(k get pod "$durable" -o jsonpath='{.status.containerStatuses[0].restartCount}')
k exec "$durable" -c kafka -- kill -TERM 1
k wait --for="jsonpath={.status.containerStatuses[0].restartCount}=$((restarts + 1))" \
    "pod/$durable" --timeout=2m
k wait --for=condition=Ready "pod/$durable" --timeout=2m
test "$(uid "$durable")" = "$durable_uid"
check_data "$durable"
k delete pod "$durable" --timeout=2m
k rollout status deployment/workspace-kafka --timeout=3m
replacement=$(single_pod "$selector")
test "$(uid "$replacement")" != "$durable_uid"
test "$(k get pvc workspace-kafka-data -o jsonpath='{.spec.volumeName}')" = "$claim_pv"
check_data "$replacement"
printf '%s\n' 'Kafka retained its IDs, topic records, and committed offset across container restart and Pod replacement.'
