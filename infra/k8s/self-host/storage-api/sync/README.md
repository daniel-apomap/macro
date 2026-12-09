# Native editors

DSS creates native Markdown, task, spreadsheet and Canvas documents. The
private `workspace-documents` service keeps their Loro rooms in MacroDB and
serves the cookie-bound browser sockets. The browser uses the existing
Drive, Tasks, editor and Share screens.

## Order and configuration

1. Apply the MacroDB migrations, including `workspace_document_rooms`,
   `workspace_document_search` and `guard_workspace_room_identity`, as the
   room owner. Reapply [`web/documents-grants.sql`](../../web/documents-grants.sql)
   to the room login; never grant it room `DELETE`.
2. Upgrade **all** `workspace-documents` replicas first; drain replicas that
   predate the room identity guard. With Dragonfly editor seeds, wait 300
   seconds after the last old replica stops.
3. Put a distinct random key of at least 32 bytes in
   `workspace-storage-secrets` as `SYNC_SERVICE_AUTH_KEY`. This component
   passes it to the room API to open its private 8081 listener; never give it
   to the browser or Lexical. Roll both services after rotating it.
4. Add `self-host/storage-api/sync` after `storage-api`. It gives DSS the
   `workspace-sync:8081` and `workspace-lexical:8096` endpoints and reads
   `DOCUMENT_PERMISSION_JWT` and `LEXICAL_SERVICE_AUTH_KEY` from
   `workspace-documents-config`.
5. Keep `DSS_AWAIT_MARKDOWN_INITIALIZATION=true` and
   `DSS_SQS_CONSUMERS_ENABLED=false`. Keep the inert S3 signer inputs: Canvas
   creation still presigns internally. Use a `MODE=selfhost` web bundle that
   creates workbooks with `/dss/documents/create_spreadsheet`.

DSS uses the route-all grants; it reaches rooms only through the private
listener and the `Document` foreign key, never through `workspace_sync`.
The AI editing worker also uses the private listener, with only the document
token DSS mints for its edit: `HEAD /document/{id}/exists`,
`GET /document/{id}/state`, revision-checked `POST /document/{id}/update`
and `/document/{id}/connect`. Every other private route needs the key.

## Public boundary

route-all sends document creation, metadata, sharing and property requests
to DSS. The room service keeps permission tokens, snapshots, media and the
`/sync/document/` sockets. This component owns the single checked
`POST /dss/collab_surfaces/{id}/token` route, which the room service admits
only for [Form drafts](../data-workflows/form-layout/README.md) and
[project descriptions](../tasks-projects/descriptions/README.md) when their
profiles are installed.

Keep `/sync/ws`, private `/document/` management, `/surface/`, DSS
`/internal/` and `/sync_service/` off the public gateway. The room service
checks the cookie with `workspace-auth` before issuing a grant and before
accepting it; the grant binds the room to the exact Better Auth session.
Open sockets recheck the cookie every ten seconds and current access on
writes and broadcasts. Canvas's `HEAD /sync/document/{id}/exists` uses the
same session and View check.

DSS keeps upstream link defaults (teamless Markdown and tasks start with
Public Edit, which on this gateway still needs an enrolled session). Link and channel sharing use the Share
dialog's existing GraphQL mutation; channel references post through the
[Channels component](../../connections/README.md).

## Tests and rollback

`cargo test -p workspace_documents internal_sync::test` with a disposable
migrated `DATABASE_URL` covers key isolation, seeds, the bound socket,
cross-replica convergence and per-session revocation. With a disposable
release, `services/workspace-documents/tests/upstream-editors.mjs`,
`editor-logout.mjs`, `editor-channel-sharing.mjs` and
`editor-link-sharing.mjs` drive the browser flows.

To stop the cutover, restore the previous paired web and gateway release.
Leave MacroDB and its rooms intact, and do not run old room replicas that
cannot read existing spreadsheet and Canvas rooms.
