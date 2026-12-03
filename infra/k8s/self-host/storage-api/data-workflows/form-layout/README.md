# Private form layout authoring

Adds collaborative authoring to the Forms builder. DSS initializes the draft
and publishes its latest valid revision; a respondent never receives an
unpublished draft.

## Configure

1. Apply MacroDB migration `20261128124438_workspace_form_rooms.sql` as the
   owner. It adds `workspace_sync.form_rooms`; back it up with
   `collab_surfaces` and `forms`. There is no backfill or hosted import.
2. Install `storage-api/sync` (private DSS-to-room traffic and the surface
   token route) and `storage-api/data-workflows`. Keep the sync service key
   and document permission signer matched with DSS, as in the
   [sync guide](../../sync/README.md).
3. Apply [`grants.sql`](grants.sql) to the room login after
   [`web/documents-grants.sql`](../../../web/documents-grants.sql):
   `psql -X -v documents_role=<room login> -f grants.sql`. DSS uses the
   route-all grants and never reads the room table.
4. Upgrade every `workspace-documents` replica, then add
   `data-workflows/form-layout`; it sets `WORKSPACE_FORM_ROOMS_ENABLED=true`.

## Request boundaries

- route-all forwards `POST /dss/forms/{id}/collaboration` and
  `PUT /dss/forms/{id}/layout` to DSS, which requires Form Edit.
- `POST /dss/collab_surfaces/{id}/token` mints a room grant bound to the
  Better Auth session and the surface. It requires Form Edit and a ready
  room whose parent is the form.
- `/sync/document/{id}/connect` accepts that grant, rechecks Form Edit on
  framed messages and the cookie every 10 seconds; a failed check closes the
  socket. A document token or a View grant cannot open a draft.
- DSS's private `/document/{id}/state` and `/document/{id}/update` calls need
  the service key and a signed grant for that form; none is public.

The room stores a full Loro snapshot capped at 4 MiB. Do not disable the
room backend while forms are enabled: DSS uses it for the respondent view.

On disposable PostgreSQL, `cargo test -p workspace_documents --locked
internal_sync::test` covers initialization, cross-replica edits, stale writes
and revocation.
