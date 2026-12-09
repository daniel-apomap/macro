# Workspace documents

This native HTTP and WebSocket server runs inside the private Kubernetes
workspace. It replaces upstream's Cloudflare sync service: it stores Loro
rooms in MacroDB and serves the cookie-bound editor sockets. Keep Macro's
entity access checks, the Bebop protocol and the Loro document format. DSS
owns every other document, folder, sharing, task, property and search API;
do not add routes that duplicate them.

## Routes

The gateway sends only these to the public listener (`api::router`):
`/dss/workspace/*` (discussion events), `/dss/messages/*`,
`permissions_token`, `cached_snapshot_url`, `{id}/media/*`,
`PATCH /dss/documents/{id}`, `PATCH /dss/projects/{id}`, `revert_delete`,
`/static-file/file/{uuidv4}`, `/sync/document/*` and
`/dss/collab_surfaces/{id}/token`.

## Gotchas

- `api.rs`, `service/editor.rs` and `socket.rs` check the exact live browser
  session for editor HTTP requests and direct sockets. Only a grant bound to
  the same signed `sid`, room kind and room ID can open a socket. Keep the
  original checked JWT for socket rechecks. Never forward the Better Auth
  cookie or cache the verifier's result across socket lifetimes.
- `workspace_session.rs` calls the private `workspace-auth` verifier with a
  two-second timeout and no redirect, proxy or fallback. Roll out its
  `/check` and `/check-read` contract before the room image.
- `internal_sync.rs` serves DSS's document room API on a separate opt-in
  listener (TCP 8081) when `SYNC_SERVICE_AUTH_KEY` is set. Never add these
  routes to `api::router` or forward them from the public gateway. Use the
  same internal key and `DOCUMENT_PERMISSION_JWT` as DSS. The proxied socket
  uses a signed document grant, a current enrolled human profile and live
  document access, but is not bound to a browser session; self-host builds
  always select the cookie-bound socket. Keep `/sync/ws` off the gateway.
- Only `exists`, `state` and `update` on 8081 also accept the AI editing
  worker's bearer document grant instead of the key, with the socket's
  profile and ACL checks; with the key they keep serving DSS (forms only for
  `state`/`update`). A grant's agent `actor` and correlation only attribute
  the edit: the native store authors it as the grant's human user.
- Before enabling 8081, apply `guard_workspace_room_identity` as the owner of
  `workspace_sync.rooms`. The listener requires an enabled trigger, a guard
  function and tombstone table owned by the room owner, and a non-owner
  runtime role.
- `store.rs` must commit before sending an acknowledgment. Database
  notifications are wakeups, not storage. A hosted/legacy document with no
  private room is not an empty private room; neither opening it nor a write
  may create or overwrite it.
- `store/management.rs` uses the live `Document.fileType` for Markdown,
  Spreadsheet and Canvas rooms. DSS stages new documents and supplies the
  canonical seed; DSS's copy calls the internal `/document/{id}/copy`.
  DSS must purge the `Document` before calling the internal delete route;
  a tombstone keeps that ID from serving a different room.
- Form layout and initiative description rooms are separate opt-ins
  (`WORKSPACE_FORM_ROOMS_ENABLED`,
  `WORKSPACE_INITIATIVE_DESCRIPTION_ROOMS_ENABLED`) bound to
  `collab_surfaces`. Never seed a ready but missing surface room.
- `history.rs` serves full Loro snapshots and author metadata to viewers.
- `folders.rs` renames and restores folders through `projects`; `filing.rs`
  moves a note and its inherited grants in one transaction.
- `discussions.rs` mounts the upstream messages service for documents and
  channels. Publish only invalidations through Postgres and SSE; never put
  message contents or identities in `NOTIFY`.
- `search.rs` projects room text into `workspace_sync.search_documents`,
  which DSS's PostgreSQL search reads. Keep the lease and revision checks.
  `store/native_search` indexes only supported live Spreadsheet and Canvas
  text; never index arbitrary CRDT values or history.
- `media.rs` pins the accepted RustFS version and checks the parent
  document's receipt on every read. Keep editor media in the UUIDv4
  namespace; the gateway reserves v7 for static files.

## Checks

- `cargo test -p workspace_documents` against a disposable migrated MacroDB.
  `internal_sync::test` covers both listeners, replicas, session revocation,
  typed seeds, forms and descriptions.
- On a combined release, run `node tests/upstream-editors.mjs`,
  `node tests/editor-logout.mjs`, `node tests/editor-channel-sharing.mjs`,
  `node tests/editor-link-sharing.mjs` and `node tests/discussions.mjs` with
  real OTP login. Keep their shared browser helpers in `tests/browser.mjs`.
- The image and deployment are private to `infra/k8s/self-host`.
