# Workspace sales

Quotes, stock and prices of a self-hosted workspace. TypeScript that Node runs
directly: erasable syntax only, `.ts` in import paths, no build step.

- `shared/` is imported by the web app too, so a total on screen and the one
  stored here come from the same code. Keep it free of Node and browser APIs.
  Return structured lines, never text for people: the web app translates.
- `catalog.ts` is the one definition of the catalogue. It is data, not code:
  add a price, plan or promotion in the app. Never put a company's catalogue,
  names or prices in this repository; tests use invented ones.
- `access.ts` decides who may do what from the live membership and
  `workspace_sales.access`. Team admins get nothing by role. Check permissions
  here for every route; hiding a page in the web app protects nothing.
- Catalogue revisions and the access log are only added to; `grants.sql`
  enforces it. A quote names its revision, which is how it keeps its prices.
- Changes need a browser session. An API token, such as an agent's, may only
  read and calculate, with the permissions of the person it acts for.
- Never log a request, credential or connection string.

## Checks

Run in this directory with Node 24.22.3 or later, after `npm ci`:

- `npm run check`
- `npm test`, with `TEST_DATABASE_URL` set to a disposable PostgreSQL whose
  user may create databases and roles. Needs `psql`.

## Related

- [Kubernetes component](../../infra/k8s/self-host/sales/README.md): gateway
  routes, login, first permissions and catalogue import.
- [Web feature](../../apps/web/src/features/workspace-sales/)
