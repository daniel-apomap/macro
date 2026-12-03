# Self-hosted web

`MODE=selfhost` uses the standard [Home](home.md), [Drive](files.md),
[Tasks](tasks.md), Projects and Channels views. The browser sends API and sync
requests to the serving origin and keeps hosted analytics and gateway
preconnect off. Which features work depends on the installed gateway
components; a visible route does not prove its requests succeed. Do not hide
destinations or point missing services at the hosted gateway. With
[route-all](../../infra/k8s/self-host/storage-api/route-all/README.md), DSS
answers every unrouted `/dss` request, so a missing feature fails with the
service's own error rather than a gateway `404`.

Members sign in with [email codes](login.md); there is no external sign-in.
[Calls and meeting links](calls.md) run in DSS; guests can join standalone
links without an account. [Calendar Files](calendar.md) previews and exports
`.ics` files locally. Search covers the sources in the
[PostgreSQL search contract](../../crates/search_service/SELF_HOST_SEARCH.md).
Home, Drive and AI chat live updates use the same-origin GraphQL socket
([websocket component](../../infra/k8s/self-host/storage-api/browser-graphql/websocket/README.md)).
Optional profiles such as Databases, Forms and CRM, Tasks and Projects, and
Passwords are described in their
[component READMEs](../../infra/k8s/self-host/README.md#component-index).

Before replacing an upstream dependency, trace the user action through its
handlers, stored data and event consumers, and compare what the user sees.

## Flag policy

<<<<<<< HEAD
The self-hosted bundle never starts PostHog, so a remote flag reads its code
default, usually off. Set flags in `apps/web/.env.selfhost`, which Vite loads
for `MODE=selfhost`, not in upstream source. After an upstream merge run
`python3 infra/k8s/self-host/web/selfhost-flags.py --check` and choose an
explicit value for each new flag with an `env` name. A hosted flag export can
seed the file but does not show that the private backend supports a feature.
Keep the fork's choices below `# Fork pins`, which generation preserves.
Flags without an `env` name keep their code defaults.
=======
Home and Drive live updates use the browser's same-origin GraphQL socket.
They require the [optional storage WebSocket component](../../infra/k8s/self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately)
in addition to the HTTP GraphQL routes.

The browser still uses [Better Auth email codes](login.md) for enrolled
members. [Calls and meeting links](calls.md#self-hosted-meetings) use upstream
storage; guests can join standalone links without an account. [Calendar Files](calendar.md#calendar-files-in-a-self-hosted-workspace)
previews and exports `.ics` files locally without uploading them.
The upstream [Passwords view](passwords.md) has no self-hosted profile; the
gateway keeps `/dss/passwords` private and the browser build does not enable it.

The opt-in [collaboration component](../../infra/k8s/self-host/connections/README.md)
keeps the upstream Channels UI and uses the private connection gateway for
channel messages, typing, and presence. The [in-app notification component](../../infra/k8s/self-host/notifications/README.md)
uses MacroDB for notifications and preferences without mobile push or email.
These components do not by themselves enable the Home and Notifications
GraphQL subscription.

With the [static file component](../../infra/k8s/self-host/static-files/README.md),
only current viewers of a file's original channel or document can open its
attachments. Copying an attachment link or forwarding its message does not
give the recipient that access. New Canvas media uses the same private
document media route as Markdown. Settings accepts uploaded PNG, JPEG, GIF,
WebP and AVIF profile pictures; only currently selected pictures are
visible across the workspace.
>>>>>>> worktree-agent-a12b847c0ee7b7827

## Workspace feature flags

**Settings → Team → Features** (`/app/settings/features`) lets the team's
owners and admins turn some remote flags on or off for the whole workspace.
Only a `selfhost` build shows it; phones open it from the settings sheet.
**Reset** returns a flag to the build's value, and a reload applies a change.

Before rendering, `features/workspace-features/startup.ts` reads
`GET /auth/workspace/features` (two-second limit) and sets `override` on the
matching flags. Signed out, failed or slow, the `.env.selfhost` values stay.
`useFeatureFlag` reads `override` once, so open windows keep their values
until reload. `workspace-auth` stores the values and checks roles.

`services/workspace-auth/feature-flags.json` is the catalog read by both the
page and the server; the auth response lists which optional profile switches
it accepts. Add a flag only when all of these hold:

- No module reads it while loading (top-level `isFeatureEnabled`, a
  module-level value), since start-up sets `override` after modules load.
- Every request it adds reaches a service the base install or its opt-in
  profile serves; check the gateway maps under `infra/k8s/self-host/`, the
  `workspace-documents` routes and the grants, not only upstream.
- No server checks the same PostHog key unless the self-hosted service uses
  the same workspace setting through a qualified adapter.
- It is not email, calendar sync, AI or agents, connectors, GitHub, billing,
  telemetry or another hosted-only feature. If unsure, leave it out.

The catalog offers Gantt timeline, Recent view, Document history, Carousel
create menu, Chat sections, Resizable Chat sections and Chat threads tab.
The Tasks Features, CRM merge and CRM email policy profiles add their own
switches when installed. Task Source, channel tags, Office and design
editors, in-app tours and time tracking stay out.

## AI models

**Settings → Team → AI models** (`/app/settings/ai-models`) lets the team's
owners and admins choose which models employees can use with the AI agent and
which one new chats start with. Only a `selfhost` build shows it. **New chats
start on** lists only checked models; **Save** stays disabled until one is
checked. Until a policy is saved, employees cannot use the agent.

The page reads and replaces the policy through `GET` and
`PUT /auth/workspace/ai-models`. `services/workspace-auth/ai-models.json` is
the catalog shared by the page, `workspace-auth` and the agent service. The
agent's model picker lists only allowed models with the admin default
preselected; a remembered model that is no longer allowed falls back to that
default, as do a database's chat button and new routine steps
(`features/workspace-ai-models/use-default-agent-model.ts`). The agent caches
the policy for up to 30 seconds.

<<<<<<< HEAD
The agent is the [agents component](../../infra/k8s/self-host/agents/README.md):
upstream's harness with every model call on Mistral. It refuses a model the
workspace did not enable and never falls back to another provider. Internal
calls (titles, summaries, compaction, database questions) use the component's
fast and smart tier models. Routines follow the same policy; only scheduled
and manual runs fire.
=======
The agent itself is the [agents component](../../infra/k8s/self-host/agents/README.md):
upstream's `agent_harness_service` with every model call on Mistral. The
server refuses a model the workspace did not enable, and an unknown model
fails rather than falling back to another provider. Internal calls (titles,
summaries, compaction) run on the component's fast and smart tier models, and
so do a database's question answers (the fast one). Routines run in sessions
of the same agent, so the policy applies to them too; only scheduled and
manual runs fire, since event triggers need PostHog.

The AI tab reads chat history over GraphQL HTTP and receives live replies on
the [same-origin GraphQL socket](../../infra/k8s/self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately).
Both use the same session visibility rule. A working harness health endpoint
does not verify that replies reach the browser.

## Native editor qualification

Use the [editor cutover](../../infra/k8s/self-host/storage-api/sync/README.md)
to opt in to DSS creation of Markdown, tasks, spreadsheets and Canvas. Their
existing editors use the private PostgreSQL room store. Run
[`upstream-editors.mjs`](../../services/workspace-documents/tests/upstream-editors.mjs)
on the disposable combined release. It signs in two users, creates documents
from Drive and Tasks, checks a Status change in a fresh browser context, and
checks live edits and denial after revocation. It uses the direct-access API
to set up sharing.

With the optional channel-sharing grants installed,
[`editor-channel-sharing.mjs`](../../services/workspace-documents/tests/editor-channel-sharing.mjs)
uses the unchanged Share dialog to forward a document with Edit access. It
checks both directions of live editing and revokes the recipient's access
from the roster.

[`editor-link-sharing.mjs`](../../services/workspace-documents/tests/editor-link-sharing.mjs)
checks **Share > Only people with access** on teamless Markdown under the
upstream link default. A link-only editor loses access. A separate channel
Edit grant still works. The upstream mutation removes standalone non-owner
direct user grants when restricting the link to Off or Team.

[`editor-logout.mjs`](../../services/workspace-documents/tests/editor-logout.mjs)
uses two independent logins for the same account. It checks that logging out
one session closes that session's room and the other session can still save.

With the opt-in [private folder copy mode](../../infra/k8s/self-host/storage-api/file-lifecycle/README.md),
Drive's existing **Duplicate** action supports a wholly owned folder with
one media-free plain Markdown note. The copy starts private and contains the
last committed text, not the original note's edit history. Unsupported items
and edits that commit during the copy cause the whole copy to fail.

## Private feature test evidence

Test backend behavior and access rules through signed-in API and socket
requests; use the browser for representative user workflows, reported UI
failures, and behavior that depends on the browser. Do not repeat every
backend case in the UI.

The shared screens do not use the old workspace-specific UI adapters. The
fixtures below record the private contracts and cases to retest as the gateway
changes. Tests that select the retired Home or Drive controls require the old
web build. None of these fixtures proves the replacement services support the
same workflows.

| Area | What the existing fixture checks |
| --- | --- |
| Notes and media | [browser.mjs](../../services/workspace-documents/tests/browser.mjs) checks email OTP, two-person editing, and fresh read, search and media denial after revocation. |
| Folders and Markdown | [folders.mjs](../../services/workspace-documents/tests/folders.mjs) checks inherited and direct grants, Markdown import and bulk export, filing, trash and restore, and history snapshots and forks. |
| Download-only folder files | [files.mjs](../../services/workspace-documents/tests/files.mjs) checks upload and download, size limits, and denial after folder access is revoked. The shared Drive does not call this file API. |
| Tasks and saved filters | [tasks.mjs](../../services/workspace-documents/tests/tasks.mjs) checks status, assignees, team numbering and task-board membership. [saved-views.mjs](../../services/workspace-documents/tests/saved-views.mjs) checks isolation, revisions and deletion of personal `workspace-home` definitions. |
| Search and messages | [search.mjs](../../services/workspace-documents/tests/search.mjs) checks bounded search and current grants. [conversations.mjs](../../services/workspace-documents/tests/conversations.mjs) and [discussions.mjs](../../services/workspace-documents/tests/discussions.mjs) cover private group membership, live messages and document discussion access. |
| Share notifications | [notifications.mjs](../../services/workspace-documents/tests/notifications.mjs) checks recipient-only notices, dismissal, replay and revocation. It does not cover the shared Notifications feed. |
| Inference | [Private API tests](../../services/workspace-documents/src/inference/test.rs) and [egress tests](../../services/workspace-documents/src/inference/egress/test.rs) cover the remaining standalone inference API. The Agents view does not call it. Local prompts do not fall back to external inference. |

The optional [Databases, Forms and CRM components](../../infra/k8s/self-host/storage-api/data-workflows/README.md)
connect selected upstream APIs for row editing, channel and team Database
sharing, signed-in form responses, CRM pipelines and manual company/contact
records. Database sharing uses the existing Chat recipient picker and team
read. With the optional [public forms component](../../infra/k8s/self-host/storage-api/data-workflows/public-forms/),
people without accounts can open and answer a form set to anyone with the
link. They cannot read the response list. Marking responses anonymous is a
separate choice and does not make a members-only form public.
The separate [form layout component](../../infra/k8s/self-host/storage-api/data-workflows/form-layout/README.md)
has a packaged browser check for live Build edits, cold reopen, Edit
revocation and respondent publication. It uses the channel-sharing API, not
the Share dialog.

The [Tasks and Projects candidate](../../infra/k8s/self-host/storage-api/tasks-projects/README.md)
uses upstream GraphQL initiatives and saved-view definitions, not the legacy
`workspace-home` saved filters. Keep it off pending narrow-role qualification.
Project descriptions are a [separate opt-in](../../infra/k8s/self-host/storage-api/tasks-projects/descriptions/README.md).
They use the existing direct editor socket and live Project access.

Calendar Files is still part of the self-hosted browser. Its
[file tests](../../apps/web/src/features/calendar/core/calendar-file.test.ts)
and [browser fixture](../../apps/web/src/features/calendar-view/browser-test/calendar-file.browser.e2e.ts)
cover the bounded parser and the local preview/download path.
>>>>>>> worktree-agent-a12b847c0ee7b7827
