# Employee Calendar (CalDAV)

This optional component runs upstream `calendar_service` as
`workspace-calendar` with only the CalDAV provider, and routes the app's
`/calendar` prefix to it. Each employee sees the calendars of the company
mailbox an owner or admin saved for them, two-way: events, invitations,
booking pages and team availability. The design is in
[`docs/design/selfhost-caldav-calendar.md`](../../../../docs/design/selfhost-caldav-calendar.md).

One pod runs the user API, the CalDAV sync loops (`CALDAV_SYNC_LOOPS`, work
leased in Postgres), the projection relay to Kafka and the invitation
outbox. Owners and admins save the calendar in **Employees**; after
**Verify and save**, `workspace-auth` calls `PUT /internal/caldav/accounts/{linkId}`
here, and `GET`/`DELETE` on the same route to show or remove it. Those
internal routes are reached on the Service, never through the gateway.
Employees cannot connect calendars themselves; Google and Outlook stay off.

What replaces the hosted dependencies (`services/calendar_service/src/selfhost.rs`):

| Hosted | Here |
| --- | --- |
| Google and Outlook sync, SQS backfill | `CALENDAR_PROVIDERS=caldav`: CalDAV polling every `CALDAV_POLL_INTERVAL_SECS` |
| SQS queues | `CALENDAR_QUEUE_BACKEND=postgres`: `workspace_queue` (queue `calendar_caldav_itip`) |
| OAuth tokens from the authentication service | App passwords sealed with the key file `CALDAV_CREDENTIAL_KEYS` |
| Provider invitations | Per provider (`CALDAV_SCHEDULING_MODES`): the provider sends (`server`), or Macro sends over the employee's SMTP through the mail service (`client`) |

## Enable

The [mail component](../mail/README.md) must be installed first: calendar
accounts belong to employees' IMAP links, and client-mode invitations are
sent through the mail service.

1. **Migrations:** `create_workspace_queue`, `workspace_managed_employees`,
   the mail migrations, and every `*caldav*` migration in
   `crates/macro_db/macro_db_client/migrations` (`caldav_calendar_provider`,
   `validate_caldav_calendar_provider`, `caldav_calendar_sync`,
   `caldav_projection_relay`).
