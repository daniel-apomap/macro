# Agent harness on Mistral

This opt-in component deploys upstream's `agent_harness_service` as
`workspace-agents`: the chat agent, cognition (chats, memory) and routines.
Every model call goes to the Mistral API and nowhere else. It adds a
Deployment and Service on TCP 8101 (zero replicas, placeholder image), the
browser routes `/agent-harness/`, `/cognition/` and `/scheduled-action/`
behind the session verifiers, a DSS patch with the same Mistral-only model
settings, and default-deny policies with a Cilium FQDN rule for
`api.mistral.ai`. The [pilot component](../../upcloud-workspace/pilot/agents/)
adds the database policy and registry pull Secret.

## Workspace people and profiles

The component patches `workspace-auth` to serve the SDK's `auth` and
`contacts` reads on `workspace-agent-directory:8082`. Only the harness
can reach this listener. Never proxy it at the gateway. It verifies
the harness's RS256 token with the same issuer and public key as DSS.
The browser listener still requires the live browser session.

`macro.users.me()`, names, pictures, `search()` and `teammates()` use
the current verified workspace directory. Other teams, deactivated users
and external address books are not available. No account or team writes
are exposed. Roll out the new auth image before switching the harness.

`WORKSPACE_UNIFIED_ADMINS=true` on DSS and the harness lets admins
manage shared team runtimes and team bots. It grants no access to
private resources. Leave it unset for hosted role checks.

## Prerequisites

1. **Components.** Use it with `storage-api`, `storage-api/browser-graphql`,
   `storage-api/browser-graphql/websocket` (live replies), `storage-api/route-all`,
   `storage-api/sync`, `storage-deps`, `connections` and
   [static files](../static-files/README.md). DSS delivers chat
   log entries to authorized viewers over the workspace GraphQL socket.
