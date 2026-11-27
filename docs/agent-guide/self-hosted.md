# Self-hosted web

`MODE=selfhost` uses the standard [Home](home.md), [Drive](files.md), folder
composer, [Tasks](tasks.md) and Projects views. The browser sends app API and
sync requests to the serving origin and keeps hosted browser analytics and
gateway preconnect off. The available services depend on the gateway and
installation. A visible route does not prove its requests succeed. Do not
hide destinations or point missing services at the hosted gateway.

The browser still uses [Better Auth email codes](login.md) for enrolled
members. [Meeting setup](calls.md#self-hosted-meetings) stays at `/app/meet/new`
with signed-in joins. [Calendar Files](calendar.md#calendar-files-in-a-self-hosted-workspace)
previews and exports `.ics` files locally without uploading them.

## Private feature test evidence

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

Calendar Files is still part of the self-hosted browser. Its
[file tests](../../apps/web/src/features/calendar/core/calendar-file.test.ts)
and [browser fixture](../../apps/web/src/features/calendar-view/browser-test/calendar-file.browser.e2e.ts)
cover the bounded parser and the local preview/download path.
