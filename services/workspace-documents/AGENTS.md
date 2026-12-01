# Workspace documents

This native HTTP and WebSocket server runs inside the private Kubernetes
workspace. Keep the existing metadata and direct-share contracts, Macro's
entity access checks, the Bebop protocol and the Loro document format.

- `api.rs`, `service/editor.rs` and `socket.rs` check the exact live browser
  session for editor HTTP requests and direct sockets. Only a grant bound to
  the same signed `sid`, room kind and room ID can open a socket. Keep the
  original checked JWT for socket rechecks. Never forward the Better Auth
  cookie or cache the verifier's result across socket lifetimes.
- `workspace_session.rs` calls the private `workspace-auth` verifier with a
  two-second timeout and no redirect, proxy or fallback. Roll out its
  `/check` and `/check-read` contract before the room image. Never expose the
  verifier or route DSS service management through it.
- `internal_sync.rs` serves DSS's document room API on a separate opt-in
  listener (TCP 8081) when `SYNC_SERVICE_AUTH_KEY` is set. Never add these
  routes to `api::router` or forward them from the public gateway. Use the
  same internal key and `DOCUMENT_PERMISSION_JWT` as DSS. The proxied socket
  uses a signed document grant, a current enrolled human profile, and live
  document access. DSS does not bind the grant to the proxied browser's
  identity or session expiry. Self-host builds always select the cookie-bound
  socket. Keep `/sync/ws` off the public gateway.
- Before enabling 8081, apply `guard_workspace_room_identity` as the owner of
  `workspace_sync.rooms`. The listener requires an enabled trigger, a guard
  function and tombstone table owned by the room owner, and a non-owner runtime
  role. Before the first cutover, stop old replicas from accepting connections
  and drain their sockets. Wait 300 seconds after the last old replica stops
  publishing cached snapshots so that those snapshots expire.
- `home_saved_views.rs` mounts the canonical definitions REST contract for
  `workspace-home` only. Compose `saved_views` with no team membership or
  hosted pushes. Do not mount sharing, reorder, or legacy routes. Exercise
  the owner and another enrolled member with `node tests/saved-views.mjs`.
- `service.rs` requests typed receipts and uses `AccessRequestService` to
  change grants. Never authorize on the basis of knowing a room UUID.
- `notifications/` lists and dismisses a member's own in-app direct document
  shares. Recheck live View receipts before returning titles. After the
  migration, reapply `web/documents-grants.sql` in the private overlay to
  install the outbox projection. Never change the canonical delivery state.
  `tests/notifications.mjs` exercises the private inbox on a disposable stack.
- `folders.rs` uses `projects` for ordinary folder creation and metadata. List
  only live granted folders; use canonical inherited grants when filing and
  the existing access-request service for folder shares. Exercise two members
  on a disposable installation with `node tests/folders.mjs`.
- Route folder lifecycle through `projects`, and note moves through the
  documents repository transaction that updates filing and inherited access
  together. Do not mount the upstream permanent-delete route.
- `history.rs` serves full Loro snapshots and author metadata to current
  viewers. Fork the selected state **before** exporting a shallow seed:
  compacting the live document at an older frontier would include later edits.
- `conversations.rs` opens human DMs and private groups using the canonical
  channel service. Require an active participant receipt for channel message
  reads and subscriptions, including rechecks on every wakeup.
- `conversations/roster.rs` requires an owner receipt for group changes;
  do not expose the upstream public join or team conversion paths.
- `discussions.rs` mounts the upstream messages service for private documents
  and channels under employee sessions. Publish only invalidations through
  Postgres and SSE. Do not put message contents or identities in `NOTIFY`.
- `tasks.rs` creates native tasks with a Loro room, required properties and
  optional team number/grant in one transaction under the team-share guard.
  Assignee changes grant edit access and require owner authority. Keep the existing property
  types and service validators; do not implement status as a private flag.
- `store.rs` stores private rooms in MacroDB. It must commit before sending
  an acknowledgment. Database notifications are wakeups, not storage.
