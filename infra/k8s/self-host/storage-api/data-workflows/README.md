# Private Databases, Forms and CRM

This opt-in connects selected browser requests to the existing DSS routers.
It doesn't change the web app, models or authorization rules. The gateway
checks the live Better Auth session and forwards the same `macro-access-token`.
DSS still checks database grants, form access and CRM team eligibility.

## What the component owns

All paths below start with `/dss` and require an employee session unless
the public form component applies. The router matches the original method
and URI. Unlisted pairs are subject to the checked `route-all` fallback,
not the component's allowlist. CRM merge and email-privacy paths, including
versioned aliases, are explicitly blocked from fallback.

| Workflow | Requests sent to `workspace-storage` |
| --- | --- |
| Databases | `GET`, `POST /databases`; `GET /databases/{id}`; `POST /databases/{id}/ops`; `GET /databases/{id}/tables/{table}/changes?since={version}`. Row reads use `databaseViewRows` on the existing `browser-graphql` POST, not a new SQL or GraphQL proxy. |
| Forms | `POST /forms`; `GET /forms?databaseId={id}` and `/forms/accessible`; `GET`, `PATCH /forms/{id}`; `POST /forms/{id}/responses`; `GET`, `PUT /forms/{id}/responses/mine`; `GET /forms/{id}/responses/summary`. |
| CRM pipelines | `GET /crm/member-access`; `GET`, `POST /crm/pipelines`; `GET /crm/pipelines/{id}`, `/{id}/table` and `/{id}/stage-requirements` under the same prefix; `POST /crm/pipelines/{id}/rows` and `/{id}/ops`; `PUT /crm/pipelines/{id}/name`, `/{id}/sharing` and `/{id}/trash`. |

Without the optional [`public-forms`](public-forms/README.md) component, the
form routes always require a live employee session, even when an owner sets
the audience to `public`. With it, a signed-out visitor can read and answer a
public form through exactly `GET /forms/{id}` and `POST /forms/{id}/responses`,
rate-limited at the gateway. The form's **Anonymous responses** setting hides
respondent identity from the answer row and response ledger. It keeps a separate
participation receipt to prevent duplicate submissions; it does not allow
signed-out access.

Keep database webhooks, database SQL, form collaboration, mail contribution,
provider callbacks and DSS internal routes off these components. The base
fixture seeds Database View access in MacroDB and uses a form's table-generated
questions, not the collaborative editor. Database sharing requires the
optional component below.

### Optional workflow extensions

Add any of these after `self-host/storage-api/data-workflows`. They extend the
same method/path allowlist and use the same session gate and DSS login. Apply
their additional grants, if required, before adding their routes.

| Component suffix | Added requests | Extra grants |
| --- | --- | --- |
| `database-sharing` | `GET` and `PATCH /databases/{id}/permissions`; `GET /entities/database/{id}/access-requests?offset={offset}` and `GET /entities/database/{id}/direct-access`. | [Database sharing grants](database-sharing/grants.sql) for team-share state and read-only request metadata. |
| `access-requests` | Database request submission, cancellation and review; setting and removing a direct grant. Requires `database-sharing`, private in-app notifications and the connection gateway. | [Request and dispatcher grants](access-requests/grants.sql). |
| `crm-pipelines` | `GET /crm/pipelines/{id}/rows` with optional `after`, `/{id}/views/{view}/positions`, and `/{id}/permissions`; `PUT /crm/pipelines/{id}/stage-requirements`; `PATCH /crm/pipelines/{id}/permissions`. | [Pipeline grants](crm-pipelines/grants.sql) for replacing stage rules. |
| `crm-records` | `POST /crm/companies`, `/crm/contacts`, and `/crm/previews`; `GET /crm/companies/{id}`, `/crm/contacts/{id}`, `/crm/companies/by-domain`, `/crm/contacts/by-email`, `/crm/contacts` (search), and `/crm/companies/{id}/contacts` or `/contacts/page`; `POST /crm/companies/{id}/contacts`; `PUT /crm/companies/{id}/name` and `/crm/contacts/{id}/name`. | [Manual records grants](crm-records/grants.sql). PostgreSQL needs column-level `UPDATE` on `team.language` even though this workflow only locks the team row. No route edits team settings, company sync or mailbox consent. |
| `crm-archive` | `PUT /crm/companies/{id}/hidden` for company Archive and Restore. Requires `crm-records`. | [Company archive grants](crm-archive/grants.sql) for the existing visibility transaction. |
| `crm-merge` | Exact POST review and commit for [company merge](crm-merge/README.md). | The separate gate and transaction grants. |
| `crm-email-policy` | Inspect and withdraw one's own [initialized email policy](crm-email-policy/README.md), no activation or ingestion. | The separate read and withdrawal grants. |
| `form-sharing` | `GET` and `PATCH /forms/{id}/permissions` for an owner's channel grants. | None. |
| `public-forms` | Signed-out `GET /forms/{id}` and `POST /forms/{id}/responses`, for public forms only, with no cookie forwarded and a gateway rate limit. | None. |

