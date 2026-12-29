# Quotes, stock and prices

Runs [`services/workspace-sales`](../../../../services/workspace-sales/AGENTS.md)
behind `/sales`. The web app shows its pages only to people the service grants
a permission, so an installation without this component shows none of them.

List the component after `storage-api` and `storage-api/browser-graphql` in the
installation overlay, pin the image digest and set the replica count.

## First installation

1. Run the MacroDB migrations as usual.
2. Create a non-owner login and apply
   [`grants.sql`](../../../../services/workspace-sales/grants.sql) as the owner:
   `psql -X "$OWNER_URL" -v sales_role=<login> -f services/workspace-sales/grants.sql`
3. Create the Secret `workspace-sales-config` with `DATABASE_URL`
   (`sslmode=verify-full`). The session and token settings come from the
   existing `workspace-auth-config` and `workspace-storage-*` Secrets.
4. Allow the pods to reach the database, as for the other services.
5. Give the current admins their first permissions. This works until someone
   manages access; afterwards people decide it under Settings:
   `kubectl exec deploy/workspace-sales -- node main.ts grant-admins`
6. Load the company's catalogue, kept outside this repository:
   `kubectl exec -i deploy/workspace-sales -- node main.ts import-catalog < catalog.json`

An import adds a revision and can be repeated. Existing revisions stay.

## Checks

`test_gateway.py` checks the rendered routes; its docstring says how to run it.
