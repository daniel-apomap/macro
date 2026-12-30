# Self-hosted workspace manifests

Kustomize bases and components that run upstream Macro on a company's own
Kubernetes, with managed PostgreSQL and object storage, an external SMTP
relay and the Mistral API. Why the pieces exist is in the
[architecture doc](../../../docs/architecture/self-hosted.md); building and
shipping a release is in the [release guide](../../../docs/guides/self-hosted-release.md).
The UpCloud pilot's installation overlay starts from
[`upcloud-workspace/pilot/cluster`](../upcloud-workspace/pilot/README.md).

No manifest contains a usable credential or certificate. Images start as
`registry.invalid/...` references and zero replicas; the installation
overlay pins private registry digests and replica counts.

## Install order

1. **Namespace.** A dedicated namespace with default-deny ingress and egress
   and a NetworkPolicy-capable CNI (Cilium for the FQDN policies). Every pod
   needs explicit allows, including DNS.
2. **Databases.** One managed PostgreSQL instance with two databases:
   MacroDB and a separate Better Auth database. As the MacroDB owner run
   `sqlx migrate run --source crates/macro_db/macro_db_client/migrations` (sqlx-cli
   0.8.6). Run `node main.mjs migrate` from the `workspace-auth` image once
   against the Better Auth database. Use `sslmode=verify-full` with the CA
   mounted from the `workspace-ca` ConfigMap (`ca.crt`) everywhere.
