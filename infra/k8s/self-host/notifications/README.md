# Private in-app notifications

Use this layer with the [connection gateway](../connections/README.md) and
upstream DSS. Both read and write the existing MacroDB notification tables
with upstream's recipient rules and payloads. DSS persists a notification
before publishing it to the gateway and `macro.notifications`; the web app
receives patches through the DSS GraphQL subscription. Redis Pub/Sub is not a
queue: a missed live update stays readable but is not replayed. There is no
mail, mobile push or hosted fallback.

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
- As the migration owner run `psql -X -v notification_role=... -f rest-grants.sql`,
  and after the normal DSS grants `psql -X -v storage_role=... -f storage-grants.sql`.
  [`check-login.sql`](check-login.sql) checks a login's attributes.
- Precreate `macro.notifications`, `macro.soup`, `macro.activity` and
  `macro.channels`.
- `workspace-notification-config` holds `DATABASE_URL`, `INTERNAL_API_KEY`
  (the connection gateway's), `MACRO_API_TOKEN_ISSUER`,
  `MACRO_API_TOKEN_PUBLIC_KEY` and a separate random `URL_SIGNING_HMAC`. JWT
  settings come from `workspace-auth-config`.

## Checks

```sh
kubectl kustomize infra/k8s/self-host/notifications
PGUSER=collaboration_test python3 infra/k8s/self-host/notifications/test_grants.py \
  postgres://127.0.0.1:55475/collaboration_test
```

`test_grants.py` needs a disposable migrated database with a passwordless
local administrator. It runs upstream's list, detail, seen, done and reopen
SQL on the restricted roles, including a former member and a nonrecipient.