Database **Share** uses the upstream owner-only permissions handlers. Channel
and team grants control Database detail, listing and row reads. A copied URL
does not grant access. People selected in the share composer are reached
through Chat, not through a new direct-user grant. The picker, recipient names
and message delivery use the existing [Chat routes](../../connections/README.md).
The team control needs the signed-in `/auth/team` read.

The two roster reads use existing DSS authorization. The owner can read the
request and direct-grant lists. Other eligible viewers can read only their own
request state or grant. `database-sharing` alone leaves request writes and
direct-grant changes closed. Channel and team grant changes still use
`/databases/{id}/permissions`.

Before adding `access-requests`, install a DSS image that supports
`DSS_IN_APP_ACCESS_REQUEST_DELIVERY` and both the [private notification
grants](../../notifications/storage-grants.sql) and the request grants above.
The worker consumes the existing PostgreSQL outbox for **all entity types**,
not just the Database routes in this component. As the database operator,
check for `delivered_at IS NULL` in `entity_access_request_event` before the
first rollout. Review the backlog with the installation owner if it is nonempty.
Do not clear or mark old events delivered as part of installation.

The component selects private delivery explicitly. The worker persists
notifications and sends realtime changes through the private connection gateway
without enabling SQS, email, or mobile push. Keep the existing session checks
and shared request-path guard. Only the grant recipient segment can carry the
URL escapes from the upstream client. Remove the component to stop new
requests and stop its private dispatcher. This retains saved grants and
pending events; do not roll back by deleting either table.

Apply or reapply the Database sharing grants to the dedicated DSS login after
the base grants and before routing. The team writer can update only the
permission pointer and canonical team-share columns, not link settings.
The roster grants do not allow request or outbox writes. No new migration is
needed. Removing the component closes the routes but does not revoke shares
already saved. If rolling back access as well as routing, clear the channel and
team shares through the upstream dialog first. Retire the additional ACLs
separately and preserve any that other enabled profiles still need.

The CRM extensions do not open individual contact archive, contact merge,
email contribution, provider import, or company metadata enrichment.
The company merge and policy profiles require the matched image and their
own grants. Neither makes a mailbox send, fetch or share mail.
DSS uses its existing no-op metadata resolver. A company may have a pending
directory entry and a manually supplied name without contacting an outside
provider. The browser's full Sales workspace also depends on shared Soup,
settings and realtime paths not qualified here. The pipeline fixture verifies
the upstream 500-row response page; the existing handler scans the pipeline to
sort and filter before paging. It is not a large-pipeline performance test.

### Company archive and restore

Apply the company archive grants after `crm-records/grants.sql` on the same
dedicated DSS login, then add the `crm-archive` component. The gateway requires
the exact-origin write verifier. DSS requires current CRM access and a team
admin or owner role for the target company.

`{"hidden": true}` archives the company and all its contacts and turns company
email sync off. A connected primary mailbox on a matching domain blocks the
change. `{"hidden": false}` restores all the contacts, including contacts that
were individually archived before the company. It does not restart email sync.
Neither action deletes records. These requests set the desired visibility;
they do not carry a revision.

