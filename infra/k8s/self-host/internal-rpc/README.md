# Internal gRPC certificates

Since upstream `2d86135ba26`, services call each other over gRPC with mutual
TLS ([how it works](../../../../docs/development/rpc.md)). Every service that
serves or calls such an API reads its certificate at startup and does not
start without one. A certificate names one service (its URI SAN, for example
`spiffe://macro.com/prd/email-service`), and each server admits only the
services upstream lists for a call.

| Secret | Pods | Serves |
| --- | --- | --- |
| `workspace-internal-rpc-storage` | `workspace-storage` | Workspace search for agents, TCP 8447 |
| `workspace-internal-rpc-agents` | `workspace-agents` | Commands between its replicas during a rollout, TCP 8449 |
| `workspace-internal-rpc-email` | `workspace-email`, `workspace-email-workers` | Recent mail for routine suggestions, TCP 8448 |
| `workspace-internal-rpc-calendar` | `workspace-calendar` | Nothing; it only needs one to start |

Each holds `certificate`, `private-key` and `ca`. The ports are open only
between the pods that use them ([`agents/network.yaml`](../agents/network.yaml),
[`agents/mail/network.yaml`](../agents/mail/network.yaml)). `workspace-auth`
serves none of the hosted login service's internal calls (Google, Microsoft
and GitHub tokens, billing, agent accounts), so `OVERRIDE_AUTH_SERVICE_RPC_URL`
points at a closed address.

## Issue

Before the first rollout of a release with these settings, on the operator's
machine (needs OpenSSL 3):

```sh
infra/k8s/self-host/internal-rpc/issue.sh <private directory> <namespace> | kubectl apply -f -
```

The directory keeps the certificate authority; back it up with the other
operator secrets and never put it in the cluster or in Git. Nothing outside
the installation trusts it.

## Renew

Service certificates last two years, the authority ten. Each service logs its
certificate's remaining life at startup (`rpc.tls.certificate.expires_in`).
Run the command again with the same directory, then restart the four
deployments. Old and new certificates come from the same authority, so a
rolling restart keeps working. An expired certificate stops agents' workspace
search, not the services themselves.
