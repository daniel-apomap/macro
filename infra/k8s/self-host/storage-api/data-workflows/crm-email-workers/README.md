# CRM mail contribution with local workers

Use `storage-api/data-workflows/crm-email-workers` **instead of**
`crm-email-policy` after `data-workflows`, `route-all` and `mail`. It includes
the basic policy routes. Do not install it on a workspace without mail workers.

1. Apply the storage and mail grants. Check the [mail connection budget](../../../mail/README.md).
   Deploy `pubsub_workers` first. The policy reconciler and count previews
   share the backfill pool. CRM population has a separate pool and needs
   the queue connector and Redis slots.
2. Deploy DSS with support for `DSS_WORKSPACE_EMAIL_POLICY=workers`, then
   apply the component. The only extra routes are `POST .../policy/validate`,
   `GET` and `POST .../policy/preview`, and `DELETE .../policy/preview/{id}`.
   The legacy privacy and company sync writes stay closed.
3. Use `upgrade/pilot.py --render ... --bundle` or set
   `VITE_ENABLE_CRM_SELECTIVE_EMAIL_CONTRIBUTION=true` for that web build.
   This exposes the existing editor. It does not create consent, convert
   old grants or change CRM membership. Review existing grants separately.
4. With test accounts, inspect a policy, count a preview, save a narrow
   grant and verify CRM Activity against matching and excluded mail.
   Withdraw and verify the shared copy is no longer available. Check that
   an outdated editor cannot overwrite the withdrawal.

To roll back, disable the web flag and restore `crm-email-policy` **before**
replacing DSS with a boolean-only build. Keep the workers running until
pending work settles. Removing the editor does not revoke grants.
