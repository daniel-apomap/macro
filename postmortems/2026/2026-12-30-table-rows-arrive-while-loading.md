---
pr: 0
title: "fix(databases): show table rows that arrive while the page is loading"
date: 2026-12-30
area: "databases"
crates:
  - "web"
paths:
  - "apps/web/src/lib/core/util/createConnectedElement.ts"
  - "apps/web/src/components/kanban/kanban-virtualizer.ts"
  - "apps/web/src/features/database/components/database-table.tsx"
  - "apps/web/src/features/database/components/database-table.test.tsx"
severity: user-facing
source: written
---

# fix(databases): show table rows that arrive while the page is loading

## Symptom

A CRM pipeline or database table sometimes showed its header and column lines
but no rows, with no error in the console or network log. Opening the view
again usually fixed it.

## Root cause

`DatabaseTable` gave its virtualizer the scroll container as soon as the
element existed. While a Suspense boundary around the page is still pending,
Solid keeps that element in an inert template document, which has no window.
When rows arrived in that time, TanStack Virtual bound to the element, found no
window to observe it with, and never looks at the same element again. Its
height stayed 0, so no row was ever in view.

## Fix

The board's virtualizer already waited for its element to be attached. That
guard is now `createConnectedElement`, and the table uses it as well.

## How it was found

User report. The screenshot had column lines but neither row lines nor the
empty state, so the table knew its rows and the virtualizer mounted none.

## Prevention

`database-table.test.tsx` lets records arrive while an outer Suspense boundary
is pending. It fails without the guard.

## Prior art

- [#7716](https://github.com/macro-inc/macro/pull/7716): added the same guard to
  the Kanban board only.
- [#7030](https://github.com/macro-inc/macro/pull/7030)
  2026-09-25-pr7030-don-t-grow-the-composer-from-zero-after-an.md: ignore
  measurements of content that Suspense keeps detached.
- [#14497](https://github.com/macro-inc/macro/pull/14497)
  2026-12-07-pr14497-keep-sidebar-row-sizes-measured-during-transitions.md:
  detached rows measured as 0 replaced the attached ones.