- `store/folder_copy.rs` stages one media-free plain Markdown note from a
  locked durable revision. The existing private listener returns only a
  short-lived ticket. Rebuild live text without importing source history;
  never grant DSS access to room bodies or reuse the history fork.
- `store/management.rs` uses the live `Document.fileType` for native Markdown,
  Spreadsheet and Canvas rooms. DSS must stage new workbooks and canvases as
  pending SyncService and supply the matching canonical seed. Copy edited rooms
  only into DSS's same-type branch of the source. Do not seed legacy Canvas
  objects or add a browser initialize route. Only Markdown goes to Lexical.
  Preserve full snapshot history and peer mappings.
- Canvas's direct editor uses the cookie and live View grant on
  `HEAD /sync/document/{id}/exists`. It and Spreadsheet open with the existing
  cookie-bound WebSocket. Do not enable these seeds until all room replicas
  are upgraded, including the direct-socket replicas.
  DSS must purge the `Document` before calling the internal delete route.
  The foreign key erases the room; a tombstone prevents that ID from serving
  a different room to old sockets or cache readers. Do not grant room deletion
  to the runtime role. The internal API does not implement `/surface/` or
  document agent editing.
- The form-layout opt-in binds a separate Loro room to the live form's
  `collab_surfaces` row. DSS uses the private revisioned state and update routes
  with server-only grants; the browser gets a typed surface grant under live
  Form Edit. Keep form writes on the same row lock and its notifications
  separate from document traffic. Never seed a ready but missing form room.
- `WORKSPACE_INITIATIVE_DESCRIPTION_ROOMS_ENABLED` is separate from the form
  opt-in. The shared token endpoint and private sync listener resolve the
  enabled binding; a description token also needs live initiative View, and
  writes need live Edit within the token's ceiling. Do not grant DSS access to
  description snapshots or return them through private document reads. The
  `internal_sync::test::descriptions` fixture runs with the profile grants.
- Meetings and calls run in upstream storage (DSS), not here; see
  `infra/k8s/self-host/meetings/`. `delivery.rs` only stubs task notifications.
- A hosted/legacy document with no private room is not an empty private room.
  Neither opening it nor attempting a write may create or overwrite it.
- `media.rs` pins the accepted RustFS version; never resolve a guessed file ID
  or fetch the latest version without checking the parent document's receipt.
  Keep editor media uploads in the UUIDv4 namespace. The gateway reserves v7
  for static files and must never route the same ID to either store on error.
- `files/` stores download-only folder files in a separate private namespace.
  Require a live folder receipt on every request; binary uploads never enter
  Markdown, media or conversion routes. `node tests/files.mjs` checks the
  real Home workflow, byte round trips and revoke/trash behavior.
- `search.rs` coalesces edit revisions into leased jobs. `store/native_search`
  projects supported live Spreadsheet and Canvas text locally; never index
  arbitrary CRDT values or traverse history. Keep the lease and revision checks
  on publication. DSS checks the current room head and grants before excerpts;
  the legacy `workspace-documents` search stays Markdown-only.
- `inference.rs` accepts only employee-submitted text. An omitted destination
  is always local; an external request must confirm the disclosed hostname.
  Pin external HTTPS to the operator's egress `/32`. Never retry, fall back,
  or return or trace upstream errors, credentials, prompts, or answer text
  as diagnostics. Run the inference tests with loopback doubles only.
- Run `cargo test -p workspace_documents` against a disposable migrated
  MacroDB. `internal_sync::test` covers the two listeners, multiple room
  replicas, revocation of one login for the same user, typed seeds and form
  CAS. On the combined release, run `node tests/upstream-editors.mjs` and
  `node tests/editor-logout.mjs` with real OTP login. With the optional
  channel-sharing grants, also run `node tests/editor-channel-sharing.mjs`.
  Use `node tests/editor-link-sharing.mjs` with a teamless owner and upstream
  link defaults before enabling those defaults on an installation.
  `tests/browser.mjs` targets the pre-cutover Home client.
- The image and deployment are private to `infra/k8s/self-host`. Do not add a
  cloud release workflow. See the installation guide there.
