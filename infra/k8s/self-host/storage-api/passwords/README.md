# Optional Passwords vault

The backend component enables the human Passwords vault on an existing
[`workspace-storage`](../README.md) (DSS) deployment. It adds no OpenBao server,
storage, public routes or replicas on its own. The [upstream Passwords UI](../../../../../docs/agent-guide/passwords.md)
uses the existing `/dss/passwords` API. DSS uses MacroDB for metadata, grants
and cleanup journals, and OpenBao for credential values, history and TOTP
seeds. OpenBao's storage barrier still encrypts values at rest. Namespace
isolation is an authorization boundary, not end-to-end encryption or a
separate encryption key per team.

## Prerequisites

1. Prepare a private DSS release with the existing storage image recipe,
   runtime dependencies, non-owner `workspace-storage-runtime-db` login
   and verified database TLS. Use `ENVIRONMENT=prod`, without `local` or
   `local_auth` builds. Keep the current Better Auth issuer, audience and
   workspace session key. The vault signing identity is separate. Apply all
   MacroDB migrations for the DSS release as the migration owner, including
   the upstream Passwords journals, agent event outbox and favorites triggers.
   Keep `POSTHOG_HOST` on the base deployment's closed loopback origin. DSS
   still needs a placeholder `POSTHOG_API_KEY` for its other flag clients.
2. Apply [`grants.sql`](grants.sql) to that same DSS login as MacroDB's owner:
   `psql -X -v storage_role=<storage-login> -f grants.sql`. It supplements
   [the existing grants](../runtime/grants.sql); it does not replace them.
   `FOR KEY SHARE` in the upstream repository requires an `UPDATE` privilege
   on an ordinary column of each locked table. The grant is limited to
   `team.seat_count` and `team_user.seat_included` for these shared tables.
   The login can change those two accounting fields, but not membership, team
   roles, CRM access, plan, ownership or `User.isAgent`. Do not use this grant
   in a billing deployment or use a database owner to avoid this requirement.
   If policy prohibits those two column grants, stop: the upstream locks need
   a separate lock-only database interface before rollout.
3. Supply an initialized, unsealed, installation-owned OpenBao compatible with
   the mounted [2.7.2 API](../../../../../crates/openbao_client/spec/README.md).
   It needs persistent storage, private HTTPS with a certificate for the DSS
   hostname in `OPENBAO_ADDRESS`, the server-configured `passwords` audit
   device with `log_raw = "false"`, and `default_max_request_duration = "90s"`
   or less. If no instance is available, the opt-in [OpenBao profile](openbao/README.md)
   can run on existing private cluster capacity. Synchronize DSS and OpenBao
   clocks. Use a dedicated instance: the parent `macro-lifecycle` mount trusts
   one installation's signing identity.
   Keep existing seal configuration and recovery material. Never run the
   local dev/bootstrap setup on an existing private vault.
4. Allow only `app: workspace-storage` to reach the exact private OpenBao
   peer and the configured TLS TCP port (8200 if used). Use a pod/namespace
   selector for an in-cluster vault or an installation-owned exact FQDN
   policy for a private service. Restrict vault ingress to DSS and approved
   operators. The OpenBao profile supplies the same-namespace rules for its
   own pods. If using an existing vault, the installation must supply those
   rules. Do not expose OpenBao through the browser gateway or grant general
   HTTPS egress.
