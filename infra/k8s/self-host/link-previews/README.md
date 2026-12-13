# Link previews and the image proxy

This optional component runs the upstream `unfurl_service`
(`workspace-unfurl`) and `image_proxy_service` (`workspace-image-proxy`),
and routes the app's `/unfurl` and `/image-proxy` prefixes to them:

| Route | Used for | Session check |
| --- | --- | --- |
| `GET /unfurl/unfurl`, `POST /unfurl/unfurl/bulk` | Link titles, descriptions and favicons in documents, chat and properties | Read verifier; exact `Origin` for the POST |
| `GET /unfurl/proxy` | Favicons in link cards (`<img>`) | [Media check](../media-session/README.md) |
| `GET /image-proxy/proxy`, `GET /image-proxy/logos` | Remote images in Markdown, mail and pull requests; connector and password logos | Media check, and the service checks the JWT again |

Neither service stores files or needs the database, object storage or
another service. They fetch what a signed-in member names, so:

- both refuse internal addresses themselves, before every redirect hop and
  at connection time (`SsrfSafeHttpClient`, the image proxy's DNS guards);
- `IMAGE_PROXY_PUBLIC_ONLY=true` selects the stricter DNS guard for the
  generic image route in the workspace and turns off environment proxies.
  The hosted default is unchanged.
- the [network policy](network.yaml) lets them reach only public addresses
  on TCP 80 and 443, and DNS. It denies the cluster, nodes, RFC 1918, CGNAT,
  link-local (including the metadata service), loopback, multicast and the
  documentation and benchmarking ranges, and allows only global-unicast IPv6;
- the gateway forwards no cookie to the unfurl service, which has no
  authentication of its own, and only the checked session to the image proxy;
- the image proxy gets a gateway-supplied peer address for its legacy HTTP
  extractor. It does not forward the address to the image origin;
- the gateway replaces upstream cache directives with `private, no-store`,
  disables proxy caching and keeps proxied images same-origin;
- other paths (Swagger, health) stay unreachable from browsers.

## Enable

1. Build both images with [`service.Dockerfile`](../web/service.Dockerfile)
   (`SERVICE=unfurl_service`, `SERVICE=image_proxy_service`) and pin their
   digests in the overlay.
2. The image proxy reads the existing `workspace-auth-config` (JWT secret,
   audience, issuer), `workspace-storage-config` (`INTERNAL_API_KEY`,
   `MACRO_API_TOKEN_ISSUER`) and `workspace-storage-secrets`
   (`MACRO_API_TOKEN_PUBLIC_KEY`). The unfurl service needs no secret.
3. Add `self-host/link-previews` under `components:` (it needs
   `storage-api/browser-graphql`; the UpCloud pilot uses
   `upcloud-workspace/pilot/link-previews`). In the overlay, add the
   installation's own public addresses (load balancer, NAT gateway, public
   node addresses) to the `except` list of the `workspace-link-previews`
   policy, so the services cannot call back into the workspace's public
   endpoint either.
4. No grants, migrations or web changes are needed: the `selfhost` web build
   already uses `{origin}/unfurl` and `{origin}/image-proxy`.

Both services answer `/health` for probes. Each replica keeps its favicon
cache in memory.

The optional [CRM enrichment component](../mail/crm-enrichment/README.md)
also allows the mail workers to reach `workspace-unfurl` on TCP 8080.
It does not grant them access to the image proxy.

## Check

`python3 -B ../media-session/test_proxy.py` in a Linux container with Nginx.
`cargo test -p unfurl_service` and `cargo test -p image_proxy_service` cover
the services' own SSRF guards.

## Gaps

- Pages that only answer on other ports are not fetched (the policy allows
  80 and 443).
- Members can make the services fetch any public URL; the requests leave
  from the cluster's NAT address, not the member's.

## Rollback

Remove the component from the overlay and apply it: the routes answer 404
again and link cards show plain links. Scale or delete the two deployments.
Nothing else holds state.
