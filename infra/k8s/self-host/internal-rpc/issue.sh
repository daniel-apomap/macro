#!/usr/bin/env bash
# Issue the certificates the workspace's services use for their internal gRPC
# calls (mTLS) and print them as Kubernetes Secrets, one per service.
#
#   issue.sh <private directory> <namespace> | kubectl apply -f -
#
# The directory keeps the CA between runs. Run again to renew the services'
# certificates from the same CA, then restart the services. Keep it private:
# whoever holds the CA key can pose as any service.
set -euo pipefail
umask 077
# Git Bash would rewrite a subject name as a path.
export MSYS2_ARG_CONV_EXCL='/CN='

directory="${1:?private directory for the CA required}"
namespace="${2:?namespace required}"
ca_days=3650
leaf_days=730

mkdir -p "$directory"
if [[ ! -s "$directory/ca-key.pem" ]]; then
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$directory/ca-key.pem"
  openssl req -x509 -new -key "$directory/ca-key.pem" -days "$ca_days" \
    -subj "/CN=workspace internal RPC CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$directory/ca.pem"
fi

# The files are PEM, so each line fits a YAML block scalar as it is.
block() { sed 's/^/    /' "$1"; }

# The service's identity is its certificate's one URI SAN; callers and servers
# compare it with the names in crates/clients/services/*_rpc.
issue() {
  local secret="$1" service="$2" leaf
  leaf="$(mktemp -d "$directory/leaf.XXXXXX")"
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$leaf/key.pem"
  openssl req -new -key "$leaf/key.pem" -subj "/CN=$service" -out "$leaf/request.csr"
  printf '%s\n' \
    "subjectAltName=URI:spiffe://macro.com/prd/$service" \
    'basicConstraints=critical,CA:FALSE' \
    'keyUsage=critical,digitalSignature' \
    'extendedKeyUsage=serverAuth,clientAuth' > "$leaf/extensions.cnf"
  openssl x509 -req -in "$leaf/request.csr" -CA "$directory/ca.pem" -CAkey "$directory/ca-key.pem" \
    -set_serial "0x$(openssl rand -hex 16)" -days "$leaf_days" \
    -extfile "$leaf/extensions.cnf" -out "$leaf/certificate.pem" 2>/dev/null
  cat <<YAML
---
apiVersion: v1
kind: Secret
metadata: {name: $secret, namespace: $namespace}
type: Opaque
stringData:
  certificate: |
$(block "$leaf/certificate.pem")
  private-key: |
$(block "$leaf/key.pem")
  ca: |
$(block "$directory/ca.pem")
YAML
  rm -r "$leaf"
}

issue workspace-internal-rpc-storage document-storage-service
issue workspace-internal-rpc-agents agent-harness-service
issue workspace-internal-rpc-email email-service
issue workspace-internal-rpc-calendar calendar-service
