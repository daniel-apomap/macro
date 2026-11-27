# Private connection gateway

This opt-in layer adds an internal `workspace-connection-gateway:8080` Service
for the pilot. The Deployment starts at zero replicas. The layer does not add a
browser route or deploy another Redis. Render it offline with:

```sh
kubectl kustomize infra/k8s/self-host/connections
```

## Before deploying

- Use the same namespace as the storage deployment and the `workspace-dragonfly`
  Service from [`storage-deps`](../storage-deps/README.md). The default namespace
  is `macro-pilot`. This layer admits only `workspace-storage` to port 8080.
- Build `connection_gateway_service` without `local_auth`. Use the
  `deploy-service-binaries-connection-gateway` Nix target and
  `docker/Dockerfile.prebuilt` with `SERVICE_NAME=connection_gateway_service`.
  In the installation overlay, replace the reserved image reference with the
  private registry digest, add the registry pull Secret if needed, and set
  `replicas` to 1. This layer does not build or publish the image.
- For the managed pilot database, add `workspace-connection-gateway` to the
  installation's `pilot-database-egress` selector for the private database
  hostname and port. Use the migrated MacroDB and a dedicated runtime role
  with permissions for entity access, API keys, frecency, seen times, and
  active stream lookups. Set `sslmode=verify-full` and
  `sslrootcert=/trust/ca.crt` in the URL. No extra table or DynamoDB is needed.

The manifests reference but do not create `workspace-ca` or any Secret.
Supply `workspace-connection-gateway-config` through the installation's
secret manager:

| Key | Value |
| --- | --- |
| `MACRO_DB_URL` | TLS URL for the gateway's MacroDB role. |
| `REDIS_HOST` | `redis://workspace-dragonfly:6379` for the private, plaintext pilot broker. For a TLS Redis service, use `rediss://`, supply its CA in `workspace-ca`, and allow only its Redis port in the policies. |
| `INTERNAL_API_KEY` | The gateway's internal credential. Storage must use the same `INTERNAL_API_KEY`. |
| `MACRO_API_TOKEN_ISSUER`, `MACRO_API_TOKEN_PUBLIC_KEY` | Installation-controlled Macro API token issuer and RSA public key in PEM format. |

The pod reuses `BETTER_AUTH_URL`, `WORKSPACE_JWT_AUDIENCE` and
`WORKSPACE_JWT_SECRET` from `workspace-auth-config`. The gateway runs in `prod`
with mounted secret files and the existing JWT validator. It does not need AWS
credentials to resolve the mounted files.

## Before routing browsers

After an authorized rollout, check `/health` privately. Point storage at
`OVERRIDE_CONNECTION_GATEWAY_URL=http://workspace-connection-gateway:8080`.
A separate gateway change can then admit `workspace-gateway` to the Service and
route only the `/connection-gateway` WebSocket upgrade on the workspace origin.
Keep `/message/*` and `/track/*` off the browser proxy. Check that two signed-in
channel members receive messages and typing and a nonmember cannot subscribe.

The registry and relay are disposable. Redis Pub/Sub does not replay missed
pushes. A gateway crash leaves entries for at most 15 minutes; a broker restart
loses them immediately. On the next five-minute renewal, affected sockets close
so clients can reconnect and resubscribe. Do not put durable notifications or
event logs on this broker.
