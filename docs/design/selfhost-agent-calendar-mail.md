# Self-hosted agents: calendar, booking links and mail

For current candidate changes and remaining work, see the
[web pilot handoff](../../infra/k8s/upcloud-workspace/pilot/HANDOFF.md).

## Goal

Agents (chat sessions, code mode and routines) in a self-hosted installation
reach the employee's calendar, booking links and mailbox the way upstream
agents do, acting only as the employee they run for. The installation runs
[`agents`](../../infra/k8s/self-host/agents/README.md),
[`mail`](../../infra/k8s/self-host/mail/README.md) and
[`calendar`](../../infra/k8s/self-host/calendar/README.md).

## How upstream agents reach them

The chat agent is `@macro`, in process in `agent_harness_service`
(`agent_inmem`). Four paths reach calendar and mail:

| Path | What | Where it goes | Credential and acting user |
| --- | --- | --- | --- |
| Native tools (`ai_tools::ToolServiceContext`) | Mail: list inboxes, read threads, labels, `SendEmail`, `SendConfirmedEmail`. Calendar: events, availability, team availability, booking-link settings | MacroDB directly (`EmailPgRepo`, `PgCalendarRepository`, `PgCalendarTeamRepository`, `calendar_scheduling` Postgres repo) as the harness login | The turn's user (`RequestContext::user_id`); every query is keyed on that user's links, calendars and entity access |
| Native tools, writes | Calendar create, edit, delete, RSVP (`CalendarServiceMutations`); booking administration (`SchedulingAdministrationClient`) | `calendar_service` at `CalendarServiceUrl` (`/…`, `/scheduling/…`) | `INTERNAL_API_KEY` as `x-internal-auth-key` plus `x-internal-macro-user-id`; the service authorizes as that user (`macro_authorization` internal claims) |
| Native tools, send | `SendEmail`, `SendConfirmedEmail` insert the message and enqueue `email_scheduled` | Upstream: SQS (`ENABLE_EMAIL_SCHEDULED_QUEUE`), consumed by the email workers | The message row names its link and actor |
| Code mode (`ExecuteCode`, routine code steps) | The SDK's `email` and `calendar` hosts (threads, drafts, send, events, scheduling) | `EmailServiceUrl`, `CalendarServiceUrl`, from the pod (Deno) | A Macro API token the harness signs per run (`MacroApiTokenSigner`, RS256 with `MACRO_API_TOKEN_PRIVATE_KEY`) for the user, with agent, session and correlation claims; each service verifies it with `MACRO_API_TOKEN_PUBLIC_KEY` and scopes it through `agent_correlation` |
| Session MCP servers | `macro` (the workspace tool catalog and code mode), `macro_internal`, `macro-preview` | Egress `/mcp-macro`: `WithMacroMcp` signs a 15-minute token for the session owner and agent, the forwarder (or the actor transport for listings) dials `McpServiceUrl/mcp`: hosted, the gateway's `/mcp` on the harness behind `mcp_auth_proxy::validate_bearer` (a token with agent claims is `ToolCaller::Agent`); local stack, `http://localhost:8101`, the harness itself | Session token to the egress; owner token upstream |

The in-memory runtime skips the `macro` server (its tools are native), but
the session's telemetry catalog lists every advertised server, and a
sandboxed or external runtime uses `macro` for all Macro tools. Preview is a
separate service the fork does not run.

## What failed in the self-hosted build

- `OVERRIDE_CALENDAR_SERVICE_URL` and `OVERRIDE_EMAIL_SERVICE_URL` pointed at
  a closed port, and no policy let the harness reach either service: calendar
  writes, booking administration and every SDK `email`/`calendar` call failed.
- `SendEmail` inserted the message and then failed to enqueue: the harness
  had no `email_scheduled` queue.
- `OVERRIDE_MCP_SERVICE_URL=https://127.0.0.1:1`: the egress forwarder
  refuses non-public addresses, so every `macro` and `macro-preview` listing
  logged `refusing to connect to 127.0.0.1: not a public address`. The
  self-hosted `/mcp` route also accepted only user API keys, not the
  session tokens the egress signs.
- Booking pages and calendar reads look up the user's inboxes with a join on
  `calendar_caldav_credentials`, a table created after the harness login's
  grants.

## Decisions

