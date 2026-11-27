# Workspace on UpCloud Managed Kubernetes

This overlay combines the private data services and web app. It selects
[`upcloud-block-storage-maxiops`](https://upcloud.com/docs/products/managed-kubernetes/container-storage-interface/)
for both data claims. It does **not** create a cluster, public load balancer,
certificate, GPU node, mail account or inference subscription.

For separately provisioned UKS, managed PostgreSQL and object storage, see
the [OpenTofu pilot](pilot/README.md). Do not apply the in-cluster data
StatefulSets on top of that installation.

1. Use a dedicated namespace. Verify the StorageClass exists and that the
   CoreDNS pods in `kube-system` match the egress policy. UKS uses Cilium;
   verify NetworkPolicy enforcement before loading any company data. If using
   NodeLocal DNS or another DNS service, scope the policy to that resolver.
2. Follow the [base install guide](../self-host/README.md) for Secrets, certificates,
   database migrations and role grants. Set realistic storage sizes and
   mirrored image digests in **your** overlay before provisioning the claims.
   The base runs one PostgreSQL and one RustFS instance: a managed control
   plane does not replicate those databases. Configure independent backups
   and [rehearse a restore](../self-host/upgrade/README.md).
3. Keep the Services cluster-internal. Route your existing **private HTTPS
   gateway** to `workspace-gateway:8080`. Use a hostname in the company
   certificate and the same canonical origin in `BETTER_AUTH_URL`. Do not
   expose auth, documents, inference, PostgreSQL or RustFS administration via
   a public LoadBalancer. See [UKS Gateway API setup](https://upcloud.com/docs/guides/gateway-api-migration/)
   if your cluster does not already have an HTTPS gateway. Media for meetings
   needs its own [network setup](../self-host/meetings/README.md).
4. Use a company SMTP relay for an installation without external service
   calls. To send sign-in codes through Proton instead, explicitly add the
   [submission component](../self-host/proton-submission/README.md) and its credential.
   Leave inference disabled unless you select a model endpoint.

Render without connecting to UpCloud:

```sh
kubectl kustomize infra/k8s/upcloud-workspace
```

For an operator overlay, reference `upcloud-workspace/` under `resources`. Add only
the optional `components` you want. For meetings, build the data base with
`../self-host/meetings` **instead of** `../self-host/web` in the equivalent overlay; including
both adds duplicate resources. Provision the cluster and storage separately.
