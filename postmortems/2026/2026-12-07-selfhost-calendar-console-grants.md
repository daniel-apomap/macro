---
pr: 0
title: "fix(selfhost): unblock Calendar and Soup on the self-hosted build"
date: 2026-12-07
area: "selfhost"
crates:
  - "apps/web"
paths:
  - "apps/web/src/features/calendar/hooks/use-calendar-sources.ts"
  - "apps/web/src/features/workspace-settings/employee-dialog.tsx"
  - "infra/k8s/self-host/storage-api/route-all/release-grants.sql"
severity: user-facing
source: written
---

# fix(selfhost): unblock Calendar and Soup on the self-hosted build

Not yet merged through a pull request.

## Symptom

On the self-hosted pilot, Calendar showed loading placeholders forever. Home
and Soup lists logged "email links are unavailable" and failed their
backfills. The console filled with 404s for services the build does not run.
Opening an employee's mail and calendar dialog briefly replaced the Team page
with its skeleton.

## Root cause

- The visible-calendars query is disabled in self-hosted builds, and a
  disabled query stays pending, so `sourcesReady` never became true.
- Upstream migrations added `email_imap_link_state` and other tables after
  the DSS login was bootstrapped. Default grants on new tables are revoked,
  and nothing recorded which new tables to grant, so `user.emailLinks` failed
  and took every Soup query that selects it down with it.
- Several surfaces called hosted-only services without the self-hosted gate
  their sibling queries already had (GitHub reauth, booking links, computers
  rollout, email labels, Outlook providers, CRM email opt-in, sync wakeups).
  Prompt ids were percent-encoded (`%3A`), which the gateway refuses.
- The employee dialog read its loading resource during render, which
  suspended the Team page's boundary behind the dialog.

## Fix

Self-hosted builds treat calendar sources as ready, skip the hosted-only
calls at their existing gating points, and keep `:` in prompt id paths.
`route-all/release-grants.sql` grants the new tables DSS uses by name, and
the release guide applies it after every upgrade's migrations. The employee
dialog reads its resource through `state`, so it never suspends the page.

## How it was found

Console output and screens from the pilot, traced through the web call sites,
the gateway maps and the route-all grant policy.

## Prevention

The release guide now names the grant file and tells the operator to check
each upgrade's new tables against it. No automated check exists for missing
table grants yet.

## Prior art

- `postmortems/2025/2025-12-15-pr642-recipient-selector-losing-focus-on-mount.md`:
  reading query data in render triggered Suspense, the same mechanism as the
  dialog.
