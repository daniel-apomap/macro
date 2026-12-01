# Route all of `/dss` to upstream DSS

This component makes upstream DSS (`workspace-storage`) answer every `/dss`
request that no more specific gateway location claims, the way the hosted app
reaches its storage service. Without it the gateway sends unclaimed `/dss`
requests to `workspace-documents`, and components answer `404` for paths they
don't list. Every new upstream route then needs a hand-written gateway rule
and column grants before it works.

## What the gateway does

- `/dss` requests without a more specific location go to
  `@workspace-dss-read` (GET, HEAD) or `@workspace-dss-write` (other methods).
  Both require the session cookie and check it with `workspace-auth`'s
  verifier: reads accept same-origin Fetch Metadata when the browser omits
  `Origin`; writes need the exact `Origin`. The canonical call recording path
  also accepts same-origin CORS video fetches. A range request still checks
  the current session and goes through the call record's DSS access check.
- DSS receives the checked session as its only credential and an allowlist of
  headers ([`dss-proxy.inc`](dss-proxy.inc)). A `macro-api-token` query
  credential, or any percent-encoded query key other than brackets, is
  refused with `400`.
- DSS's private routes return `404` before any check, including under its
  `/dss/{version}/` alias: `internal`, `sync_service`, `passwords` (deferred),
  Swagger, the calendar webhook, and the call webhook, ring-status and
  transcript routes. Other `/dss/call/` routes go to DSS with the session;
  [`meetings/storage`](../../meetings/README.md) opens only the meeting-link
  guest routes without one.
- CRM merge, email privacy (including `/crm/email-privacy/policy`), company
  email-sync writes, task templates, appearance writes, tag-management POSTs
  and surface tokens cannot use the generic fallback, even through
  `/dss/{version}/`. An enabled component must own the canonical route.
- Components that own a namespace (`data-workflows`, `connections/browser`,
  `browser-graphql`, `sync/browser`, `drive-files/browser`) keep their listed
  method/path pairs and send everything else here instead of answering `404`
  or `405`. They need this component.
- The routes only `workspace-documents` implements stay there
  ([`dss-default.conf`](dss-default.conf)): `/dss/workspace/`, document
  discussions under `/dss/messages/`, editor permission tokens, cached
  snapshots, note copies and media, folder metadata/rename/trash/restore and
  native task property values. Shared form and project surface tokens, `/static-file/` and
  `/sync/document/` keep their own locations.

## Database access

DSS's own authorization becomes the only check inside the app, as on the
hosted service. Apply [`grants.sql`](grants.sql) as the MacroDB owner to give
the DSS login read and write access to the application tables in `public`,
including tables that later migrations create. The private `workspace_auth`
and `workspace_sync` schemas keep their narrow grants; the Better Auth
database stays out of reach.

Features that need a service the installation lacks now fail with that
service's error instead of `404` (for example email, calendar sync, AI, and
anything that publishes to SQS until the PostgreSQL queue is enabled).

## Tests

Render the installation, write the two gateway ConfigMaps' data to
directories, and run [`test_gateway.py`](test_gateway.py) (see its
docstring). The component suites (`data-workflows`, `connections/browser`,
`browser-graphql`, `sync/browser`) load this component's files too.

## Rollback

Remove the component from the overlay and apply it; the gateway returns to
the previous routes. Revoke the table access with the inverse statements
(`REVOKE … FROM <role>` and `ALTER DEFAULT PRIVILEGES … REVOKE …`), then
reapply the narrow grants in `../runtime/grants.sql` and the installed
components' grant files.