3. **Logins and grants.** Create one non-owner login per service and apply
   each installed component's `grants.sql` as the migration owner. See the
   [release guide](../../../docs/guides/self-hosted-release.md#deploy) for
   the order relative to migrations.
4. **Buckets.** Private, versioned buckets for document media and folder
   files, Drive objects, static files and recordings as enabled, each with its
   own scoped identity. No public access or CORS.
5. **Storage dependencies.** Apply [`storage-deps`](storage-deps/README.md)
   (Dragonfly and Kafka) and create the Kafka topics before starting DSS.
6. **Secrets.** Create the Secrets below with the company's secret manager.
7. **Render and apply** the installation overlay: resources `meetings`
   (which includes `web` and `auth`), `storage-deps`, `connections` and
   `notifications`; components `storage-api` and the optional ones in the
   index. `kubectl kustomize`, `kubectl diff`, then `kubectl apply`.
8. **Enroll members** (below).

## Required secrets

| Name | Used by | Keys |
| --- | --- | --- |
| `workspace-auth-config` | auth, and read by most services | See [Better Auth](#better-auth). |
| `workspace-documents-config` | room service | See [rooms](#rooms). |
| `workspace-storage-config`, `workspace-storage-secrets` | DSS | Database, internal keys, Macro API token issuer and public key; see [`storage-api`](storage-api/README.md). |
| `workspace-internal-rpc-storage`, `-agents`, `-email`, `-calendar` | DSS, agents, mail, calendar | Certificates for calls between services; issue them with [`internal-rpc`](internal-rpc/README.md). |
| `workspace-connection-gateway-config` | connection gateway | See [`connections`](connections/README.md). |
| `workspace-notification-config` | notification REST | See [`notifications`](notifications/README.md). |
| `workspace-livekit-auth`, ConfigMap `workspace-meeting-network` | calls | See [`meetings`](meetings/README.md). |
| `workspace-ai-provider`, `workspace-agents-config`, `workspace-agents-secrets` | agents | See [`agents`](agents/README.md). |
| `workspace-static-files-config` | static files | See [`static-files`](static-files/README.md). |
| `workspace-email-config`, `workspace-email-secrets` | employee Mail | See [`mail`](mail/README.md). |
| `workspace-calendar-config`, `workspace-calendar-secrets` | employee Calendar | See [`calendar`](calendar/README.md). |
| `workspace-sales-config` | quotes, stock and prices | See [`sales`](sales/README.md). |
| `workspace-call-recording`, `workspace-call-transcription` | optional call processing | See [`meetings`](meetings/README.md#optional-processing). |

Services use one internal service key, as upstream: set
`DOCUMENT_STORAGE_SERVICE_AUTH_KEY` to the same value as `INTERNAL_API_KEY`,
because calendar, mail and other services call DSS internal routes with
`INTERNAL_API_KEY`. Every holder of that key can therefore call DSS internal
routes as any user.

The Rust services take their feature flags from the manifests, never from
PostHog: `FEATURE_FLAGS_SOURCE=selfhost` and, in `FEATURE_FLAGS_ENABLED`, the
keys from `feature-flags.json` that are on, separated by commas. Every other
flag is off, and a key upstream no longer declares stops the service at
startup. The web app has its own list, `apps/web/.env.selfhost`.

The Rust services read secret references from `MACRO_SECRETS_DIRECTORY`, a
read-only Secret volume with one flat key per secret name, instead of AWS
Secrets Manager.

### Better Auth

| Key | Value |
| --- | --- |
| `BETTER_AUTH_URL` | Canonical HTTPS origin of the web app, no path or trailing slash. |
| `BETTER_AUTH_SECRET` | Random, at least 32 bytes, shared across replicas. |
| `BETTER_AUTH_DATABASE_URL` | The Better Auth database, `sslmode=verify-full`. |
| `MACRO_PROFILE_DATABASE_URL` | Read-only MacroDB login (see `services/workspace-auth/grants.sql`). |
| `MACRO_SETTINGS_DATABASE_URL` | Required MacroDB login for team, feature and AI model settings (see `services/workspace-auth/README.md`). |
| `WORKSPACE_SMTP_URL`, `WORKSPACE_SMTP_FROM` | The external relay (`smtps://` or `smtp://` with mandatory STARTTLS) and sender. |
| `WORKSPACE_JWT_SECRET` | Random, at least 32 bytes. Rust validators get the same bytes as `JWT_SECRET_KEY`. |
| `WORKSPACE_JWT_AUDIENCE`, `WORKSPACE_TENANT_ID` | Installation audience and tenant. Set the Rust `AUDIENCE` to match and `ISSUER` to `BETTER_AUTH_URL`. |

Only the gateway may reach the auth port. The gateway **overwrites**
`X-Real-IP` with the verified client address so Better Auth can throttle per
client; outside that policy leave `WORKSPACE_TRUST_GATEWAY` unset.

### Rooms

`workspace-documents` serves Loro rooms from MacroDB. Apply
`web/documents-grants.sql` (`-v documents_role=...`) and check the login with
`web/check-document-writer.sql`.

| Key | Value |
| --- | --- |
| `DATABASE_URL` | MacroDB, non-owner login, verified TLS. |
| `BETTER_AUTH_URL`, `WORKSPACE_JWT_AUDIENCE`, `WORKSPACE_JWT_SECRET` | Same as `workspace-auth`. |
| `DOCUMENT_PERMISSION_JWT`, `LEXICAL_SERVICE_AUTH_KEY` | Separate random keys of at least 32 bytes. |
| `WORKSPACE_MEDIA_BUCKET` | Private versioned bucket for editor media. |
| `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Private S3 endpoint and a key limited to `private-documents/*`. |
| `SNAPSHOT_CACHE_URL` | Optional `rediss://` Dragonfly seed cache; flush it after a point-in-time restore. |

## Browser routing

The gateway (`web/default.conf`) serves the `selfhost` web bundle at `/app/`
and checks every API request against `workspace-auth`'s session verifiers,
forwarding only the checked cookie. Unrouted APIs return 404; never route a
missing service to Macro's cloud.

| Prefix | Service | Added by |
| --- | --- | --- |
| `/auth/` | `workspace-auth` | `auth` |
| `/sync/document/`, room media and discussions | `workspace-documents` | `web` |
| `/dss/` | DSS | `storage-api/route-all` and the other `storage-api` components |
| `/rtc` | LiveKit signaling | `meetings` |
| `/connection-gateway`, Channels, `/notification/` | connection gateway, DSS, notification REST | `connections/browser` |
| `/agent-harness/`, `/cognition/`, `/scheduled-action/` | `workspace-agents` | `agents` |
| `/static-file/` | `workspace-static-files` | `static-files` |
| `/unfurl/`, `/image-proxy/` | `workspace-unfurl`, `workspace-image-proxy` | `link-previews` |
| `/email/` | `workspace-email` | `mail` |
| `/calendar/`, public booking pages | `workspace-calendar` | `calendar` |

If another proxy fronts Nginx, trust forwarded IPs only from its addresses,
or rate limits see one client.

## Members

Use the operator procedure below for the first admin. Once the company team
exists, admins can use **Employees → Create employee** for new
logins; it emails each employee a sign-in invitation through
`WORKSPACE_SMTP_URL`. See [employee setup](../../../services/workspace-auth/README.md#invitation-behavior)
for the optional EU mailbox connection key and network policy.

1. For a new member, verify the address out of band and run
   `cargo run -p seed_cli --example create_workspace_member -- --verified-email ADDRESS`
   with a provisioning `DATABASE_URL`. It prints the root UUID. Reuse the
   UUID of an existing profile instead.
2. In the auth image run `node main.mjs enroll ROOT_UUID ADDRESS`. The member
   signs in at `/app/login` with an emailed code.
3. Use **Employees > Offboard employee** for a current employee. **Remove**
   only ends team membership. Before rollout, apply both offboarding migrations
   and the [auth and worker grants](../../../services/workspace-auth/README.md#employee-offboarding).
   Include `auth/offboard` as a Kustomize component alongside auth and meetings,
   or schedule `node main.mjs offboard-pending` separately. The component runs
   the same auth image as an isolated CronJob every minute. Provision only its
   `workspace-offboard-config` Secret with `MACRO_OPERATOR_DATABASE_URL` and
   `BETTER_AUTH_DATABASE_URL` for the dedicated cleanup logins. With mail,
   also supply `WORKSPACE_EMAIL_SERVICE_URL` and `INTERNAL_API_KEY` there.
   The job reads `workspace-livekit-auth` directly. Verify both DB connections,
   DNS, mail and LiveKit network policy. Without a job, pending revocations
   and live call removals require manual attention. Drain pending jobs before
   disabling the component or rolling back auth.
4. For manual offboarding, run `node main.mjs offboard ROOT_UUID ADDRESS` in an operator
   job with `MACRO_OPERATOR_DATABASE_URL` (never on the Deployment). Label the
   pod `app: workspace-offboard` and supply `LIVEKIT_API_KEY` and
   `LIVEKIT_API_SECRET` from `workspace-livekit-auth` for active calls. Provide
   `WORKSPACE_EMAIL_SERVICE_URL` and `INTERNAL_API_KEY` as on the auth pod
   for immediate mail cleanup. The pilot database policy supplies DNS and
   database access. Other installations must grant those separately.
   The command blocks the
   address before deleting sessions and API keys, cancelling personal meeting
   links and removing the active participant. Retry a partial failure. This
   command needs permission to insert blocks and does not change membership.
   See [meeting token limits](meetings/README.md#guest-access).

## Component index

| Directory | Kind | Purpose |
| --- | --- | --- |
| [`auth/`](auth/) | base | Better Auth email OTP service. |
| `web/` | base | Gateway, web bundle, room service, Dockerfiles and the flag check. |
| [`meetings/`](meetings/README.md) | base | LiveKit calls; subcomponents for storage wiring, recording, transcription and summaries. |
| [`storage-deps/`](storage-deps/README.md) | base | Dragonfly and Kafka. |
| [`storage-api/`](storage-api/README.md) | component | Upstream DSS and its optional workflow components. |
| [`connections/`](connections/README.md) | base + component | Connection gateway; `browser/` routes Channels. |
| [`notifications/`](notifications/README.md) | base | In-app notification REST service. |
| [`agents/`](agents/README.md) | component | Upstream agent harness on Mistral; `agents/mail` and `agents/calendar` give agents employees' mail and calendars. |
| [`ai-editing/`](ai-editing/README.md) | component | Upstream AI editing worker on workerd with a headless Chromium: Canvas renders and edits, Markdown reads and writes, inline AI edits, on Mistral. |
| [`static-files/`](static-files/README.md) | component | Upstream static file service on PostgreSQL. |
| [`link-previews/`](link-previews/README.md) | component | Unfurl and image proxy. |
| [`mail/`](mail/README.md) | component | Upstream email service, IMAP only: employees' admin-saved mailboxes in Mail. |
| [`calendar/`](calendar/README.md) | component | Upstream calendar service, CalDAV only: employees' admin-saved calendars, invitations and booking pages. |
| [`internal-rpc/`](internal-rpc/README.md) | tooling | Certificates for the services' calls to each other. |
| [`media-session/`](media-session/README.md) | shared | Session check for `<img>` and media requests. |
| [`upgrade/`](upgrade/README.md) | tooling | Upstream sync, migration rehearsal and grant scripts. |
