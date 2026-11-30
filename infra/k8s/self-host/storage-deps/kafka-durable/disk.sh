#!/bin/sh
set -eu

volume=/kafka-disk
data=$volume/data
seal=.workspace-kafka-meta.sha256

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

read_only_source() {
    awk '$5 == "/source" && $6 ~ /(^|,)ro(,|$)/ { found = 1 }
         END { exit !found }' /proc/self/mountinfo
}

check_identity() {
    if [ ! -s "$1/meta.properties" ] ||
        ! grep -Fxq 'version=1' "$1/meta.properties" ||
        ! grep -Fxq "cluster.id=${CLUSTER_ID:?}" "$1/meta.properties" ||
        ! grep -Fxq "node.id=${KAFKA_NODE_ID:?}" "$1/meta.properties" ||
        [ ! -s "$1/__cluster_metadata-0/quorum-state" ]; then
        fail "Missing KRaft state or broker identity mismatch in $1"
    fi

    # KRaft may have an empty active segment after taking a snapshot.
    for file in "$1"/__cluster_metadata-0/*.log "$1"/__cluster_metadata-0/*-*.checkpoint; do
        if [ -s "$file" ]; then
            return
        fi
    done
    fail "No KRaft log or snapshot in $1"
}

case "${1-}" in
    start)
        if [ "${KAFKA_LOG_DIRS:?}" != "$data" ] || [ -n "${KAFKA_METADATA_LOG_DIR:-}" ]; then
            fail 'The broker must keep all Kafka state in the migrated log directory'
        fi
        [ -s "$data/$seal" ] || fail 'No verified Kafka disk import; refusing to start'
        check_identity "$data"
        actual=$(sha256sum "$data/meta.properties")
        [ "${actual%% *}" = "$(cat "$data/$seal")" ] ||
            fail 'Kafka disk identity changed after import; refusing to start'
        exec /etc/kafka/docker/run
        ;;
    stop-source)
        # Kafka has already loaded these properties. In the pinned JVM image
        # setup must write this generated file before it can format or start.
        source_data=/var/lib/kafka/data
        config=/opt/kafka/config/server.properties
        if [ ! -f "$config" ] || [ -L "$config" ] || [ ! -w "$config" ] ||
            [ -e /mnt/shared/config/server.properties ] ||
            ! grep -Fxq "log.dirs=$source_data" "$config" ||
            grep -q '^metadata\.log\.dir=' "$config" ||
            ! tr '\000' '\n' </proc/1/cmdline | grep -Fxq kafka.Kafka; then
            fail 'Unexpected source config or PID 1; did not stop Kafka'
        fi
        check_identity "$source_data"
        chmod a-w "$config"
        [ ! -w "$config" ] || fail 'Could not block the source container restart'
        kill -TERM 1
        ;;
    export|checksum)
        if ! read_only_source || [ ! -f /source/.kafka_cleanshutdown ] ||
            [ ! -f /source-config/server.properties ] ||
            [ -w /source-config/server.properties ]; then
            fail 'Source needs a clean shutdown and restart fence before export'
        fi
        for port in 9092 9093 29092; do
            if timeout 2 /bin/bash -c "true >/dev/tcp/127.0.0.1/$port" 2>/dev/null; then
                fail "Source port $port is still listening; did not export"
            fi
        done
        if [ "$1" = checksum ]; then
            exec /bin/bash -o pipefail -c 'tar -C /source -cf - . | sha256sum'
        fi
        exec tar -C /source -cf - .
        ;;
    import)
        expected=${2:?pass the SHA-256 of the offline archive}
        if [ -e "$data" ] || [ -L "$data" ]; then
            fail 'Kafka data directory already exists; did not overwrite it'
        fi
        umask 077
        stage=$volume/.workspace-kafka-import
        mkdir "$stage" || fail 'Import staging exists or the PVC is not writable'
        trap 'rm -rf "$stage"' EXIT
        trap 'exit 1' HUP INT TERM

        cat >"$stage/archive.tar"
        actual=$(sha256sum "$stage/archive.tar")
        [ "${actual%% *}" = "$expected" ] || fail 'Kafka archive checksum mismatch'
        mkdir "$stage/data"
        tar -xpf "$stage/archive.tar" -C "$stage/data"
        check_identity "$stage/data"
        [ -f "$stage/data/.kafka_cleanshutdown" ] ||
            fail 'Archive does not contain the clean shutdown marker'
        if [ -e "$stage/data/$seal" ] || [ -L "$stage/data/$seal" ]; then
            fail 'Archive already contains a disk seal; expected a legacy emptyDir export'
        fi

        actual=$(sha256sum "$stage/data/meta.properties")
        printf '%s\n' "${actual%% *}" >"$stage/data/$seal"
        sync -f "$volume"
        mv --no-copy --update=none-fail -T "$stage/data" "$data"
        sync -f "$volume"
        printf 'Published verified Kafka archive %s\n' "$expected"
        ;;
    *)
        fail 'Use start, stop-source, checksum, export, or import'
        ;;
esac