2. **Fork changes in the image.** Upstream's binary cannot start here without
   them: `CONNECTION_REGISTRY=redis` (no DynamoDB connection table),
   `PUBLIC_MCP=api-key` (public MCP without the FusionAuth OAuth broker; each
   request authenticates with the caller's own user API key),
   `MODEL_PROVIDERS=mistral` (only
   the Mistral client; an unroutable model is an error, never a fallback).
   Blank or unsupported values stop startup. Only an absent variable selects
   the upstream router. Also set
   `LEXICAL_SERVICE_AUTH_KEY` for Lexical calls.
3. **Migrations.** Including `20261130210125_workspace_ai_model_policy.sql`,
   `20261208140213_workspace_ai_default_efforts.sql` and
   `20261208155515_workspace_ai_routine_efforts.sql` (rerun both
   `grants.sql` files after them).
   If `source_items` is unused,
   [disable its write triggers](../upgrade/README.md#optional-soup-listing-projection)
   so chat creation does not need `TEMPORARY`.
4. **Login.** A dedicated non-owner login (for example `pilot_agents`). On a
   new login run the [compatibility bootstrap](../upgrade/README.md#public-runtime-grants),
   then as the migration owner:

   ```sh
   psql -X "$OWNER_URL" -v agents_role=pilot_agents -v owner_role="$MIGRATION_OWNER" \
     -f infra/k8s/self-host/agents/grants.sql
   ```

   Then rerun `services/workspace-auth/grants.sql`; its team bootstrap
   assertion must still pass. The pod uses up to about 15 connections.
5. **Kafka topics.** On a fresh broker create the topics the harness reads
   (see [storage-deps](../storage-deps/README.md#topics)); a consumer that
   cannot start stops the service.
6. **Secrets.** `workspace-ai-provider` holds `MISTRAL_API_KEY` (also given to
   DSS). `workspace-agents-config` holds:

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | The login above, `sslmode=verify-full&sslrootcert=/trust/ca.crt`. |
   | `DOCUMENT_PERMISSION_JWT` | Random, at least 32 bytes (the inline editing worker is not installed). |
   | `PREVIEW_SSH_HOST_KEY` | A throwaway unencrypted ed25519 private key; required at startup, never reachable. |

   `workspace-agents-secrets` holds:

   | Key | Value |
   | --- | --- |
   | `MACRO_API_TOKEN_PRIVATE_KEY` | RSA private PEM for code-mode tokens to DSS. Put its public key in DSS's (and optionally the connection gateway's) `MACRO_API_TOKEN_PUBLIC_KEY`, then restart all three. |
   | `MCP_CREDENTIALS_KEY` | `openssl rand -base64 32`. |
   | `FUSIONAUTH_API_KEY`, `FUSIONAUTH_CLIENT_SECRET`, `GOOGLE_CLIENT_SECRET` | Random header-safe placeholders; nothing reachable checks them. |

   `workspace-internal-rpc-agents` holds the harness's certificate for
   [internal gRPC](../internal-rpc/README.md).

   The harness also reads the JWT settings from `workspace-auth-config`,
   internal keys from `workspace-storage-config` and `workspace-storage-secrets`,
   and `LEXICAL_SERVICE_AUTH_KEY` from `workspace-documents-config`.

## Enable

Build per the [release guide](../../../../docs/guides/self-hosted-release.md#build).
The image runs as UID 1000 with `git` (checked at startup) and Deno at
`/usr/local/bin/deno`. In the release overlay:

```yaml
components:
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

`/health` answers 200 once the service is subscribed to its command bus.
Until an owner or admin saves a policy in **Settings → AI models**, the agent
refuses to run. A turn whose chat left its effort at Default runs at the
policy's effort for the model, if one is set: a routine run or draft at its
routine effort, else at the default effort; Mistral receives
`reasoning_effort` only with a value that model takes. Internal titles, summaries and classifiers use
`MODEL_TIER_FAST` and `MODEL_TIER_SMART`.

## Chat images

The browser stores an upload reference under `$(ISSUER)/static-file/file/{id}`.
The harness matches that exact route using `OVERRIDE_STATIC_FILE_PUBLIC_URL`
and reads the bytes from `OVERRIDE_STATIC_FILE_SERVICE_URL` with the internal
key and the session owner's identity. The file service checks current access
on each read. The model receives an inline WebP, not a credential. Do not
make the gateway's file routes public. Install the network policies and both
URL settings with the harness image. No data migration is needed.

## Mail and calendar

Two subcomponents give agents the employee's mail and calendar, the way
upstream agents reach them (design:
[`selfhost-agent-calendar-mail.md`](../../../../docs/design/selfhost-agent-calendar-mail.md)).
Add each after `agents` and its service's component, and run its grant file
as the migration owner (`-v agents_role=pilot_agents`):

| Subcomponent | Needs | Harness settings | Grants |
| --- | --- | --- | --- |
| [`mail/`](mail/kustomization.yaml) | [`mail`](../mail/README.md) | `OVERRIDE_EMAIL_SERVICE_URL=http://workspace-email:8080`, `ENABLE_EMAIL_SCHEDULED_QUEUE=true`, `EMAIL_QUEUE_BACKEND=postgres` | [`mail/grants.sql`](mail/grants.sql): send on `workspace_queue` |
| [`calendar/`](calendar/kustomization.yaml) | [`calendar`](../calendar/README.md) | `OVERRIDE_CALENDAR_SERVICE_URL=http://workspace-calendar:8080`, `CALENDAR_TEAM_SHARING_ENABLED=true` | [`calendar/grants.sql`](calendar/grants.sql): which links have a CalDAV calendar |

Each adds the harness's egress to the service's port 8080 and the service's
ingress from the harness. `agents/mail` also lets the email API request
drafts from the internal harness on TCP 8101. The browser never calls the
writer directly. The email service checks thread ownership and saves a
draft, not a sent message. What reaches what, always as the acting employee:

- Native tools read mail, calendars, availability and booking-page settings
  from MacroDB as the harness login. `SendEmail` and `SendConfirmedEmail`
  queue the send on `email_scheduled`, which the email workers deliver.
- Calendar writes and booking administration call the calendar service with
  `INTERNAL_API_KEY` and the acting user (`x-internal-macro-user-id`); the
  service checks the calendar against that user's links.
- With [`sales/`](sales/kustomization.yaml) and the
  [`sales`](../sales/README.md) component, code mode's `macro.sales` reads
  quotes, prices and stock and drafts quotes; no grants are needed.
- Code mode's `email` and `calendar` SDK hosts are the two services, with the
  per-run Macro API token the harness signs (the services already hold its
  public key).

The compatibility bootstrap covers the upstream mail and calendar tables only
if the harness login was created after their migrations; otherwise grant
them by name as for any upgrade.

### Private mail attachments

The optional [pilot component](../../upcloud-workspace/pilot/agents/attachments/kustomization.yaml)
uses the Drive viewer's authenticated read path in both agent runtimes.
It sends PDFs and raster images, and sends the published PDF rendition of
an Office upload. Native rooms without a file are not attachments. A failed
read aborts the send. Without this component, leave `ATTACHMENT_BUCKET` unset
on the harness so that only plain sends work.

1. Require `agents/mail` and `drive-objects` on the same private S3 origin.
   Set `enable_agent_mail_attachments` with both storage options. Issue the
   new identity's credentials directly into `workspace-agent-attachments`
   (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`), never into state.
2. Add `agents/attachments` from the pilot after those components. Check
   the rendered Drive policy permits only the private object host on 443.
   Only the attachment client gets these keys, not other tools.
3. Before rollout, verify an employee can send a permitted test PDF and
   the recipient gets the same bytes. Revoke access and repeat: the send
   must fail without queuing a plain message. Remove the component and
   restart the harness before retiring the identity.

## Configuration

[`harness.yaml`](harness.yaml) holds the real and placeholder environment.
Placeholders are safe because egress allows only the peers and Mistral and
every AWS client points at a closed port (`AWS_ENDPOINT_URL=http://127.0.0.1:1`).
Leave provider keys such as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`DAYTONA_API_KEY` and `TAVILY_API_KEY` unset. Do not set `TYPESAFE_API_KEY`
or the Cloudflare pair to an empty string: empty fails startup, unset turns
the feature off. `POSTHOG_API_KEY` must exist but is never used. Do not set `APP_SECRETS_JSON`; it
replaces every individual setting. If `MISTRAL_API_BASE_URL` changes, change
[`mistral-egress.yaml`](mistral-egress.yaml) too.

`CODE_EXECUTION_RUNNER=in_process` runs agents' programs with Deno inside the
harness container, limited by Deno's permission flags, the pod's security
context and its network policy. Upstream runs them in a separate service with
a kernel sandbox and refuses this setting outside a local stack; the fork also
accepts it where `MODEL_PROVIDERS` is set, because every program here comes
from the company's own members and agents.

`GITHUB_ACCOUNT_LINK=off` answers "not linked" for every member's GitHub
account. The hosted login service keeps those links; without this setting the
agents' app list and onboarding fail when they ask it.

`FEATURE_FLAGS_ENABLED` turns on event routines and routine suggestions, which
the pilot's web build shows. Add a key only with its grants and services.

`MISTRAL_WEB_SEARCH=premium` (or `enabled` for standard search) (harness and DSS) answers `WebSearch` and
`macro.web.search()` for every allowed model with Mistral's built-in
`web_search` tool on `MISTRAL_WEB_SEARCH_MODEL`; `premium` uses
`web_search_premium`, and unset turns search off. Mistral runs the search, so
egress is unchanged, and bills each search on top of the search model's
tokens. `WebFetch` is refused. An unknown value, or the setting without
`MISTRAL_API_KEY`, fails startup
([design](../../../../docs/design/selfhost-mistral-websearch.md)).

## Switching to Mistral 5 Flash and Nano

The catalog does not grant access. If the current default is retiring,
choose DeepSeek V4.1 Flash before rollout if approved. Otherwise the agent
will stop until an admin saves a new default. Check `MODEL_TIER_SMART`,
`MODEL_TIER_FAST`, `MISTRAL_WEB_SEARCH_MODEL` and any editing overrides
for retired IDs in the private overlay.

Roll out workspace-auth, the harness, DSS, the web app and the editing
worker together. In **Settings → AI models**, enable the approved models,
select the default and save. Review saved agents and routines. Both new
models accept low, high and max, not medium. No database migration is needed.

## Upgrading after Muse Ember 1.1 retirement

The self-hosted router now builds only Mistral. The policy readers ignore
retired models and their chat and routine efforts. They never add a model.
If Muse Ember was the default, the agent refuses to run until an owner or
admin saves a valid default in **Settings → AI models**. If it was the only
model, the admin must explicitly allow a replacement. No database migration
is needed.

1. Before rollout, have an admin uncheck Muse Ember and save the policy
   with an approved default. If no replacement is approved, leave the
   agent disabled after rollout. Review agents and routines that used it.
2. Remove `agents/openrouter` from private overlays and any manual
   `OPENROUTER_API_KEY` or `OPENROUTER_API_BASE_URL` settings. Roll out the
   updated web app, workspace-auth, harness and DSS together.
3. Verify neither workload references `workspace-openrouter`. Remove the
   old `workspace-agents-openrouter-egress` policy if it was not pruned,
   delete the unused Secret and revoke the key at OpenRouter.

## Routes and network

[`agents-http.conf`](agents-http.conf) forwards only allowlisted families with
the route-all verifiers (reads via the read verifier, writes need the exact
`Origin`), only the checked cookie and a few headers, and `private, no-store`
responses. Everything else, including `internal` segments, `/chat/completions`,
`structured-completion`, computers, connectors and OAuth callbacks, web
search, image generation, MCP OAuth discovery and the `/preview` and
`/agent-git` prefixes, answers 404. Routines run in agent sessions, so the
workspace model policy applies to them.

[`agents.conf`](agents.conf) serves the exact `/mcp` route to MCP clients with
a well-formed `x-macro-user-api-key` and answers 401 without one. It forwards
the key, the MCP transport headers and the public `Host`, never a cookie;
`OVERRIDE_MCP_PUBLIC_URL` is the workspace origin, so the harness accepts that
host. The harness refuses delegated account-manager keys.

Ingress to 8101 comes only from the gateway and DSS. Egress reaches
Dragonfly, Kafka, DSS, static files on TCP 8080, the connection gateway, the room service's private
sync and Lexical ports, DNS and `api.mistral.ai:443` (plus the mail and
calendar services with the subcomponents above).

Sessions reach Macro's own MCP server (the `macro` server every session is
given) on this harness's `/mcp` over loopback
(`OVERRIDE_MCP_SERVICE_URL=http://127.0.0.1:8101`), as a local stack does.
The egress signs each call with a short-lived token for the session's owner
and agent; the API-key route accepts that token, and the gateway never
forwards an `Authorization` header to `/mcp`. That one loopback origin is
the only non-public address the session egress reaches. `PREVIEW_MCP=off`:
the `macro-preview` server is answered by the egress with no tools.

## Private routines, notifications and task matching

The private harness supplies just the event routines and routine suggestions
flags to the scheduler. The upstream event consumers, owner authorization and
routine replay rules still apply. Classifier conditions, label and date
triggers are separate. Starter templates are a web switch. Session completion
and input requests use in-app delivery through MacroDB, Kafka and the
connection gateway, with the original session audience and mute rules.
Build the [pilot profile](../upgrade/README.md#3-check-the-pilot) for these controls.

`DSS_TASK_EMBEDDING_KEY` selects `mistral-embed` for new task and draft
similarity checks. Task titles and text go to Mistral. The existing pgvector
store uses 1,536 dimensions, so we zero-extend the 1,024 component vectors,
which preserves cosine distance. Rank by the best field and use the existing
Mistral-routed duplicate judge on new tasks. There is no model identifier
on the stored rows. Use an empty or exclusively Mistral corpus; do not run
the hosted embedding backfill or switch providers on a populated corpus.

## Features that stay off

Daytona sandboxes, Macro computers, Cursor and Codex, previews, connectors
and MCP OAuth (so no Claude.ai or ChatGPT web connector), KMS-encrypted keys,
image generation, mail and calendar without the subcomponents above,
SQS notification delivery, TypeSafe classification, and image attachments
in prompts. Web search uses the configured Mistral tool.

## Tests

Run [`test_gateway.py`](test_gateway.py) against a rendered installation (see
its docstring; needs Nginx with `http_auth_request_module`). Before deploying
an image, run it against a disposable migrated database with the harness
login: check `/health`, a chat turn using `ExecuteCode` on each allowed
model, a one-shot routine's `/history`, and a signed-in browser receiving the
reply. With the mail and calendar subcomponents, run the design's
[release checks](../../../../docs/design/selfhost-agent-calendar-mail.md#release-checks).

## Rollback

Remove the component and apply: the three prefixes answer 404 and DSS loses
the harness URL and model settings. Revoke the login's grants and
`workspace_ai` access as the owner, restore DSS's previous
`MACRO_API_TOKEN_PUBLIC_KEY` if it was replaced, and delete the harness
Secrets. Chats stay in MacroDB.