The database role can lock membership and mailbox metadata but does not need
mail content or consent access. The archive transaction can invalidate count
previews and enqueue matching-source events for existing rules. It cannot edit
rules or claim the events. The component does not enable a mail worker.
Removing it closes the route without changing saved visibility. Retire its
grants separately and keep any that other enabled profiles still need.

### Collaborative form authoring

The base opt-in does not open the authoring routes. The separate
[`form-layout` component](form-layout/README.md) persists the draft under its
real surface ID, supports revisioned updates and uses a form-scoped grant on
the direct browser socket. It does not substitute a document row or require
the public multiplex socket. Apply its migration and both roles' grants, then
upgrade all room replicas before routing `POST /forms/{id}/collaboration` and
`PUT /forms/{id}/layout`. Qualify two editors and a view-only respondent:
draft edits must converge, the published layout must reload, and a revoked
editor must lose access to the draft.

## Installation prerequisites

Use an installation overlay that already includes `self-host/meetings` as a
resource and `self-host/storage-api`, `self-host/storage-api/runtime`, and
`self-host/storage-api/browser-graphql` as components. Qualify them first. In
particular, use the version of `browser-graphql` with both
`/_workspace/authorize-storage` and `/_workspace/authorize-storage-read`, backed
by the live workspace-auth verifiers. A browser `GET` can omit `Origin`; POST
row queries and writes still take the exact-origin verifier. Auth failures
don't fall back. The gateway forwards the checked cookie, content type,
traceparent and CRM access signal. It drops caller-supplied Authorization,
internal service and acting-user headers.

Apply [the shared runtime grants](../runtime/grants.sql), then
[`grants.sql`](grants.sql) with `psql -X -v storage_role=<login>` as the
migration owner. Use the same dedicated non-owner login on both DSS pools.
Do not let it connect to Better Auth or grant it mailbox data, schema creation,
or unqualified background-worker privileges. Shared property and access tables
are not row-scoped by these grants. The upstream DSS authorization and the
private service boundary are both required.

Add `self-host/storage-api/data-workflows` after `browser-graphql`.
Render with `kubectl kustomize` and check the two gateway ConfigMaps, the shared
gateway/storage policies, and the unchanged private storage Service and replica
settings. This component doesn't add network egress or switch any other
paths. Remove it to restore the previous gateway routing. Retire its ACLs
separately, without revoking grants needed by other enabled components.

## Disposable checks

1. Migrate an empty local `feature_macro` database. Apply the two grant files
   to an otherwise unprivileged login and apply
   [`fixture-users.sql`](fixture-users.sql) as the migration owner. The owner
   and member fixtures share a team; the outsider owns a different team.
   Start DSS with both pools using the non-owner login and no provider
   egress. Keep the separate auth fixture database inaccessible to DSS.
2. Start the composed gateway on loopback and configure the fixture's
   workspace-auth origin to `https://workspace.example.test`. Use live
   sessions for the three synthetic accounts. Provide a private temporary
   JSON file with keys `owner`, `member`, and `outsider`. Each value is that
   account's `macro-access-token=<JWT>` cookie only. Never write real cookies
   or signing keys into the checkout. Use fresh sessions; the fixture uses
   the same cookie after changing entity and team grants.
