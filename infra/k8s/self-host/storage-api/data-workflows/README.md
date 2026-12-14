# Private Databases, Forms and CRM

Gives the existing DSS Databases, Forms and CRM routers a gateway namespace
for `/dss/databases`, `/dss/entities/database`, `/dss/forms`, `/dss/crm`,
`/dss/task_templates` and the `…/appearance` writes. It doesn't change the
web app or authorization: the gateway checks the live session and forwards
the same `macro-access-token`, and DSS checks database grants, form access
and CRM eligibility.

The method/path pairs in [`data-workflows-map.conf`](data-workflows-map.conf)
(and in opt-ins' `.routes` files) use a 2 MiB body limit; every other pair in
the namespace goes to the [route-all](../route-all/README.md) default with
the same verifiers. CRM merge, email privacy, task templates and appearance
writes reach DSS only through their opt-in's listed pairs.

## Install

Add `self-host/storage-api/data-workflows` after `browser-graphql` and
`route-all`. DSS uses the route-all grants. Render and check that only the
two gateway ConfigMaps change. Remove the component to roll back.

## Optional workflow extensions

Add these after `data-workflows`:

| Component | Adds |
| --- | --- |
| `access-requests` | `DSS_IN_APP_ACCESS_REQUEST_DELIVERY=true` and the encoded-recipient path rule for Database direct grants. Requires private in-app notifications and the connection gateway. |
| [`crm-merge`](crm-merge/README.md) | Shared company and contact merge routes and switch. |
| [`crm-email-policy`](crm-email-policy/README.md) | One's own initialized email policy: inspect and withdraw. |
| [`crm-email-workers`](crm-email-workers/README.md) | Replaces `crm-email-policy` when mail workers are installed. Adds owner rule editing and previews. |
| [`form-layout`](form-layout/README.md) | Collaborative form authoring in the room service. |
| [`public-forms`](public-forms/README.md) | Signed-out answers to public forms. |
| [`tasks-projects/features`](../tasks-projects/features/README.md) | Task templates and appearance writes. |

The access-request dispatcher consumes the existing PostgreSQL outbox for
**all** entity types. Before its first rollout, check
`entity_access_request_event` for `delivered_at IS NULL` and review any
backlog with the installation owner; never mark old events delivered.
Removing the component stops the dispatcher but keeps grants and events.

The base CRM routes do not open contact archive or merge, email contribution,
provider import or company enrichment. Installing merge does not enable
the email contribution editor or grant mailbox consent.
