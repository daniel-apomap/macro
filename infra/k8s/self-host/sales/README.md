# Quotes, stock and prices

Runs [`services/workspace-sales`](../../../../services/workspace-sales/AGENTS.md)
behind `/sales`, and the page its customers sign quotes on behind `/offer`. The
web app shows its pages only to people the service grants a permission, so an
installation without this component shows none of them.

List the component after `storage-api` and `storage-api/browser-graphql` in the
installation overlay, pin the image digest and set the replica count. Two more
components are optional:

- [`mail/`](mail/kustomization.yaml), after `sales` and `mail`: choose one
  connected inbox in Sales setup. The sender needs access to it in Mail.
  Selecting an inbox grants no permissions. Quotes, follow-ups, signed copies
  and tracking links never fall back to a personal inbox. Without this
  component, share a link or sign in person instead.
- [`agents/sales`](../agents/sales/kustomization.yaml), after `agents` and
  `sales`: agents read prices, quotes and stock and draft quotes
  (`macro.sales`). It needs a harness image built from this fork.

## First installation

1. Run the MacroDB migrations as usual.
2. Create a non-owner login and apply
   [`grants.sql`](../../../../services/workspace-sales/grants.sql) as the owner:
   `psql -X "$OWNER_URL" -v sales_role=<login> -f services/workspace-sales/grants.sql`
3. Create the Secret `workspace-sales-config`:

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | The login from step 2, with `sslmode=verify-full`. |
   | `SALES_SECRET_KEY` | 32 random bytes in base64 (`openssl rand -base64 32`). Keep a copy with the other secrets. |

   The session, token and internal key settings come from the existing
   `workspace-auth-config` and `workspace-storage-*` Secrets.
4. Allow the pods to reach the database, as for the other services.
5. Give the current admins their first permissions. This works until someone
   manages access; afterwards people decide it under Settings:
   `kubectl exec deploy/workspace-sales -- node main.ts grant-admins`
6. Load the company's catalogue, kept outside this repository:
   `kubectl exec -i deploy/workspace-sales -- node main.ts import-catalog < catalog.json`
7. In the app, under Settings > Sales setup, enter the company details. Until
   the name and address are there, no quote can be sent. The email printed
   on documents does not select a sending inbox. Channel, pipeline, DHL
   and payment service are optional and can follow later.

An import adds a revision and can be repeated. Existing revisions stay.

## Upgrades

Run `grants.sql` again after migrations that add `workspace_sales` tables, and
before the first release that accepts API keys: the login then needs to read
the key hashes in `"UserApiKey"`. Without that grant only requests with an API
key fail.

## What leaves the cluster

Nothing until an administrator enters credentials. Then the service calls
`api-eu.dhl.com` or `api-sandbox.dhl.com` for labels and `api.mollie.com` or
`api.stripe.com` to read contracts and payments
([provider-egress.yaml](provider-egress.yaml)). The credentials are stored
sealed with `SALES_SECRET_KEY`. Replacing that key ends all links customers
have, and the credentials must be entered again.

## API keys

A script can call `/sales/…` with a personal API key in
`x-macro-user-api-key`, without a session or an `Origin`. The gateway forwards
only the key; the service looks up its hash and allows what an agent may do,
and keeping the stock:

    curl https://<origin>/sales/quotes -H "x-macro-user-api-key: mak_…"

Routes that need a person answer `403` with the code `needs_person`.

## The public page

`/offer/<link>` needs no account. The link names one quote and holds a keyed
hash; recalling a quote ends it. The gateway forwards no cookie or credential
there, limits requests per address, and does not log the path. The page sets
its own content security policy and loads nothing from other hosts.

## Checks

`test_gateway.py` checks the rendered routes; its docstring says how to run it.
