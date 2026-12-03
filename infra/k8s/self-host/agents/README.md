# Agent harness on Mistral

This opt-in component deploys upstream's `agent_harness_service` as
`workspace-agents`: the chat agent, cognition (chats, completions, memory) and
routines. Every model call goes to the Mistral API and nowhere else. It adds:

- a Deployment and a ClusterIP Service on TCP 8101, starting at zero replicas
  with an invalid image reference;
- browser routes for `/agent-harness/`, `/cognition/` and
  `/scheduled-action/` (routines) behind the workspace session verifiers;
- a patch on `workspace-storage` (DSS) that points it at the harness and gives
  it the same Mistral-only model settings;
- default-deny NetworkPolicies with one allow per peer, and a Cilium FQDN
  policy for the Mistral API.

The [UpCloud pilot component](../../upcloud-workspace/pilot/agents/) adds the
harness to the private database policy and the registry pull Secret.

## Prerequisites

1. **Other components.** Include this component in the same overlay as
   `storage-api`, `storage-api/browser-graphql` (session verifiers and the
   checked-cookie map), `storage-api/browser-graphql/websocket` (live chat
   replies), `storage-api/route-all`, `storage-api/sync` (private sync and
   Lexical Services), `storage-deps` and `connections`. The harness appends to
   the shared Dragonfly log stream. DSS sends the chat log to its authorized
   browser viewers over the [workspace GraphQL socket](../storage-api/README.md#enable-home-and-drive-subscriptions-separately).
2. **Image changes the harness needs here.** Upstream's binary cannot start
   in this installation without these fork changes, which the image built
   from this branch includes:
   - cognition reads browser connections from Redis when
     `CONNECTION_REGISTRY=redis`, as the connection gateway does; upstream
     checks for a DynamoDB table at startup;
   - `PUBLIC_MCP=off` leaves public MCP and its OAuth broker unmounted;
     upstream looks up a FusionAuth identity provider at startup;
   - `MODEL_PROVIDERS=mistral` builds only the Mistral client and refuses any
     model id it cannot route, instead of falling back to Anthropic;
   - Lexical calls use `LEXICAL_SERVICE_AUTH_KEY` when it is set, as DSS does;
     upstream sends `INTERNAL_API_KEY`, which the private Lexical refuses, and
     every chat prompt is composed by Lexical.
3. **Migrations.** Apply the MacroDB migrations, including
   `20261130210125_workspace_ai_model_policy.sql`. For installations not
   using `source_items`, [disable its write triggers](../upgrade/README.md#optional-soup-listing-projection)
   so chat creation does not require `TEMPORARY`.
4. **Database login.** Create a dedicated non-owner login with no role
   memberships (for example `pilot_agents`). On a new login apply the
   [one-time public compatibility bootstrap](../upgrade/README.md#public-runtime-grants).
   As the migration owner, run:

   ```sh
   psql -X "$OWNER_URL" -v agents_role=pilot_agents -v owner_role="$MIGRATION_OWNER" \
     -f infra/k8s/self-host/agents/grants.sql
   ```

   The initial compatibility ACL covers current `public` application
   objects, not the migration ledger. The repeatable grants remove legacy
   defaults for new tables and sequences without revoking existing
   application ACLs. In `workspace_ai` they grant only `singleton`,
   `allowed_models` and `default_model` of `model_policy` for reads. They
   grant nothing in `workspace_auth` or `workspace_sync`.
   Then rerun `services/workspace-auth/grants.sql` with its two roles: it ends
   with `workspace_auth.assert_team_bootstrap_grants`, which must still pass
   with the new login present. Before the next migrations, reapply the
   harness grant file to stop default access. After migration, grant only
   named new objects the harness needs, then reapply the installed grant files.
5. **Kafka topics.** On a fresh broker, create the topics the harness reads
   before starting it, with the loop in the
   [storage dependencies guide](../storage-deps/README.md#pilot-checks-and-limits):
   `macro.agent_sessions`, `macro.agent_session_lifecycle`,
   `macro.github_pull_requests`, `macro.messages`, `macro.properties`,
   `macro.documents`, `macro.channels`, `macro.projects`, `macro.email`,
   `macro.calls` and `macro.github_webhooks`. A consumer that cannot start
   stops the whole service.
6. **Secrets.** The manifests reference these Secrets but create none.
   `workspace-ai-provider` already exists in `macro-pilot` with the key
   `MISTRAL_API_KEY`. For reference only, it has this form; never put the value
   in a file, the overlay or shell history:

   ```sh
   kubectl -n macro-pilot create secret generic workspace-ai-provider \
     --from-literal=MISTRAL_API_KEY=<mistral-api-key>
   ```

   Create `workspace-agents-config` (environment values):

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | Verified TLS DSN for MacroDB with the login above: `sslmode=verify-full&sslrootcert=/trust/ca.crt`, the DNS name on the server certificate. |
   | `DOCUMENT_PERMISSION_JWT` | A separate random key of at least 32 bytes. It would sign tokens for the inline editing worker, which is not installed. |
   | `PREVIEW_SSH_HOST_KEY` | A throwaway, unencrypted OpenSSH ed25519 private key (`ssh-keygen -t ed25519 -N ''`). The preview listeners are not reachable; the service refuses to start without a valid key. |

   And `workspace-agents-secrets` (files in the secrets volume):

   | Key | Value |
   | --- | --- |
   | `MACRO_API_TOKEN_PRIVATE_KEY` | RSA private PEM that signs the short-lived tokens code-mode programs use to call DSS. See below. |
   | `MCP_CREDENTIALS_KEY` | Standard base64 of 32 random bytes (`openssl rand -base64 32`). It encrypts stored connector credentials. |
   | `FUSIONAUTH_API_KEY`, `FUSIONAUTH_CLIENT_SECRET`, `GOOGLE_CLIENT_SECRET` | Separate random, header-safe values without a trailing newline. Nothing reachable checks them. |

   Code mode makes the Macro API token issuer live. Generate a new RSA key
   pair, put the private key only in `workspace-agents-secrets`, and replace
   `MACRO_API_TOKEN_PUBLIC_KEY` in `workspace-storage-secrets` (and in
   `workspace-connection-gateway-config`, if programs should reach the
   gateway) with its public key. Keep `MACRO_API_TOKEN_ISSUER` in
   `workspace-storage-config`; the harness reads it there. Restart DSS, the
   connection gateway and the harness after rotating it.

   The harness also reads, without changing them: `ISSUER`, `AUDIENCE` and the
   JWT key from `workspace-auth-config`; `INTERNAL_API_KEY`,
   `DOCUMENT_STORAGE_SERVICE_AUTH_KEY` and `MACRO_API_TOKEN_ISSUER` from
   `workspace-storage-config`; `MACRO_API_TOKEN_PUBLIC_KEY`,
   `SYNC_SERVICE_AUTH_KEY` and DSS's unused candidate files from
   `workspace-storage-secrets`; `LEXICAL_SERVICE_AUTH_KEY` from
   `workspace-documents-config`. The connection gateway must use the same
   `INTERNAL_API_KEY`.

## Build the image

From the repository root, exporting the commit as the
[release guide](../../../../docs/guides/self-hosted-release.md#build-windows-laptop-or-linux-runner)
does (a CRLF checkout or a tree holding `.claude/worktrees/` breaks the build):

```sh
git -c core.autocrlf=false archive HEAD | docker build --platform linux/amd64 \
  --build-arg CARGO_BUILD_JOBS=6 -f infra/k8s/self-host/agents/harness.Dockerfile \
  -t workspace-agents:<sha> -
```

The image runs as UID 1000 with `dumb-init`, `git` (the service checks for
`git http-backend` at startup) and Deno 2.9.6 at `/usr/local/bin/deno`
(`DENO_BINARY`). Mirror the base images and pin their digests in your build
as you do for the other images. Push to the private registry and pin the
digest, not the tag.

## Enable it

In the release overlay at the top of a copy of `infra/k8s/`:

```yaml
components:
  # ...the components listed under Prerequisites, then:
  - upcloud-workspace/pilot/agents   # or self-host/agents outside the pilot
images:
  - name: registry.invalid/workspace-agents
    newName: <private registry>/workspace-agents
    digest: sha256:<verified digest>
patches:
  - target: {group: apps, version: v1, kind: Deployment, name: workspace-agents}
    patch: |
      - op: replace
        path: /spec/replicas
        value: 1
```

One replica is enough for a pilot. Replicas coordinate through Postgres and
Redis, so a rolling update briefly runs two. The pod needs up to about 15
database connections (`DATABASE_MAX_CONNECTIONS=10` plus dedicated lock
connections); check the login's limit. Outside the pilot, allow the harness
to reach the database the way the installation already does for DSS.

Render the overlay and check the image, replicas, Secrets, policies and the
DSS environment before applying. `/health` on 8101 answers 200 once the
service is subscribed to its command bus.

## Choosing models

A team owner or admin opens **Settings → AI models**, picks the allowed models
and the default. Until a policy exists the agent refuses to run. Internal
titles, summaries and classifiers use `MODEL_TIER_FAST` and
`MODEL_TIER_SMART`.

## Environment

Real values:

| Name | Value | Why |
| --- | --- | --- |
| `MODEL_PROVIDERS` | `mistral` | Only listed providers are registered; an unroutable model id is an error, never a fallback. |
| `MISTRAL_API_KEY` | Secret `workspace-ai-provider` | Also given to DSS. |
| `MISTRAL_API_BASE_URL` | unset (`https://api.mistral.ai/v1`) | If you change it, change the FQDN in `mistral-egress.yaml`. |
| `MODEL_TIER_FAST`, `MODEL_TIER_SMART` | `mistral/deepseek-v4-1-flash-1017`, `mistral/mistral-large-4-0` | Internal calls. Also given to DSS. |
| `INMEM_MODEL` | unset | Its upstream default is never an allowed model, so new chats start on the workspace default chosen in Settings → AI models. |
| `PUBLIC_MCP` | `off` | Public MCP and its OAuth broker need FusionAuth; they are not mounted. |
| `DENO_BINARY` | `/usr/local/bin/deno` | User chat turns are refused without code-mode tools. |
| `ENVIRONMENT`, `PORT` | `prod`, `8101` | Production cookies and semantics. |
| `KAFKA_BROKERS`, `KAFKA_TRANSPORT` | `workspace-kafka:9092`, `plaintext` | The private broker. |
| `REDIS_URI`, `REDIS_HOST` | `redis://workspace-dragonfly:6379` | Command bus, log streams, chat streams; must answer at startup. |
| `CONNECTION_REGISTRY` | `redis` | Read the connection gateway's registry instead of DynamoDB. |
| `ENABLE_AI_USAGE_ENFORCEMENT`, `ENABLE_AI_USAGE_BILLING` | `false` | Metering would need pricing rows for the Mistral models. |
| `DATABASE_URL`, `DATABASE_MAX_CONNECTIONS`, `PGSSLMODE`, `PGSSLROOTCERT` | Secret, `10`, `verify-full`, `/trust/ca.crt` | Own login, verified TLS. |
| `ISSUER`, `AUDIENCE`, `JWT_SECRET_KEY` | From `workspace-auth-config` | Validate the browser's `macro-access-token`. |
| `INTERNAL_API_KEY`, `DOCUMENT_STORAGE_SERVICE_AUTH_KEY`, `MACRO_API_TOKEN_*`, `SYNC_SERVICE_AUTH_KEY`, `LEXICAL_SERVICE_AUTH_KEY` | Shared Secrets | Service credentials of the peers below. |
| `OVERRIDE_DOCUMENT_STORAGE_SERVICE_URL` | `http://workspace-storage:8080/dss` | DSS internal routes. |
| `OVERRIDE_CONNECTION_GATEWAY_URL` | `http://workspace-connection-gateway:8080` | Chat replies and session frames reach browsers through it. |
| `OVERRIDE_SYNC_SERVICE_URL`, `OVERRIDE_LEXICAL_SERVICE_URL` | `http://workspace-sync:8081`, `http://workspace-lexical:8096` | Document reads and prompt composition. |
| `OVERRIDE_AGENT_HARNESS_SERVICE_URL`, `OVERRIDE_DOCUMENT_COGNITION_SERVICE_URL`, `OVERRIDE_SCHEDULED_ACTION_SERVICE_URL` | `http://127.0.0.1:8101/{agent-harness,cognition,scheduled-action}` | Its own APIs, which code-mode programs and routines call. |
| `OVERRIDE_APP_SERVICE_URL` | `$(ISSUER)` | Browser links; must be the canonical https origin. |
| `REPO_STORAGE_ROOT`, `MAX_REPO_SIZE_BYTES`, `PUSHES_PER_MINUTE` | `/data/agent-git` (emptyDir), 500 MiB, 30 | Agent teammates' repos are off; the directory must exist. |

Dummy values, each safe because nothing reachable checks them (egress allows
only the peers above and the Mistral API, and every AWS client points at a
closed port):

| Name | Value | Why it is safe |
| --- | --- | --- |
| `AWS_ENDPOINT_URL`, `AWS_EC2_METADATA_DISABLED` | `http://127.0.0.1:1`, `true` | SQS, S3, KMS and DynamoDB calls fail at once; no instance metadata. |
| `OVERRIDE_*_URL` for auth, convert, search processing, notification, static files, API gateway, egress, telemetry, unfurl, contacts, email, calendar, agent git, image proxy, editing worker, CapSolver, Gmail, Google Calendar and People, TypeSafe, Gemini, Microsoft Graph; `CURSOR_API_BASE_URL` | `http://127.0.0.1:1` | Services this installation lacks fail fast instead of reaching the internet. |
| `OVERRIDE_MCP_SERVICE_URL`, `OVERRIDE_PREVIEW_GATEWAY_URL` | `https://127.0.0.1:1…` | The egress refuses a cleartext upstream outside local stacks; the in-process agent never dials Macro's own MCP. |
| `HARNESS_BOT_ID` | upstream's `@coder` id | With no Daytona key a sandbox cannot be created. |
| `AI_USAGE_*` | `0` | Only validated while enforcement and billing are off. |
| `FUSIONAUTH_*`, `GOOGLE_CLIENT_*`, `OPENAI_DOMAIN_VERIFICATION_TOKEN`, `MCP_OAUTH_KMS_KEY_ID` | `unused`, closed URL | Public MCP OAuth is not composed or routed. |
| `GITHUB_SYNC_APP_*`, `SLACK_MCP_*`, `GITHUB_CLIENT_*` | `unused`, DSS's candidate PEM | GitHub and connector apps are off and unreachable. |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | `unused` | Speech is served only on the unreachable egress listener. Empty values fail startup. |
| `CONNECTION_GATEWAY_TABLE` | `unused` | Replaced by `CONNECTION_REGISTRY=redis`. |
| Bucket names, `DOCUMENT_STORAGE_SERVICE_CLOUDFRONT_*` | `unused-…`, closed URL, DSS's candidate signer file | Object calls go to the closed AWS endpoint. |
| `PREVIEW_DOMAIN`, `PREVIEW_SSH_HOST` | `preview.invalid`, `ssh.preview.invalid` | Preview listeners (8111, 2222) are not in the Service or any policy. |

Leave unset: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`GOOGLE_GENERATIVE_AI_API_KEY`, `CEREBRAS_API_KEY`, `FIREWORK_API_KEY`,
`DAYTONA_API_KEY`, `COMPUTERS_FLEET`, `TAVILY_API_KEY`, `CAPSOLVER_API_KEY`,
`CODEX_OAUTH_KMS_KEY_ID`, `MACROD_TELEMETRY_SIGNING_KEY` and the Pipedream
settings. Do not set `TYPESAFE_API_KEY`, `POSTHOG_API_KEY` or the Cloudflare
pair to an empty string: an empty value fails startup, while unset turns the
feature off. Do not set `APP_SECRETS_JSON`; it replaces every individual
setting.

## Browser routes

The gateway sends `/agent-harness/`, `/cognition/` and `/scheduled-action/`
to `workspace-agents` with the same verifiers as the route-all DSS default:
GET and HEAD use the read verifier (same-origin Fetch Metadata when the
browser omits `Origin`), every other method needs the exact `Origin`. The harness receives only the
checked session cookie and `Accept`, `Content-Type`, `Origin`, `traceparent`
and `tracestate`. A `macro-api-token` query credential or a percent-encoded
query key is refused with 400. Responses are `private, no-store`, without
upstream cookies. These paths do not upgrade. DSS serves chat history and
streams new chat log entries through GraphQL.

Only these families are forwarded ([`agents-http.conf`](agents-http.conf)):

- `/agent-harness/`: `agent-sessions`, `agent-work-registrations`,
  `agent-*-preferences`, `agent-sandbox-size`, `agent-models`,
  `agent-capabilities`, `agent-mode-choice`, `agent-repositories`,
  `agent-conversations`, `coding-agents`, and `universal_input/classify` and
  `extract`.
- `/cognition/`: `chats`, `decisions`, `database-query`, `preview`,
  `attachments`, `citations`, `id_mapping`, `memory`, `onboarding`,
  `activity`, `skills`, `ai-cost`. Only the single-decision route is
  forwarded; the hosted batch classifier stays unrouted. The legacy chat stream,
  `/chat/completions` (a direct OpenAI proxy) and `structured-completion`
  stay unrouted: they gate models by plan, not by the workspace's AI model
  policy. `database-query` always runs on the fast tier, whatever model the
  request names. Inside the pod, where the agent's GenerateObject tool and
  code-mode programs reach cognition over loopback, strict routing makes
  structured completions run on the fast tier too, and the legacy chat
  stream answers 404.
- `/scheduled-action/`: `scheduled-actions` (routines: list, create, edit,
  run, history and drafts). A routine runs in a session of the in-memory
  agent, so the workspace's model policy applies: a step saved on a model
  the admins no longer allow runs on the workspace default, as a chat does.

Everything else answers 404 before any check: any `internal` segment,
`agent-sessions/user/…`, `scheduled-actions/user/…`, Home suggestions
(`/scheduled-action/suggestions`), `universal_input/thread-due-date`, `/runtime`,
computers and screens (their WebSocket takes a query ticket), Claude sign-in,
voices, Swagger, health, connector OAuth callbacks and client metadata,
Pipedream and Granola webhooks, connectors, web search and fetch, image
generation, confirmed email and calendar actions, imports, the
`/cognition/{version}/` alias, and every other harness prefix (`/mcp` and
its OAuth, `/preview`, `/agent-git`, `/agent-harness-egress`).

## Network

Ingress to TCP 8101 comes only from the gateway and DSS. Egress goes only to
Dragonfly, Kafka, DSS, the connection gateway, the private sync and Lexical
ports of `workspace-documents`, cluster DNS and, through
[`mistral-egress.yaml`](mistral-egress.yaml), `api.mistral.ai` on TCP 443.
DSS may also reach the harness and the Mistral API. The peers' own
allowlists get separate additive policies. The database rule belongs to the
installation: the pilot component adds the harness to
`pilot-database-egress`.

## Features that stay off

| Feature | How it fails |
| --- | --- |
| Daytona sandboxes, `@coder` | No key: startup warns; a managed spawn fails at spawn time. |
| Macro computers, screens, Claude sign-in | `COMPUTERS_FLEET` unset: no operator starts; computer routes answer 503 and are not routed. |
| Cursor and Codex | Use each owner's own keys, which nobody can store here; their APIs are unreachable. |
| Connectors, Pipedream, Macro Connect, MCP OAuth | Pipedream and Connect unset are disabled; callbacks and `/connectors` are not routed. |
| Public MCP, Anthropic, brain, speech, CAPTCHA and Fireworks gateways | Public MCP is not composed; the egress listener (8102) is not reachable. |
| KMS-encrypted agent keys and MCP OAuth tokens | Decryption calls fail against the closed AWS endpoint. |
| Web search, image generation | No Tavily or Gemini key: the tools report they are not configured; the routes are not exposed. |
| Email, calendar, contacts, notifications over SQS | Calls to the closed endpoints fail and are logged; "agent finished" notifications are not delivered. |
| PostHog flags and analytics | Unset: off. The private harness does not start event-trigger workers. The self-hosted web build pins `VITE_ENABLE_EVENT_ROUTINES=false` so it offers only supported triggers. Scheduled and manual runs remain available. Routine templates are off. |
| TypeSafe classification (auto mode, routine conditions, memory saves, retitling) | Unset: those features answer 503 or keep their first result. |
| Agent teammates' git repos | Kept in an `emptyDir`; nothing creates them. |
| Image attachments in prompts | The static file origin is closed; such a turn fails. |

## Tests

Render the installation, write the two gateway ConfigMaps' data to
directories, and run [`test_gateway.py`](test_gateway.py) (see its
docstring). It needs Nginx with `http_auth_request_module`. The route-all
suite loads a render with this component too.

Before deploying an image, run it against a disposable migrated database
with the harness login, Kafka, Dragonfly and Lexical. Use a fixture account
and configure the three catalog models through the workspace model policy.

1. Check `/health`. For each allowed model, create an in-process Macro
   session on that model and ask it to use `ExecuteCode` for a calculation
   with no workspace reads or writes. In the stored session log, match the
   tool call ID to its `completed` update and read the answer by concatenating
   `agent_message_chunk` text in order. A successful provider API request
   alone does not check the harness adapter or executor.
2. Save an enabled one-shot routine with synthetic input using
   `POST /scheduled-action/scheduled-actions`. Do not call
   `/execute`. Read its `/history`: verify `is_success`, a schedule trigger,
   and the expected step output. For an agent step, also check the answer
   in the linked session. The finished routine must have no `next_run_at`.
3. Use the built self-host browser and the
   [workspace GraphQL socket checks](../storage-api/README.md#enable-home-and-drive-subscriptions-separately).
   Stored history proves execution, not that the reply reached the browser.

## Rollback

Remove the component (or the pilot component) from the overlay and apply.
The DSS overrides return to the closed port and its model settings go away;
the gateway answers 404 for the three prefixes. Revoke the login's access as the
owner:

```sql
REVOKE SELECT (singleton, allowed_models, default_model) ON workspace_ai.model_policy FROM pilot_agents;
REVOKE USAGE ON SCHEMA workspace_ai FROM pilot_agents;
ALTER DEFAULT PRIVILEGES FOR ROLE <owner> IN SCHEMA public REVOKE USAGE, SELECT, UPDATE ON SEQUENCES FROM pilot_agents;
ALTER DEFAULT PRIVILEGES FOR ROLE <owner> IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM pilot_agents;
REVOKE USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public FROM pilot_agents;
REVOKE SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM pilot_agents;
REVOKE USAGE ON SCHEMA public FROM pilot_agents;
REVOKE CONNECT ON DATABASE macrodb FROM pilot_agents;
```

Restore DSS's previous `MACRO_API_TOKEN_PUBLIC_KEY` if it was replaced only
for code mode, and delete the harness Secrets. Chats and sessions stay in
MacroDB.