5. Add `self-host/storage-api/passwords` under `components:` **after**
   `self-host/storage-api` and `self-host/storage-api/runtime` in the private
   overlay. Create the following objects out of band, in DSS's namespace:

   | Object | Required keys |
   | --- | --- |
   | ConfigMap `workspace-openbao-ca` | `ca.crt`: public PEM trust bundle for this OpenBao only |
   | Secret `workspace-storage-passwords` | `OPENBAO_ADDRESS`: bare private `https://` origin; `PASSWORDS_JWT_ISSUER`: nonempty installation-specific issuer; `PASSWORDS_JWT_SIGNING_KEY`: RSA private PEM content, not a filename |

   DSS must trust only this CA bundle for OpenBao, verify the hostname,
   and connect directly. `DSS_PASSWORDS_RUNTIME=selfhost` selects that
   transport and a static human-only `enable-passwords-v1` snapshot.
   Missing or invalid runtime settings stop startup. There is no fallback
   to PostHog for Passwords, and `enable-agent-vault` remains off. Leave
   `APP_SECRETS_JSON` unset in this overlay. Do not put the key in Git, command
   arguments, output, or the browser. No root token, unseal key or recovery
   key belongs in any DSS container.

## Provision an approved team

Use the existing private vault identity if one is already configured.
For a fresh installation, generate a dedicated RSA signing key (at least 2048
bits) in the installation's secret manager. Export only the public PEM
(`openssl pkey -pubout`) for provisioning. Supply `BAO_TOKEN` from the
secret manager only to the operator process. That identity must be able
to verify the audit device and manage namespaces, mounts, policies and
JWT auth. Run from the repository root:

```sh
python3 infra/openbao/provision_selfhost.py \
  --address "$OPENBAO_ADDRESS" --ca-file "$OPENBAO_CA_FILE" \
  --team-id "$MACRO_TEAM_UUID" --jwt-public-key "$PASSWORDS_PUBLIC_PEM_FILE" \
  --jwt-issuer "$PASSWORDS_JWT_ISSUER"
```

For an operator port-forward, add `--connect 127.0.0.1:18200` and keep
`--address` set to the vault's original HTTPS origin for certificate verification.

The UUID is `team.id` in MacroDB, not a name or an auth-provider ID. The shared
provisioner reuses `team-<uuid>`, KV v2 `passwords` with CAS, `totp`, the
namespaced `macro/passwords-service` role and the exact-namespace parent
`macro-lifecycle` role. Tokens expire within 60 seconds. Re-running with the
same identity does not replace stored values, versions, TOTP seeds or seal
keys. Do not repoint it at the hosted vault. Do not change the issuer or key
as part of a reinstall. JWT key rotation is separate: coordinate provisioning
all enabled teams with a DSS restart and plan for the interruption. Preserve
and restore MacroDB metadata with its matching OpenBao storage, seal/recovery
material and signing configuration. Test restores before using real data.

## Private qualification

Render the overlay with `kubectl kustomize`. Confirm the only new DSS
settings are the five environment entries and the read-only CA mount.
Confirm the verified image digest and exact egress peer. The component does
not scale DSS. For the single-node profile, verify volume ownership, TLS,
unseal and a synthetic restore using the [custodian runbook](openbao/README.md).

Use a disposable release with synthetic accounts, values and TOTP seeds.
Keep employee discovery off. Verify the signed-in API through the checked
gateway against the release's actual non-owner DSS role:

- `GET /dss/passwords/teams` returns the caller's team. List and detail
  responses must not include protected values. `/health` and metadata
  reads do not check vault connectivity or ACLs.
- Create a private item, update it and reveal and copy the original
  version. Check favorites, folders, history, imports and TOTP. Verify a
  regular teammate cannot disclose it before a grant or after revocation.
- Confirm a provider-backed request on an unprovisioned team returns
  `409 vault_not_provisioned`. A sealed or unreachable vault must not
  disclose anything and should return `503 vault_unavailable`. Check
  `private, no-store` on errors and successes.
- Reuse a still-unexpired access cookie after logout or offboarding.
  Confirm the gateway no longer forwards it. Record outcomes only; do not
  save HARs, session cookies, response values or OTP seeds.

## Enable the browser

