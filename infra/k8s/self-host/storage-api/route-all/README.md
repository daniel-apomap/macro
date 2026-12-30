# Route all of `/dss` to upstream DSS

Upstream DSS (`workspace-storage`) answers every `/dss` request that no more
specific gateway location claims, the way the hosted app reaches its storage
service. This component replaces the base `dss-default.inc`, which answers
`404`, so it is required for any `/dss` route. Requires `browser-graphql`
for the session verifiers.

## What the gateway does

- Unclaimed requests go to `@workspace-dss-read` (`GET`, `HEAD`) or
  `@workspace-dss-write`. Both require the session cookie and check it with
  `workspace-auth`: reads accept same-origin Fetch Metadata when the browser
  omits `Origin`, writes need the exact `Origin`. The canonical call
  recording path also accepts same-origin video fetches.
- DSS receives the checked session as its only credential plus an allowlist
  of headers ([`dss-proxy.inc`](dss-proxy.inc)). A `macro-api-token` query
  credential or a percent-encoded query key (other than brackets) gets `400`.
- A request with a well-formed user API key (`x-macro-user-api-key: mak_` and
  64 hex digits) skips the session check in the DSS verifiers
  (`/_workspace/authorize-dss*`) and reaches DSS with the key instead of the
  cookie, never both; DSS authenticates the key. This covers every route that
  falls back to DSS, including component namespaces and the pairs that
  `data-workflows` otherwise checks with the session (databases, forms, CRM). A browser cannot send
  this header cross-site without a CORS preflight, which the gateway never
  answers. Private routes, component-owned routes, programs and the query
  rules still apply; room-service routes take sessions only.
- DSS's private routes answer `404`, also under `/dss/{version}/`:
  `internal`, `sync_service`, `passwords`, Swagger, the calendar webhook and
  the call webhook, ring-status and transcript routes.
- CRM merge, email privacy, company email-sync writes, task templates,
  appearance writes, tag-management `POST`s and surface tokens never use the
  fallback; an installed component must own the canonical route.
- Components that own a namespace (`data-workflows`, `connections/browser`)
  keep their listed pairs and send everything else here.
- Only these stay on `workspace-documents` ([`dss-default.conf`](dss-default.conf)):
  `/dss/workspace/`, document messages (and channel messages without
  `connections/browser`), `permissions_token`,
  `cached_snapshot_url`, document `media/`, folder rename (`PATCH
  /dss/projects/{id}`) and `revert_delete`. `drive-files` keeps document
  filing (`PATCH /dss/documents/{id}`) and `sync` the surface tokens there.

## Database access

DSS uses one broad login, as upstream services do. Use a dedicated non-owner
login with no role memberships. On a migrated MacroDB, run the
[one-time bootstrap](../../upgrade/README.md#public-runtime-grants): it
grants the current `public` tables and sequences, not the SQLx ledger. Then
run [`grants.sql`](grants.sql), which removes default grants on future
tables, protects the ledger and grants `CONNECT`, `TEMPORARY` and schema
usage. Grant tables added by later migrations by name in
[`release-grants.sql`](release-grants.sql) and apply it after every upgrade's
migrations; a missing grant fails only the requests that touch that table
(for example `user.emailLinks`, which every Soup query selects). The installed
components' grant files cover only private schemas, functions and the room
service login.

Features whose backing service is missing fail with that service's error
(for example email, calendar sync and SQS-backed work without `queue`).

## Tests

Render the installation, write the two gateway ConfigMaps' data to two
directories and run [`test_gateway.py`](test_gateway.py) (see its docstring)
with Nginx.

## Rollback

Removing the component makes every unclaimed `/dss` request answer `404`.
Do not restore automatic default grants.
