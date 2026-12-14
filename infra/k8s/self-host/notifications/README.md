# Private in-app notifications

Use this layer with the [connection gateway](../connections/README.md) and
upstream DSS. Both read and write the existing MacroDB notification tables
with upstream's recipient rules and payloads. DSS persists a notification
before publishing it to the gateway and `macro.notifications`; the web app
receives patches through the DSS GraphQL subscription. Redis Pub/Sub is not a
queue: a missed live update stays readable but is not replayed. There is no
mobile push or hosted fallback. Email is off by default. Only `workspace-auth`
can submit an [optional daily digest](#optional-daily-digest).

`workspace-notification` runs upstream's REST reader, state and preference
routes and the PostgreSQL delete listener, without device registration, ping
or digest workers. DSS keeps Home and the Notifications inbox GraphQL. A
former member can still read a notification delivered to them, but not the
channel's messages.

## Install

- Build `notification_service` (`deploy-service-binaries-notification-service`,
  `docker/Dockerfile.prebuilt`, `SERVICE_NAME=notification_service`). Keep one
  replica so only one listener forwards each delete.
- Use separate non-owner logins for DSS and `workspace-notification`
  (`NOINHERIT`, no memberships, no `BYPASSRLS`), with verified TLS and only
  the database endpoint in the egress rule.
- As the migration owner run `psql -X -v notification_role=... -f rest-grants.sql`.
  DSS's notification reads and writes are covered by route-all's broad grants.
  [`check-login.sql`](check-login.sql) checks a login's attributes.
- Precreate `macro.notifications`, `macro.soup`, `macro.activity` and
  `macro.channels`.
- `workspace-notification-config` holds `DATABASE_URL`, `INTERNAL_API_KEY`
  (the connection gateway's), `MACRO_API_TOKEN_ISSUER`,
  `MACRO_API_TOKEN_PUBLIC_KEY` and a separate random `URL_SIGNING_HMAC`. JWT
  settings come from `workspace-auth-config`.

## Optional daily digest

No schedule or new credentials are installed. The private command
`node notification-digests.mjs` runs once inside `workspace-auth`, not in
`workspace-notification`. It exits without opening a connection unless
`WORKSPACE_NOTIFICATION_DIGESTS=true`. Do not give the relay to a new service
or expose the command over HTTP.

Before enabling, agree on the recipient opt-ins, the daily UTC run time and
the delivery tradeoff below. Then:

1. Use a fresh non-owner MacroDB login with the same restrictions as the
   REST login. As migration owner run
   `psql -X -v digest_role=... -f digest-grants.sql` in this directory.
   The command can reserve a delivery but cannot read message bodies or
   change inbox state, preferences or membership.
2. In the private auth environment supply `MACRO_DIGEST_DATABASE_URL` for
   that login with verified TLS, and `WORKSPACE_DIGEST_SUBJECTS` as a
   comma-separated list of up to 500 opted-in root UUIDs. No addresses or
   wildcards. The existing Email digest switch is an opt-out, not evidence
   of opt-in. Remove withdrawn consents from the list. The command uses
   auth's `BETTER_AUTH_DATABASE_URL`, `BETTER_AUTH_URL`, `WORKSPACE_SMTP_URL`
   and `WORKSPACE_SMTP_FROM`. Keep these values out of the manifests.
3. Only after approval, set the switch and schedule the command once per
   day in auth. `serve` does not run it. To stop, unset the switch and
   stop the schedule. Output contains totals only. Failures exit nonzero.

The command counts unseen, published channel messages, replies, mentions
and reactions among the previous UTC day's newest 500 pending inbox rows
per user. It sends a count and a workspace inbox link, never names, previews
or item links. Other event types stay in-app. It rechecks the verified login,
primary human profile, blocks, active team and channel membership and
preferences at claim time. A section restriction can suppress unrelated
channels too: the command cannot resolve dynamic section membership. Unlike
hosted delivery it does not use Redis presence, push receipts or a hosted
unsubscribe URL. Use Settings > Notifications > Email digest to opt out.

`notification_email_sent.sent_at` records the UTC **attempt** before SMTP.
Only one process can claim a user per UTC day. A crash or relay failure
after the claim loses that day's digest rather than risking duplicate mail.
Do not clear claims to retry. The next day covers a new window, with no
backlog. A permission change after submission cannot recall an email.

## Checks

```sh
kubectl kustomize infra/k8s/self-host/notifications
PGUSER=collaboration_test python3 infra/k8s/self-host/notifications/test_grants.py \
  postgres://127.0.0.1:55475/collaboration_test
```

`test_grants.py` needs a disposable migrated database with a passwordless
local administrator. It runs upstream's list, detail, seen, done and reopen
SQL on the restricted roles, including a former member and a nonrecipient.

For the digest tests, set `TEST_DATABASE_URL` to a disposable local PostgreSQL
database and run `node --test --test-name-pattern=digest services/workspace-auth/test/smtp.test.mjs`
from the repository root. These tests use a fake relay.
