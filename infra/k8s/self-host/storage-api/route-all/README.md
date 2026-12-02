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
  snapshots, note copies and media, and native task property values.
  For canonical lowercase folder IDs, metadata (`GET` and `HEAD`) and soft
  trash (`DELETE`) use the shared project router in DSS. Mixed-case IDs keep
  the room service's UUID normalization. Folder `PATCH` remains rename-only,
  and the private restore still requires a live parent. Shared form and
  project surface tokens, `/static-file/` and
  `/sync/document/` keep their own locations.

## Database access

DSS applies upstream entity authorization behind the workspace session check.
Use a dedicated non-owner login with no role memberships. On a new, migrated
MacroDB, use the [one-time compatibility bootstrap](../../upgrade/README.md#public-runtime-grants)
before applying the narrower component grants. It grants the current
application objects, not the SQLx ledger or future tables. Prefer the
[narrow runtime profile](../runtime/grants.sql) if the installation does not
need route-all.

On an existing route-all installation, run [`grants.sql`](grants.sql) before
the next migrations. It removes the former default table and sequence grants
and protects the migration ledger. It leaves other existing object ACLs and
the private-schema grants alone. Reapplying it after migration does not grant
unrelated new tables. Grant newly required objects by name after qualifying
both the old and new images with the actual runtime logins.

Features that need a service the installation lacks now fail with that
service's error instead of `404` (for example email, calendar sync, AI, and
anything that publishes to SQS until the PostgreSQL queue is enabled).

## Tests

Render the installation, write the two gateway ConfigMaps' data to
directories, and run [`test_gateway.py`](test_gateway.py) (see its
docstring). The component suites (`data-workflows`, `connections/browser`,
`browser-graphql`, `sync/browser`) load this component's files too.
For project metadata and soft trash, also check the real DSS image with
non-owner credentials. Verify the folder and children are trashed, filed
forms and databases return to the root, and a member or revoked viewer
cannot trash the folder. An HTTP success alone does not check unfiling.

## Rollback

Remove the component from the overlay and apply it; the gateway returns to
the previous routes. Use a separate narrow runtime login or revoke broad
existing object grants and reapply `../runtime/grants.sql` and the installed
components' grant files. Do not restore automatic default grants.
