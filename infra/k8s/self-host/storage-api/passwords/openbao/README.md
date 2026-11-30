# Optional private OpenBao

Use an existing installation-owned OpenBao when available. For a new vault on
existing cluster capacity, add `self-host/storage-api/passwords/openbao` under
`components:` in the [DSS Passwords release overlay](../README.md). This is a
single-node Raft profile, not HA. It stays at **zero replicas** with an invalid
registry name. It does not create a claim, paid services, keys or bootstrap jobs.
Do not attach existing vault storage to a new server with a different seal.

Before selecting one replica, the operator supplies:

| Requirement | Value |
| --- | --- |
| Verified image | Private mirror of the upstream OpenBao 2.7.2 image used in the [existing image recipe](../../../../../stacks/openbao/image/Dockerfile). Pin the mirror digest. The pod runs `/usr/bin/bao server` with the mounted HCL, not the image's default dev mode. |
| Existing claim | `workspace-openbao-data` in the same namespace. Dedicated persistent storage writable by UID/GID 1000, mounted at `/openbao/file`. Use `ReadWriteOncePod` where the CSI driver supports it. Otherwise use single-node `ReadWriteOnce` and fence the old pod before any replacement. |
| Secret `workspace-openbao-tls` | Operator-issued `tls.crt` (leaf and any intermediate chain) and `tls.key`. The leaf needs DNS SAN `workspace-openbao`. Do not put the CA key in the cluster. |
| ConfigMap `workspace-openbao-ca` | `ca.crt`, the same PEM bundle DSS trusts. `OPENBAO_ADDRESS` is `https://workspace-openbao:8200`. Do not disable verification or change the advertised origin independently of the certificate. |
| Operator access | RBAC-restricted port-forward to this pod, TLS-verified CLI, and key custody for initialization and manual unseal. Limit who can create or relabel pods in the namespace, since the CNI trusts labels. |

The storage operator owns the claim and volume outside the app release. Check
the bound PV's identity, encryption at rest and `Retain` reclaim policy
before initialization. A `WaitForFirstConsumer` class can bind when the pod
first schedules. Keep the claim across rollbacks. Never scale above one or
force-delete the pod while its writer could still be running. Size the volume
for Raft data and room for a decompressed snapshot during restore. OpenBao
stages the restore on `/openbao/file`, not the 32 MiB in-memory `/tmp` mount.

In the private overlay, replace `registry.invalid/workspace-openbao` using
`images:` and attach the registry's pull Secret if needed. Set
`replicas: [{name: workspace-openbao, count: 1}]` only after checking the
claim, TLS references and policies in the `kubectl kustomize` render. Keep
the Service name and its DNS SAN unchanged. Arrange a maintenance window
for certificate replacement or CA rotation. For a CA change, trust both CAs
before replacing the leaf, then drop the old CA after the new chain and name
verify. DSS loads the CA bundle at startup, so roll DSS when it changes.
An authorized release operator can start the pod without seal shares or a
root token. It remains unready until the custodians initialize and unseal
it, or unseal its existing claim. Do not enable browser routes at this stage.

The headless Service publishes only ready pods. Ingress from the same-namespace
DSS pod is TCP 8200 only. OpenBao has no egress or public ingress. Its cluster
port is loopback-only. This profile uses the default manual Shamir seal. It
does not mount unseal shares, use auto-unseal, or place the initial root token in the pod.
Raft requires `disable_mlock`; use nodes with swap off or encrypted swap and
restrict access to the node and container. Retain the HMAC-redacted `passwords`
audit output from stdout in a protected, durable sink inside the installation.
Do not enable raw audit or debug logging for vault traffic.

## Initialization and unseal by custodians

On an operator workstation, port-forward to the **pod**, not the Service, so
it works while the vault is unready:

```sh
kubectl -n "$WORKSPACE_NAMESPACE" port-forward --address=127.0.0.1 \
  pod/workspace-openbao-0 18200:8200
```

In a separate operator shell with no ambient proxy or `BAO_*`/`VAULT_*`
credentials, configure the CLI with the public CA and original TLS name:

```sh
export BAO_ADDR=https://127.0.0.1:18200 BAO_TLS_SERVER_NAME=workspace-openbao
export BAO_CACERT="$OPENBAO_CA_FILE" BAO_DISABLE_REDIRECTS=true
bao status -format=json
```

Status exits `2` for a sealed vault, including an uninitialized one. Check
`type=shamir` and `initialized` as well as `sealed`. A TLS or connection error
is not evidence of an empty vault.

Only a designated custodian may run
[`bao operator init`](https://openbao.org/docs/commands/operator/init/), once
on a new claim verified empty. Set `-key-shares` and `-key-threshold` to the
approved Shamir split. Use `-pgp-keys` and `-root-token-pgp-key` to encrypt
the shares and initial root token to the approved recipients. Write the
encrypted output to a private, permission-restricted destination, not a
console or the checkout. Distribute the shares separately. Shamir uses these
same shares for unseal and recovery, not a separate auto-unseal recovery key.
Keep the initial root token under separate break-glass custody. Do not
provision it as a Kubernetes Secret or a long-lived team provisioner.

Custodians use the `bao operator unseal` input prompt until the threshold is
met. Never put a share on argv. Confirm status exits `0` with
`initialized=true` and `sealed=false`. The readiness probe verifies the
same name and CA against the local listener and does not follow redirects.
After each restart, unseal the **same claim** with its existing shares. If an
initialized vault reports uninitialized, stop and locate the claim or restore.

Provision teams with [the existing command](../README.md#provision-an-approved-team)
plus `--connect 127.0.0.1:18200`. The forward changes only the TCP destination,
not the verified hostname. Keep the operator token only in the operator
process. Stop the port-forward after use.

## Snapshot and recovery by custodians

1. Pair each OpenBao recovery point with matching MacroDB vault metadata and
   journals. Quiesce DSS requests and its vault cleanup worker before taking
   the pair. Disabling browser discovery alone does not stop the worker.
   On the verified private connection to the active pod, use
   `bao operator raft snapshot save "$PRIVATE_SNAPSHOT_FILE"`. Keep snapshots
   in access-controlled backup storage, separate from the Shamir shares.
   Record the release version, backup pair and signing identity reference
   without recording the key.
2. Rehearse only with synthetic data on an isolated replacement claim and
   matching disposable MacroDB. Keep DSS and other clients disconnected
   while restoring. Use the same OpenBao version, profile and Raft node ID.
   Initialize and unseal the empty replacement with temporary credentials.
   A normal `bao operator raft snapshot restore` checks the seal; the
   isolated replacement has a different seal and needs an explicitly
   approved `-force`. Never force a restore over an existing vault.
3. A successful restore request is not proof the snapshot was applied.
   Wait for post-restore invalidation in OpenBao's logs, then verify state.
   The replacement's temporary credentials no longer apply. Unseal with
   the **snapshot's original shares**. Verify JWT login with the original
   signing identity and check current values, history and TOTP using the
   matching synthetic metadata before connecting a browser. Keep the old
   volume until recovery is accepted.

Keep discovery off until the designated custodian confirms the volume and
key custody, restart and restore checks and the
[private API and browser qualification](../README.md#private-qualification).
Report the check results, not keys, tokens, snapshots or values.
