# Workspace documents

This native HTTP and WebSocket server runs inside the private Kubernetes
workspace. Keep the existing metadata and direct-share contracts, Macro's
entity access checks, the Bebop protocol and the Loro document format.

- `api.rs` and `socket.rs` adapt the existing browser APIs. Accept only the
  enrolled human's cookie; a document grant is not a workspace identity.
- `service.rs` requests typed receipts and uses `AccessRequestService` to
  change grants. Never authorize on the basis of knowing a room UUID.
- `folders.rs` uses `projects` for ordinary folder creation and metadata. List
  only live granted folders; use canonical inherited grants when filing and
  the existing access-request service for folder shares. Exercise two members
  on a disposable installation with `node tests/folders.mjs`.
- `store.rs` stores private rooms in MacroDB. It must commit before sending
  an acknowledgment. Database notifications are wakeups, not storage.
- `meetings.rs` wires the optional employee-only HTTP routes to `call`'s
  existing domain service, PG repo, LiveKit client and sweeper. Do not expose
  hosted guest endpoints, provider administration, or recording credentials.
- A hosted/legacy document with no private room is not an empty private room.
  Neither opening it nor attempting a write may create or overwrite it.
- `media.rs` pins the accepted RustFS version; never resolve a guessed file ID
  or fetch the latest version without checking the parent document's receipt.
- `search.rs` coalesces edit revisions into leased jobs. Keep the lease and
  revision checks on publication and current access checks on excerpts.
- Run `cargo test -p workspace_documents` against a disposable migrated
  MacroDB. `tests/browser.mjs` covers the actual built app and SMTP login.
- The image and deployment are private to `infra/k8s/self-host`. Do not add a
  cloud release workflow. See the installation guide there.