3. Run these checks from the repository root:

   ```sh
   component=infra/k8s/self-host/storage-api/data-workflows
   python3 "$component/test_proxy.py"
   psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -U "$DSS_ROLE" \
     -v auth_database="$AUTH_DB_NAME" -f "$component/check_grants.sql"
   python3 "$component/check_workflows.py" "$GATEWAY_PORT" "$PGSOCKET" "$PGPORT" \
     < "$FIXTURE_COOKIE_FILE"
   python3 "$component/check_favorites.py" "$GATEWAY_PORT" "$PGSOCKET" "$PGPORT" \
     < "$FIXTURE_COOKIE_FILE"
   ```

   The Favorites check runs the web client's GraphQL operations. It creates a
   folder and a private database, then checks ordering, removal, isolation
   between users, and denial when favoriting a database without access.

   For the optional routes, apply [`fixture-channel.sql`](fixture-channel.sql)
   after the user seed if checking Database, pipeline or form sharing. Run
   `check_database_sharing.py`, `check_crm_pipelines.py`, `check_crm_records.py`,
   `check_crm_archive.py`, or `check_form_sharing.py` with the same arguments
   and cookie input as `check_workflows.py`. Install only the extensions whose
   fixtures you want to run. The Database sharing check writes and clears
   channel and team grants through the HTTP handlers. It checks the same
   signed-in accounts before and after each share, including the recipient's
   GraphQL row data, denial after revocation and the outsider's denial. It also
   seeds a pending request and a direct grant in the disposable database to
   check real roster reads and confirm that browser request writes stay closed.

   The company archive fixture reuses the same sessions across a role change
   and CRM access revocation. It checks that a mailbox conflict leaves the
   records unchanged, another team's records stay private, and restore leaves
   email sync off. The form sharing fixture checks signed-in anonymous
   responses, channel grant revocation and signed-out denial even when the
   form's audience is `public`; run it without `public-forms`. With
   `public-forms`, run [`check_public_forms.py`](check_public_forms.py) instead
   to check the real answer row and members-only denial.

   `test_proxy.py` uses Nginx with observable fixture upstreams.
   `check_grants.sql` checks the effective PostgreSQL ACLs as the login.
   Pass `-v with_sync=true`, `-v with_passwords=true`, `-v with_crm_records=true`,
   `-v with_crm_archive=true`, `-v with_database_sharing=true`,
   `-v with_access_requests=true` or `-v with_drive_files=true` only when the
   corresponding grants have been applied. For company archive, pass both
   `with_crm_records` and `with_crm_archive`. For Drive files with native editors,
   pass both `with_drive_files` and `with_sync`. Drive file sharing and Database
   sharing use the same request reads. Drive can insert direct-share events
   without claiming or delivering them. Only the request dispatcher gets
   permission to lease and acknowledge events. Check both DSS logins if
   reads and writes use different roles. Run `check_access_requests.py`
   with the same three synthetic logins on the disposable stack with
   notifications, gateway and `access-requests` installed. It checks that
   the reviewer sees the request, the requester sees the grant, and an
   outsider cannot read either notification.
   `check_workflows.py` uses the real gateway and DSS; it needs local
   migration-owner socket access only for fixture grants and revocation. It
   leaves fixture rows behind. A denied write must leave the journal or
   response count unchanged. A GraphQL HTTP 200 only counts if its row data
   or denial is correct.

4. With the optional company merge, CRM email policy and Tasks Features
   profiles together, run the preflight against the actual non-owner DSS
   login and each fixture with synthetic sessions. Use a fresh database for
   these runs; the CRM checks may reset fixture state.

   ```sh
   component=infra/k8s/self-host/storage-api/data-workflows
   psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -U "$DSS_ROLE" \
     -f "$component/check_pilot_feature_grants.sql"
   for test in check_crm_merge.py check_crm_email_policy.py check_task_features.py; do
     python3 "$component/$test" "$GATEWAY_PORT" "$PGSOCKET" "$PGPORT" \
       < "$FIXTURE_COOKIE_FILE"
   done
   ```

Database sharing passed on the `54588e3` DSS image with 937 migrations and a
dedicated non-owner login. Nginx and the live session verifiers admitted the
owner's changes. The recipient could read the row after each share and lost
access on the first fresh read after each revoke. The nonmember never received
the database or its rows. Owner and self-only roster reads passed against
existing fixture data without runtime access to the request outbox.

The loopback fixture passed on PostgreSQL 18 after all 936 MacroDB migrations.
It used the cached DSS image built at `4ccb45a`, before the unrelated private
PDF wiring, with local Kafka, Redis and live workspace-auth session checks.
The extensions passed with a fresh, non-owner login using the checked-in
grants. The checks didn't rebuild DSS, exercise OTP sign-in or run the
shared web UI.

## Export

The upstream Database export writes a CSV of the table's cell values.