2. **Login and grants:** a dedicated non-owner login (for example
   `pilot_calendar`) with `NOINHERIT` and no role memberships. Then, as the
   migration owner:

   ```sh
   psql -X "$OWNER_URL" -v calendar_role=pilot_calendar \
     -f infra/k8s/self-host/calendar/grants.sql
   ```

   It grants the calendar and scheduling tables, read and lock access to
   `email_links` (no insert or delete), the team and user reads, and the
   `workspace_queue` grants. Do not run the public compatibility bootstrap
   for this login. Deleting an event shared into a channel deletes its
   `entity_access` rows; if the Soup `source_items` triggers are installed,
   that also needs their grants, so
   [disable them](../upgrade/README.md#optional-soup-listing-projection)
   unless DSS uses `source_items`. DSS reads the CalDAV tables for calendar
   occurrences: after the `*caldav*` migrations, apply
   [`release-grants.sql`](../storage-api/route-all/release-grants.sql) for
   the DSS login too (read only; never the CalDAV password columns).
3. **Connection budget:** the service holds up to 8 connections (4 for the
   API pool `CALENDAR_DB_MAX_CONNECTIONS`, 4 for the CalDAV workers
   `CALENDAR_WORKER_DB_MAX_CONNECTIONS`), 16 while a rollout overlaps two
   pods. The pilot's PostgreSQL has 97 connections shared by every service;
   [add up the pools](../../upcloud-workspace/pilot/README.md#postgresql-connection-budget)
   before installing.
4. **Secrets** (create with the installation's secret manager):

   | Secret | Key | Value |
   | --- | --- | --- |
   | `workspace-calendar-config` | `DATABASE_URL` | MacroDB as the login above, `sslmode=verify-full&sslrootcert=/trust/ca.crt` |
   | | `CALDAV_UID_DOMAIN` | The installation's public host name (not secret), the domain of event UIDs Macro mints. Never change it afterwards. |
   | `workspace-calendar-secrets` | `CALDAV_CREDENTIAL_KEYS` | `{"current":1,"keys":{"1":"<32 random bytes, standard base64>"}}`, a new key, never the mail key |

   Generate the key file without printing it:

   ```sh
   umask 077
   python3 -c 'import base64, json, os; print(json.dumps({"current": 1, "keys": {"1": base64.b64encode(os.urandom(32)).decode()}}))' > caldav-credential-keys.json
   kubectl -n <namespace> create secret generic workspace-calendar-secrets \
     --from-file=CALDAV_CREDENTIAL_KEYS=caldav-credential-keys.json
   ```

   Keep it with the database recovery material and delete the local copy:
   without it saved calendar passwords cannot be read and every employee's
   calendar must be saved again. To rotate, add a key, set `current` to it,
   restart, and re-seal (see the design's cipher section).

   The pod also reads `workspace-auth-config` (JWT secret, issuer,
   audience), `workspace-storage-config` (`INTERNAL_API_KEY`, shared with
   DSS, the connection gateway, mail and auth; `MACRO_API_TOKEN_ISSUER`) and
   `workspace-storage-secrets` (token public key and the unused
   `AUTHENTICATION_SERVICE_SECRET_KEY` placeholder), and its certificate for
   [internal gRPC](../internal-rpc/README.md) from
   `workspace-internal-rpc-calendar`.
5. **Image:** `git -c core.autocrlf=false archive HEAD | docker build -f
   infra/k8s/self-host/web/service.Dockerfile --build-arg SERVICE=calendar_service
   -t workspace-calendar:<sha> -`. Pin its digest for
   `registry.invalid/workspace-calendar` and set `replicas: 1` for
   `workspace-calendar` in the overlay.
6. **Overlay:** add `self-host/calendar` under `components:` after
   `storage-api`, `storage-api/browser-graphql`, `connections` and `mail`
   (its patches edit `workspace-auth` and `workspace-storage`). Add the pod
   (`app: workspace-calendar`) to the installation's database egress policy.
   The component adds the Dragonfly, Kafka, DSS, connection-gateway and
   email peers, the gateway, DSS and auth callers, and
   [provider egress](provider-egress.yaml) to the Zoho EU CalDAV host. It sets
   on workspace-auth `CALENDAR_SERVICE_INTERNAL_URL` and
   `WORKSPACE_CALENDAR_INTERNAL_API_KEY`, and on DSS
   `OVERRIDE_CALENDAR_SERVICE_URL` and `CALENDAR_TEAM_SHARING_ENABLED=true`.
   With the [agents](../agents/README.md#mail-and-calendar) component, add
   `self-host/agents/calendar` so agents can use calendars and booking pages.
7. **Web:** build the self-hosted bundle with
   `VITE_ENABLE_SELFHOST_CALENDAR=true` (and `VITE_ENABLE_SELF_HOST_MAIL=true`)
   set at build time; `.env.selfhost` keeps them off for installations without
   these components. Team sharing in the web needs
   `VITE_ENABLE_CALENDAR_TEAM_SHARING=true` at build time too.
8. **Existing saved connections:** open each employee's **Mail and
   calendar** and save again.

Settings in [`calendar.yaml`](calendar.yaml): `CALDAV_ALLOWED_ORIGINS` must
list exactly the hosts in `provider-egress.yaml`. `CALDAV_SCHEDULING_MODES`
is `https://calendar.zoho.eu=server`. Zoho delivers invitations. Confirm
with release check 4 in the [pilot checklist](../../upcloud-workspace/pilot/TODO.md).
`SCHEDULING_PUBLIC_ORIGIN` is the installation origin (`BETTER_AUTH_URL`).

## What the gateway does

- `/calendar/…` signed-in routes are exact path and method pairs from the
  calendar routers (`calendar-http.conf`). Reads (`GET`) use the read
  verifier, everything else the strict verifier's exact `Origin`. Only the
  checked cookie and an allowlist of headers reach the service; query
  credentials, encoded paths and odd query keys answer 400.
- Unlisted pairs answer 404 or 405 before any check, including
  `/calendar/internal`, Swagger (`/calendar/docs`, `/calendar/api-doc`),
  health and the Google webhook (`/calendar/notifications`). Event lists
  (`/dss/calendar-events…`) are DSS routes.
- `/calendar/scheduling/public/…` is the public booking API (below).

## Booking pages

Decision 4 of the design puts public booking pages in scope. Security review
of what the gateway exposes without a session:

| Route | What it reveals or does |
| --- | --- |
| `GET /public/{profile}` | The published profile: host name and event types |
| `GET /public/{profile}/{event}/slots` | Free start times of one event type for one date (no event details) |
| `POST /public/{profile}/{event}/book` | Creates an event at the host's provider and sends the invitation |
| `GET /public/bookings/{id}` | The booker's receipt, only with the booking token as `Authorization: Bearer <uuid>` |
| `GET /public/bookings/{id}/slots` | Replacement times for a booking |
| `POST /public/bookings/{id}/cancel`, `…/reschedule` | Change a booking, only with its token in the body |

(All under `/calendar/scheduling`.)

- **No ambient authority.** The gateway forwards no cookie, `Origin` or
  caller header, so a signed-in employee's session can never act on these
  routes (no cross-site request risk), and the service answers them as
  anonymous. Only the receipt read receives an `Authorization` header, and
  only one shaped `Bearer <uuid>`.
- **Shape.** Seven exact path/method pairs with UUID segments; anything
  else under the prefix answers 404. Bodies are capped at 128 KiB (the
  service's own limit). Responses are `private, no-store`; no access or
  error logs, because booker addresses travel in bodies and paths name
  bookings.
- **Rates** (429 when refused). Reads: 60/min per client address (burst 20)
  and 600/min for the whole gateway (burst 100). Writes, which create
  provider events and send mail: 6/min per client (burst 5) and 60/min for
  the gateway (burst 20). The service adds a per-profile budget
  (`scheduling_public_budget`). Per-client limits depend on Nginx seeing the
  real client address (`set_real_ip_from` for the load balancer only).
- **Guessing.** Profile, event and booking ids are UUIDs and booking tokens
  are separate UUIDs; the limits above bound guessing.
- **Not covered:** CAPTCHA, booker address verification, or blocking a
  sender. An abused profile is unpublished by its owner; to close every
  booking page at once, remove this component's public location (or return
  404 from it) and roll the gateway.

## Check

Render an overlay with this component, mail, route-all and
browser-graphql; extract the `workspace-gateway-nginx` and
`workspace-meeting-routes` ConfigMaps and run
[`test_gateway.py`](test_gateway.py) in a Linux container with Nginx (see
its docstring). On a disposable migrated database run
[`test_grants.py`](test_grants.py): it EXPLAINs every cached calendar query
as a login holding only `grants.sql` and fails on a new `calendar_*` or
`scheduling_*` table the file does not list. The release checks are in the
[pilot gap list](../../upcloud-workspace/pilot/TODO.md).

## Operate

Invitation outbox and inbound iTIP backlog, as the MacroDB owner:

```sql
SELECT count(*) FILTER (WHERE sent_at IS NULL AND failed_at IS NULL) AS pending,
       count(*) FILTER (WHERE failed_at IS NOT NULL) AS failed
FROM calendar_caldav_itip_outbox;
SELECT count(*), min(enqueued_at) FROM workspace_queue.messages
WHERE queue = 'calendar_caldav_itip';
```

## Rollback

Remove the component and roll the gateway, auth and DSS. Scale
`workspace-calendar` to zero; accounts, events and credentials stay in
MacroDB, and the providers keep every event. Revoke the login's grants
before dropping it. Never revert the migrations as a rollback.
