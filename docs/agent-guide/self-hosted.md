# Self-hosted web

`MODE=selfhost` uses the standard [Home](home.md), [Drive](files.md), folder
composer, [Tasks](tasks.md) and Projects views. The browser sends app API and
sync requests to the serving origin and keeps hosted browser analytics and
gateway preconnect off. The available services depend on the gateway and
installation. A visible route does not prove its requests succeed. Do not
hide destinations or point missing services at the hosted gateway.

With the [route-all component](../../infra/k8s/self-host/storage-api/route-all/README.md),
upstream DSS answers every `/dss` request the gateway does not route
elsewhere, so a missing feature fails with the service's own error rather
than a gateway `404`.

The self-hosted bundle never starts PostHog, so a remote feature flag reads
its code default, which is usually off. Set flags in `apps/web/.env.selfhost`,
which Vite loads for `MODE=selfhost`, not in upstream source. Generate it from
a hosted session's flags with `infra/k8s/self-host/web/selfhost-flags.py`, and
regenerate it after an upstream merge adds or retires a flag. Keep the fork's
own choices below its `# Fork pins` line, which regeneration preserves. Six
remote flags have no `env` name and stay off. Admins can change a curated set
at runtime; see [workspace feature flags](#workspace-feature-flags).

Before replacing an upstream dependency, trace the user action through its
handlers, stored data, and event consumers. Use upstream tests or a disposable
comparison to establish what the user sees. If the reason for a behavior is
undocumented, say so; propose any change to that behavior separately.

The [DSS PostgreSQL search contract](../../crates/search_service/SELF_HOST_SEARCH.md)
lists which results Home Signal, Drive, Tasks, workspace Search and the CRM
company finder can return. It describes the DSS service, not which route the
gateway currently forwards. Chat's in-channel Find has a separate
[opt-in component](../../infra/k8s/self-host/storage-api/channel-find/README.md).
It shows **Unavailable** if the channel is too large for an exact result.
File body search for PDF, DOCX, spreadsheets and Canvas is not enabled by the
unified search component.

Home and Drive live updates use the browser's same-origin GraphQL socket.
They require the [optional storage WebSocket component](../../infra/k8s/self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately)
in addition to the HTTP GraphQL routes.

The browser still uses [Better Auth email codes](login.md) for enrolled
members. [Meeting setup](calls.md#self-hosted-meetings) stays at `/app/meet/new`
with signed-in joins. [Calendar Files](calendar.md#calendar-files-in-a-self-hosted-workspace)
previews and exports `.ics` files locally without uploading them.
The upstream [Passwords view](passwords.md) uses the optional [Passwords
profile](../../infra/k8s/self-host/storage-api/passwords/README.md). Its gateway
checks live sessions before handing requests to DSS. The base browser build
does not enable it.

The opt-in [collaboration component](../../infra/k8s/self-host/connections/README.md)
keeps the upstream Channels UI and uses the private connection gateway for
channel messages, typing, and presence. The [in-app notification component](../../infra/k8s/self-host/notifications/README.md)
uses MacroDB for notifications and preferences without mobile push or email.
These components do not by themselves enable the Home and Notifications
GraphQL subscription.

## Workspace feature flags

**Settings → Team → Features** (`/app/settings/features`) lets the current
team's owners and admins turn some remote flags on or off for the whole
workspace. Only a `selfhost` build shows it. Each row has the flag's label,
description and switch. **Reset** returns a flag to the build's value. The
page says a reload applies the change. Phones open the same page from the
settings sheet. The nav label is translated; the page and its rows, which come
from the shared catalog, are English.

Before rendering, `features/workspace-features/startup.ts` reads
`GET /auth/workspace/features` (two-second limit) and sets `override` on the
matching flags. Signed out, failed or slow, the build's `.env.selfhost`
values stay. `useFeatureFlag` reads `override` once, so open windows keep
their values until they reload. The
[workspace auth service](../../services/workspace-auth/README.md#workspace-features)
stores the values and checks the roles.

`services/workspace-auth/feature-flags.json` is the catalog: the page and the
server both read it. Add a flag only when all of these hold:

- No module reads it while loading (top-level `isFeatureEnabled`, a
  module-level value), since start-up sets `override` after modules load.
- Every request it adds reaches a service the base install serves. Check the
  gateway maps under `infra/k8s/self-host/`, the private `workspace-documents`
  routes and the runtime grants, not only the route's existence upstream.
- No server checks the same PostHog key; self-hosted servers see it as off.
- It is not email, calendar sync, AI or agents, connectors, GitHub, billing,
  telemetry or another hosted-only feature. If unsure, leave it out.

The catalog offers Gantt timeline, Recent view, Document history, Carousel
create menu, Chat sections, Resizable Chat sections and Chat threads tab.
Flags left out for a backend the base install lacks include entity
appearance (its routes are not served), task start date, source and templates
(the private task API refuses them), Activity (the runtime grants omit
activity payloads), channel tags and team tag sharing (no write grants), the
Office and design editors (no simple save route), in-app tours, time tracking
(server-side PostHog check), and anything needing the optional in-app
notification component (unified notifications, channel notification settings
and gutter, notified sort). Soup grouping is left out until grouping by
project is checked without the Tasks and Projects grants.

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

With the opt-in [private folder copy mode](../../infra/k8s/self-host/storage-api/file-lifecycle/README.md#include-one-plain-markdown-note),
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
| Meetings | [meetings.mjs](../../services/workspace-documents/tests/meetings.mjs) checks member media, guest denial, revocation and TURN/TLS. Its start and manage steps use the retired Home controls. |
| Inference | [Private API tests](../../services/workspace-documents/src/inference/test.rs) and [egress tests](../../services/workspace-documents/src/inference/egress/test.rs) cover the remaining standalone inference API. The Agents view does not call it. Local prompts do not fall back to external inference. |

The optional [Databases, Forms and CRM components](../../infra/k8s/self-host/storage-api/data-workflows/README.md)
connect selected upstream APIs for row editing, channel and team Database
sharing, signed-in form responses, CRM pipelines and manual company/contact
records. Database sharing uses the existing Chat recipient picker and team
read. These checks do not cover the full Sales workspace or anonymous form links.
The separate [form layout component](../../infra/k8s/self-host/storage-api/data-workflows/form-layout/README.md)
has a packaged browser check for live Build edits, cold reopen, Edit
revocation and respondent publication. It uses the channel-sharing API, not
the Share dialog.

The [Tasks and Projects candidate](../../infra/k8s/self-host/storage-api/tasks-projects/README.md)
uses upstream GraphQL initiatives and saved-view definitions, not the legacy
`workspace-home` saved filters. Keep it off pending narrow-role qualification.
The private room service does not support project descriptions.

Calendar Files is still part of the self-hosted browser. Its
[file tests](../../apps/web/src/features/calendar/core/calendar-file.test.ts)
and [browser fixture](../../apps/web/src/features/calendar-view/browser-test/calendar-file.browser.e2e.ts)
cover the bounded parser and the local preview/download path.
