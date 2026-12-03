# Private project descriptions

An initiative's Markdown description uses its canonical `collab_surfaces`
binding and a separate Loro room, not a Drive folder or a `Document`. DSS
owns the binding and can seed a room over private sync; only
`workspace-documents` reads and writes room snapshots.

1. Apply `20261201093345_workspace_initiative_description_rooms.sql` with the
   MacroDB migrations. Back up these rooms with their bindings and
   initiatives. There is no hosted import.
2. Install [`storage-api/sync`](../../sync/README.md), which owns the
   `POST /dss/collab_surfaces/{id}/token` route. Apply [`grants.sql`](grants.sql)
   to the room login as the owner:
   `psql -X -v documents_role=<room login> -f grants.sql`.
3. Upgrade all room replicas, then add `tasks-projects/descriptions`. It sets
   `WORKSPACE_INITIATIVE_DESCRIPTION_ROOMS_ENABLED=true`.

The token binds the browser session and the surface. Viewers and commenters
can read; a write needs current Edit. Revoking View closes the socket on its
next recheck. `cargo test -p workspace_documents --locked internal_sync::test`
on disposable PostgreSQL covers cross-replica edits, downgrade, revocation
and no DSS access to room bytes.

Removing the component turns off this room type and keeps existing
descriptions. Drain active description writers before switching to an older
room service.
