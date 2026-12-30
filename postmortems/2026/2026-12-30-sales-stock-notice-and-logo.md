---
pr: 0
title: "fix(sales): report counted stock correctly and show the logo in the app"
date: 2026-12-30
area: "sales"
crates:
  - "web"
  - "workspace-sales"
paths:
  - "apps/web/src/features/workspace-sales/views/stock-products.tsx"
  - "apps/web/src/features/workspace-sales/components/discount-fields.tsx"
  - "apps/web/src/features/workspace-sales/components/fields.tsx"
  - "apps/web/tests/ui/workspace-sales/workspace.browser.e2e.ts"
  - "infra/k8s/self-host/sales/kustomization.yaml"
  - "infra/k8s/self-host/sales/sales-http.conf"
  - "infra/k8s/self-host/sales/sales.conf"
  - "infra/k8s/self-host/sales/test_gateway.py"
severity: user-facing
source: written
---

# fix(sales): report counted stock correctly and show the logo in the app

## Symptom

Correcting a product's stock said it had failed although the new number was
saved. The quote preview and Sales setup showed no logo. Switching a discount
between percent and euros moved the controls beside it.

## Root cause

- Closing the count dialog cleared the signal behind a non-keyed `Show`. The
  dialog's own bindings read the product once more before they were disposed,
  which Solid refuses with "stale value from <Show>". The error surfaced in the
  mutation's `onSuccess`, and TanStack Query then ran `onError`.
- `/sales/logo` used the read verifier, which accepts only
  `Sec-Fetch-Dest: empty`. An `<img>` sends `image`, so it always got 401. The
  gateway test asked for the logo the way `fetch` does.
- The percent and euro inputs had different widths.

## Fix

The dialog's `Show` is keyed. The logo uses the media session check that
channel pictures use. Both discount kinds use the same number field.

## How it was found

User report, then a browser test of the count dialog and the gateway test with
an image's request headers.

## Prevention

A browser test counts a product and expects the success notice. The gateway
test loads the logo as an image from the app and refuses it from other sites.

## Prior art

None found.
