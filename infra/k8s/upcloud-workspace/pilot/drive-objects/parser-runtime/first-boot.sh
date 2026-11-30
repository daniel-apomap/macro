#!/bin/sh
# Run from the trusted initialization data of a fresh, dedicated parser VM.
# The image build supplies the reviewed seed manifest hash, not the seed disk.
set -eu
umask 077
expected_host=${1:?expected parser hostname}
expected_sha=${2:?expected SHA-256 of SHA256SUMS}
seed=${3:?absolute mount point of the read-only parser seed}

test "$(id -u)" = 0
test "$(hostname -s)" = "$expected_host"
test "${#expected_sha}" = 64
case "$expected_sha" in *[!0-9a-f]*) exit 1 ;; esac
case "$seed" in /*) ;; *) exit 1 ;; esac
findmnt -n -M "$seed" -O ro >/dev/null
for unit in kubelet containerd; do
    state=$(systemctl show -p ActiveState --value "$unit.service")
    if test "$state" != inactive; then
        echo "Expected an inactive $unit.service, got '$state'." >&2
        exit 1
    fi
done

cd "$seed"
printf '%s  SHA256SUMS\n' "$expected_sha" | sha256sum --check --status
# A valid manifest can still omit a file. Never run or install an input
# which was not authenticated by the boot configuration.
for file in stage.py gvisor.tar.bz2 containerd.toml workload-seccomp.json; do
    test -f "$file" && test ! -L "$file" || exit 1
    awk -v file="$file" '
        substr($0, 1, 64) ~ /^[0-9a-f]+$/ && substr($0, 65) == "  " file { count++ }
        END { exit count != 1 }
    ' SHA256SUMS
done
sha256sum --check --quiet SHA256SUMS

# Refuse to replace a runtime or merge with leftover sidecars. A failed
# bootstrap leaves an unqualified machine; discard it, do not label it.
for path in /usr/local/bin/runsc /usr/local/bin/containerd-shim-runsc-v1 \
    /usr/local/bin/gvisor-bin /etc/containerd/conf.d/drive-parser.toml \
    /var/lib/kubelet/seccomp/workspace-drive-preview.json; do
    if test -e "$path" || test -L "$path"; then
        echo "Refusing to overwrite $path." >&2
        exit 1
    fi
done

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
python3 -I "$seed/stage.py" "$seed/gvisor.tar.bz2" "$work/root"
install -d /usr/local/bin
cp -a "$work/root/usr/local/bin/." /usr/local/bin/
for path in etc/containerd/conf.d/drive-parser.toml var/lib/kubelet/seccomp/workspace-drive-preview.json; do
    install -D -m 0644 "$work/root/$path" "/$path"
done
