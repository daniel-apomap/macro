# Workspace sales

Quotes, prices, stock, shipping and the forecast of a self-hosted workspace. TypeScript that Node runs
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
- A route says who may call it (`router.ts`). An agent's API token, and a
  person's own API key (`x-macro-user-api-key`, stored as a hash in
  `"UserApiKey"`), reads, calculates and drafts with that person's permissions.
  A key may also keep the stock;
  what others notice or what cannot be undone needs a person in the browser. A
  token with a signed scope only reads, and no agent gets a customer's link.
- What agents may call is described in `openapi.ts`, from which the SDK's
  `macro.sales` is generated. After changing such a route or its answer, run
  `npm run openapi`, then `bun run sync-specs && bun run generate` in
  `packages/sdk`; `test/openapi.test.ts` fails until you do.
- `offer/` answers people without an account. The link is the only credential,
  is not stored, and names one quote. Add nothing there that shows another
  quote, the catalogue or a person's address.
- Everything a quote or order changes elsewhere in Macro is a task
  (`tasks.ts`), retried until it arrives. Keep one effect per task, so a
  retry never repeats another.
- DHL and the payment services sit behind `shipping/` and `billing/provider.ts`.
  Keep their words and fields there. Payment services are only read.
- Text for customers (documents, the offer page, mails) lives in this service
  in both languages; text for the team is the web app's.
- Never log a request, credential, customer link or connection string.

## Checks

Run in this directory with Node 24.22.3 or later, after `npm ci`:

- `npm run check`
- `npm test`, with `TEST_DATABASE_URL` set to a disposable PostgreSQL whose
  user may create databases and roles. Needs `psql`. DSS, the email service,
  DHL and the payment services are stand-ins in `test/workspace.ts`.

## Related

- [Kubernetes component](../../infra/k8s/self-host/sales/README.md): gateway
  routes, login, first permissions and catalogue import.
- [Web feature](../../apps/web/src/features/workspace-sales/)
