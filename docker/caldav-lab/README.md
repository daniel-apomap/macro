# CalDAV lab

Local CalDAV servers for the `calendar_events` CalDAV client's integration
tests (plan: [§15.6](../../docs/design/selfhost-caldav-calendar.md)). It never
talks to a real calendar or mail provider.

| Service | Role | Host origin | In `caldav-net` |
| --- | --- | --- | --- |
| Radicale 3.9.3 | client-mode server: sync-collection and getctag, no RFC 6638 | `http://127.0.0.1:5232` | `http://radicale:5232` |
| Baïkal 0.10.1 (sabre/dav) | server mode: RFC 6638 scheduling between local principals | `http://127.0.0.1:8081` | `http://baikal` (port 80) |
| Mailpit | SMTP capture for iMIP (Baïkal invites to non-local attendees, Macro client mode) | SMTP `127.0.0.1:31025`, UI/API `http://127.0.0.1:38025` | SMTP `mailpit:1025`, API `http://mailpit:8025` |

Images are pinned by digest in `compose.yaml`. Host ports bind loopback only;
override them with `CALDAV_LAB_RADICALE_PORT`, `CALDAV_LAB_BAIKAL_PORT`,
`CALDAV_LAB_MAILPIT_HTTP_PORT` and `CALDAV_LAB_MAILPIT_SMTP_PORT` (pass the
same variables to `prepare.sh` and `smoke.sh`). Mailpit avoids 8025/1025 so it
does not collide with the app stack's Mailpit; it accepts any SMTP login.

## Start, seed, check, stop

From the repository root (Git Bash works on Windows):

```sh
docker network create caldav-net   # once; shared with the test container
docker compose -p caldav-lab -f docker/caldav-lab/compose.yaml up -d
sh docker/caldav-lab/prepare.sh    # idempotent; prints the test env
sh docker/caldav-lab/smoke.sh      # curl checks, prints observed facts
docker compose -p caldav-lab -f docker/caldav-lab/compose.yaml down -v
```

`down -v` deletes all lab data; the next `prepare.sh` reseeds from scratch.

`prepare.sh`:

- Radicale: users come from `radicale/users` (plain htpasswd) and rights from
  `radicale/rights`. Each user's first request creates the principal; the
  script then creates the collections with `MKCALENDAR`. `labadmin` creates
  `/alice/readonly/` and seeds one event there; alice may only read it.
- Baïkal: pipes `baikal/seed.sh` into the container. It replaces the install
  wizard by writing `config/baikal.yaml` (Basic auth, CardDAV off, iMIP sender
  `baikal@caldav-lab.test` through msmtp to Mailpit), loading Baïkal's own
  SQLite schema and inserting users, principals (with email addresses, which
  sabre/dav uses to resolve attendees) and calendars. The Baïkal admin UI is
  at `/admin/` with `CALDAV_LAB_BAIKAL_ADMIN_PASSWORD`.

## Accounts and collections

Throwaway lab constants (`lab-vars.sh`; `radicale/users` repeats the Radicale
passwords). Never reuse them.

| User | Password | Email (Baïkal principal) |
| --- | --- | --- |
| `alice` | `alice-lab-pass` | `alice@caldav-lab.test` |
| `bob` | `bob-lab-pass` | `bob@caldav-lab.test` |
| `labadmin` (Radicale only, seeding) | `labadmin-lab-pass` | |

| Server | Principal | Calendar home | Collections |
| --- | --- | --- | --- |
| Radicale | `/alice/` | `/alice/` | `/alice/personal/` (VEVENT), `/alice/tasks/` (VTODO only), `/alice/readonly/` (VEVENT, read-only for alice, one event) |
| Radicale | `/bob/` | `/bob/` | `/bob/personal/` (VEVENT) |
| Baïkal | `/dav.php/principals/alice/` | `/dav.php/calendars/alice/` | `/dav.php/calendars/alice/personal/` (VEVENT), `/dav.php/calendars/alice/tasks/` (VTODO only) |
| Baïkal | `/dav.php/principals/bob/` | `/dav.php/calendars/bob/` | `/dav.php/calendars/bob/personal/` (VEVENT) |

## Rust integration tests

The tests are `#[ignore]`d, gated by `CALDAV_LAB=1`, and are **not** part of
PR CI. `ENVIRONMENT=local` is required because the client only accepts `http`
origins in local environments; `CALDAV_TEST_ORIGINS` allowlists the lab.

On the host:

```sh
CALDAV_LAB=1 ENVIRONMENT=local \
CALDAV_TEST_ORIGINS=http://127.0.0.1:5232,http://127.0.0.1:8081 \
cargo test -p calendar_events --features caldav,postgres caldav_lab -- --ignored
```

In a container on `caldav-net` (the compose services join it with the aliases
`radicale`, `baikal` and `mailpit`):

```sh
CALDAV_LAB=1 ENVIRONMENT=local \
CALDAV_TEST_ORIGINS=http://radicale:5232,http://baikal \
cargo test -p calendar_events --features caldav,postgres caldav_lab -- --ignored
```

`prepare.sh` prints the full set, including `CALDAV_LAB_RADICALE_ORIGIN`,
`CALDAV_LAB_BAIKAL_ORIGIN` and the `CALDAV_LAB_{ALICE,BOB}_{USER,PASSWORD,EMAIL}`
values.

## Observed server facts

`smoke.sh` prints these per server. The "expected" values come from reading
the pinned images' code and config; replace "not yet observed" with the
smoke output after a run.

| Fact | Radicale observed | Radicale expected | Baïkal observed | Baïkal expected |
| --- | --- | --- | --- | --- |
| `/.well-known/caldav` | not yet observed | 301 → `/` (before auth) | not yet observed | 302 → `/dav.php` (nginx rewrite) |
| well-known Location keeps the published port | not yet observed | yes (relative `/`) | not yet observed | maybe not: nginx builds an absolute URL from the container port; follow only its path |
| current-user-principal | not yet observed | `/alice/` | not yet observed | `/dav.php/principals/alice/` |
| sync-collection / sync-token | not yet observed | yes | not yet observed | yes |
| getctag | not yet observed | yes | not yet observed | yes |
| calendar-multiget | not yet observed | yes | not yet observed | yes |
| strong ETag on PUT | not yet observed | yes | not yet observed | yes, unless the server changed the data |
| `Location` on PUT (href rewrite) | not yet observed | no | not yet observed | no |
| `If-Match` stale ETag | not yet observed | 412 | not yet observed | 412 |
| `calendar-auto-schedule` in DAV | not yet observed | no | not yet observed | yes |
| schedule inbox/outbox | not yet observed | no | not yet observed | yes |
| other user can read alice's calendar | not yet observed | no (403) | not yet observed | no (403) |