1. **Service URLs and policies in two subcomponents.** `agents/mail` points
   the harness at `http://workspace-email:8080` and `agents/calendar` at
   `http://workspace-calendar:8080` (both services mount their API at the
   root and under their gateway prefix), and each adds the egress and
   ingress policies both ways. They are separate because mail and calendar
   are optional; each needs `agents` and its service's component.
2. **One internal key.** The harness already holds `INTERNAL_API_KEY` from
   `workspace-storage-config`, the key the calendar service checks. No new
   key. Code mode uses the existing Macro API token key pair.
3. **Macro MCP over loopback.** Self-hosted, the harness serves `/mcp` itself
   (`PUBLIC_MCP=api-key`), so its sessions reach Macro's MCP server at
   `http://127.0.0.1:8101/mcp`, as upstream's local stack does. Three narrow
   changes:
   - The egress forwarder and actor transport can reach one configured
     loopback origin (`with_loopback_origin`); the harness sets it only when
     the MCP service URL is `http://127.0.0.1:<its own PORT>`. The address
     check stays public-only for everything else, and a custom server cannot
     name that origin because it must be `https`.
   - `WithMacroMcp` allows cleartext for that origin only.
   - The API-key `/mcp` route also accepts a Macro API token signed for an
     agent session (agent and session claims, no session scope), the
     credential upstream's `validate_bearer` accepts as `ToolCaller::Agent`.
     Only the harness holds the signing key, and the gateway forwards no
     `Authorization` header to `/mcp`.
4. **Preview off, quietly.** `PREVIEW_MCP=off` leaves the egress without a
   preview upstream; it answers `macro-preview` itself as a server with no
   tools (a call says previews are not available), so sessions find nothing
   instead of logging a failed connection each time.
5. **Mail sends on `workspace_queue`.** `EMAIL_QUEUE_BACKEND=postgres` in the
   harness serves its `email_scheduled` producer from `sqs_pg_connector`, the
   queue the email workers already consume (`email_service::selfhost::queues`).
   `agents/mail/grants.sql` grants the harness login insert on that table.
6. **CalDAV credential columns.** `agents/calendar/grants.sql` grants the
   harness login `SELECT (link_id, calendar_user_addresses)` on
   `calendar_caldav_credentials`; never the sealed secret.

## Per-user access

- Native tools run as the turn's user: mail reads and sends resolve only that
  user's inboxes (`inboxes_for_macro_id`, entity access for shared threads);
  calendar reads use that user's calendars and team sharing settings.
- Internal-key calls name the user in `x-internal-macro-user-id`; the calendar
  service checks the target calendar against that user's links
  (`get_creation_target`, `get_event_mutation_target`). The key itself can
  name any user, as upstream: only DSS, auth and the harness hold it.
- Code-mode and MCP tokens sign one user, minutes from expiry, with the
  session's agent; services refuse a scoped token outside its scope.
- A routine or a turn prompted by someone other than the owner goes through
  the existing owner approvals; nothing here changes them.

NameSearch and ContentSearch call unified search with the caller's identity.
[PostgreSQL mail search](../../crates/search/search_service/SELF_HOST_SEARCH.md)
checks mailbox access on each read. The tools request important mail and
only the first page. Mail-only searches can cross empty windows up to 256
threads. An empty result does not rule out older correspondence.

## Not covered

- Historical list coverage for the contacts consumer. Company homepage
  lookups are a separate [opt-in](../../infra/k8s/self-host/mail/crm-enrichment/README.md).
- `from` aliases: the sender provider asks Gmail; IMAP inboxes send from
  their own address.
- Agent teammates' mailboxes. The employee draft writer is separate and
  available through the [agents/mail component](../../infra/k8s/self-host/agents/README.md#mail-and-calendar).
- Previews, sandboxed runtimes and connectors.

## Release checks

With all three components and the subcomponents installed, as an employee
with a saved mailbox and calendar:

1. Ask the agent for today's events and free time, then to create an event
   with a second employee; it appears in both calendars.
2. Ask for a booking link on the personal calendar; open the public page.
3. Ask it to find a recent thread, draft a reply, and send it; the recipient
   gets it once.
4. Run the same through code mode (`ExecuteCode` with the SDK's `calendar`
   and `email`).
5. A second employee asks for the first one's mail: nothing is returned.
6. `workspace-agents` logs show no `not a public address` refusals and no
   `macro-preview` connection failures.