Add `self-host/storage-api/passwords/gateway` **after**
`self-host/storage-api/browser-graphql` in a private release overlay that already
uses the checked DSS gateway. The shared component owns
`/_workspace/authorize-storage-read` and `/_workspace/authorize-storage`,
the session-cookie selector, and the gateway-to-DSS policies. Use a
[`workspace-auth` image](../../../../../services/workspace-auth/README.md#private-gateway-session-check)
with both live session checks and the `/auth/team` and
`/auth/user/get_names_with_email` routes the upstream Passwords view uses.

The gateway component adds only canonical human `/dss/passwords/teams`
method/path pairs. GET and HEAD use the checked read path. Writes use the
exact-Origin check and require `X-Macro-Passwords: 1`. DSS receives the same
cookie the verifier checked, plus only the headers needed for the route and
trace. DSS still checks team and item grants. Agent, review, internal and
versioned routes do not reach DSS. The gateway allows a single `search` query
on list reads and streams imports up to 4 MiB. Use the shared component with
`client_max_body_size 0` on the internal write verifier only. Nginx copies
Content-Length to that subrequest even though the verifier forwards no body.
Do not raise the gateway's default or any other public route limit.

At the outer HTTPS ingress, disable access and body logging, buffering to disk,
and response caching for these paths too. Confirm those settings through the
actual ingress before enabling discovery. The gateway does not use a cache
and responds with `private, no-store` on success and denial. Keep the agent
review flag off. Keep the gateway-to-DSS HTTP hop inside the trusted,
policy-isolated cluster. Do not add icon-provider egress; the view has letter tiles.

Build the existing web bundle for the disposable release after backend and
gateway checks pass:

```sh
(\cd apps/web && just build-wasm && MODE=selfhost VITE_ENABLE_PASSWORDS=true bun run build)
```

Package it with the existing [web image recipe](../../README.md#browser-routing).
On the disposable combined release, enroll two test users on the same provisioned
team. The second must be a regular member. Set `WORKSPACE_E2E_ORIGIN`,
`WORKSPACE_E2E_MAILPIT`, `WORKSPACE_E2E_OWNER_EMAIL` and `WORKSPACE_E2E_EDITOR_EMAIL`
as for the room browser fixture. Run
`node infra/k8s/self-host/storage-api/passwords/check-browser.mjs` with Playwright
Chromium or `CHROMIUM_PATH`. Use `WORKSPACE_E2E_DISPOSABLE_CA=true` only with a
disposable certificate. The fixture creates and reveals an item in the packaged
UI, grants and revokes View through the existing API, checks the member's UI and
copy access, and imports a synthetic Bitwarden export. It leaves test items behind.
The build flag controls discovery, not API access.
Keep the employee gateway component and build flag off until the custodian
and release operator sign off on the qualification.

To disable the feature, remove the gateway component and rebuild without
`VITE_ENABLE_PASSWORDS=true`. Keep the provider and database grants until
retained erasure work is resolved. Do not delete a namespace, mount, database
row or key as a rollback step. The component does not integrate private team
deletion with the lifecycle RPC. Do not delete a team with retained vault
state without the upstream [guarded purge procedure](../../../../../docs/design/passwords.md#operations).

### Isolated checks

Run `python3 -m unittest discover -s infra/k8s/self-host/storage-api/passwords/gateway`
with Nginx on your path. This uses the actual gateway configuration, shared
verifier routes and synthetic loopback backends. It checks the methods and
paths against the generated DSS OpenAPI, including that agent review routes
stay blocked. Use `WORKSPACE_NGINX_BIN` to choose the binary.
Use `WORKSPACE_SHARED_GATEWAY_DIR` only when testing against the shared
configuration in a separate checkout.

With OpenBao 2.7.2 and OpenSSL available, run the self-host lifecycle test:

```sh
PASSWORDS_TEST_BAO_BIN=/path/to/bao \
  python3 -m unittest discover -s infra/openbao -p 'test_selfhost_raft.py'
```

The test starts loopback servers with the profile's HCL, temporary Raft
directories and generated keys. It checks verified TLS, restart and unseal,
team provisioning, audit redaction and snapshot recovery of synthetic
values. It does not read installation credentials or qualify the real
claim, network, DSS login or packaged browser.
