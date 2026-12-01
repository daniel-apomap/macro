# Private project descriptions

An initiative's Markdown description uses its canonical `collab_surfaces`
binding and a separate Loro room. It is not a Drive folder or a `Document`.
DSS owns the binding. Only `workspace-documents` reads and writes room
snapshots; DSS can seed one over private sync and check existence. The
private raw, metadata and form state handlers cannot return description
payloads to DSS.

1. Apply `20261201093345_workspace_initiative_description_rooms.sql` with the
   MacroDB migrations. Back up these rows with their surface bindings and
   initiatives. A ready surface without a private room is not initialized
   from a blank description. This does not import hosted rooms.
2. Install the [private sync](../../sync/README.md) and
   [Tasks and Projects](../README.md) prerequisites. With the base DSS
   and room grants in place, apply [`grants.sql`](grants.sql) with
   `-v storage_role=<DSS login> -v documents_role=<room login>` as the schema
   owner. Use separate non-owner logins. Do not grant DSS room payload access.
3. Upgrade all room replicas before adding `tasks-projects/descriptions`.
   It sets `WORKSPACE_INITIATIVE_DESCRIPTION_ROOMS_ENABLED=true`; without
   it the service refuses project description initialization and tokens.
   `storage-api/sync` provides the one checked
   `POST /dss/collab_surfaces/{id}/token` route shared with Forms. Keep
   `WORKSPACE_FORM_ROOMS_ENABLED` and the Form grants separate.

The token binds the current browser session and the surface ID. A project
viewer or commenter can read. A write requires Edit now and an editor token
that still permits Edit. Revoking View closes the old socket on the next
access recheck and blocks reconnect. The room commits before acknowledging
or notifying another replica. This component does not add the hosted
agent Markdown read of a room or generic surface routes.

On disposable PostgreSQL, run
`cargo test -p workspace_documents --locked internal_sync::test`. The
project fixture exercises the private and public listeners as distinct
effective non-owner roles, including cross-replica edits, denial after a
downgrade, reconnect, revocation and no DSS access to room bytes. The Form
fixture leaves descriptions disabled. On the combined release also run
[`check_project_descriptions.py`](../../data-workflows/check_project_descriptions.py)
with the [data-workflow fixture](../../data-workflows/README.md#disposable-checks)
arguments. That check uses the web's actual GraphQL mutations to seed and
open a project and verifies live team sharing through the token endpoint.

On the disposable 50,000-row seed, `EXPLAIN (ANALYZE, BUFFERS)` with a
generic plan used point probes on `collab_surfaces_pkey`,
`initiative_description_rooms_pkey` and `idx_document_id_covering`. The
seed insert uses the room's primary key for conflict detection. A room
write locks only the matching room and binding. The production room pool
limits statements to five seconds. The creation migration's foreign key
takes `ShareRowExclusiveLock` on `collab_surfaces` under a two-second
lock timeout; the new table has no data to scan.

Removing the component turns off this room type and leaves Forms enabled if
installed. This does not erase existing descriptions. Do not switch an
installation with active description writers back to an older room service
without closing and draining those writers first.
