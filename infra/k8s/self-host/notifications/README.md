# Private in-app notifications

Use this opt-in layer with the [private connection gateway](../connections/README.md)
and the upstream DSS. Both write and read the existing MacroDB notification
tables. DSS uses the same notification recipient rules and wire payloads as
hosted Macro, with a current roster check when sending channel notifications.
It persists before publishing to the private gateway and `macro.notifications`.
The existing web app consumes notification patches through the DSS GraphQL
subscription. Redis Pub/Sub is not a durable queue. If live delivery fails,
the notification remains readable; there is no automatic replay. A caller
retry with the same ID reuses the stored notification. There is no mail, mobile
push, provider or hosted queue fallback.

`workspace-notification` runs the existing REST reader, state and preference
routes and the PostgreSQL delete event listener. It has no device registration,
ping sender, or digest worker in this profile. DSS keeps ownership of Home and
the Notifications inbox GraphQL queries and mutations.

The upstream REST reader returns a previously delivered notification to its
recipient even after channel membership ends. This does not grant access
to private channel messages. Deleting the underlying message still invokes
upstream's notification cleanup.

## Install inputs

- Build `notification_service` with `deploy-service-binaries-notification-service`
  and `docker/Dockerfile.prebuilt`, `SERVICE_NAME=notification_service`.
  The Deployment starts at zero replicas. Replace the placeholder with a
  verified private digest and keep one replica so only one listener forwards
  each delete.
- Use separate, non-owner MacroDB logins for DSS and `workspace-notification`.
  Both must have `NOINHERIT`, no role memberships, and no `BYPASSRLS`.
  Set `DATABASE_URL` to a private DSN with `sslmode=verify-full` and
  `sslrootcert=/trust/ca.crt`. Add only that endpoint to the installation's
  database egress rule. Do not grant access to the Better Auth database.
- In a private disposable MacroDB run `psql -X -v notification_role=... -f
  rest-grants.sql` as the migration owner. After the normal DSS grants, run
  `psql -X -v storage_role=... -f storage-grants.sql`. The scripts check
  the service logins and grant only the notification privileges each needs.
  DSS needs `DELETE` on `notification` for the upstream
  message soft-delete trigger. Apply the separate
  [channel writer grants](../connections/README.md) for Channels CRUD.
- Precreate `macro.notifications` for in-app updates and the existing
  `macro.soup`, `macro.activity`, and `macro.channels` topics for live feeds
  and channel activity. Use only the private plaintext broker.
- Supply `workspace-notification-config` with `DATABASE_URL`,
  `INTERNAL_API_KEY` (the connection gateway credential),
  `MACRO_API_TOKEN_ISSUER`, `MACRO_API_TOKEN_PUBLIC_KEY`, and
  `URL_SIGNING_HMAC`. The last is a separate key for the existing signing
  contract, not an SMTP or SES credential. Use the installation's unused RSA
  issuer and public key, not hosted credentials. The JWT settings come from
  `workspace-auth-config`; the mounted CA comes from `workspace-ca`.

## Release checks

Keep the collaboration browser component uninstalled and in-app mode off for
employee traffic until the installation passes the gateway and delivery checks.
On a disposable stack, `check_channels.py --with-notification-rest` passed
through Nginx with the real notification service. A member could read their
mention before and after removal, an unrelated account received 404, and
the former member could not read or post channel messages. This did not test
browser delivery across replicas or deploy the service.

```sh
kubectl kustomize infra/k8s/self-host/notifications
PGUSER=collaboration_test python3 infra/k8s/self-host/notifications/test_grants.py \
  postgres://127.0.0.1:55475/collaboration_test
```

The SQL check requires a disposable migrated PostgreSQL database with a local
test administrator and passwordless login. It exercises the upstream list,
detail, seen, done and reopen SQL on restricted roles. It checks that a
former member can read their own notification and change its state without
affecting the other recipient. A nonrecipient cannot read or update it through
those queries. Use `connections/check_channels.py --with-notification-rest`
to check the API and channel-message denial with the actual sidecar.
