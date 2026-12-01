# Native editor cutover

DSS creates native Markdown, tasks, spreadsheets and Canvas documents. The
private `workspace-documents` service persists their Loro rooms in MacroDB and
keeps serving the cookie-bound browser sockets. The browser uses the existing
Drive, Tasks, editors and Share screens. No public sync-management or
Cloudflare Worker endpoint is needed.

## Order and configuration

1. Apply the MacroDB migrations, including `workspace_document_rooms`,
   `workspace_document_search` and `guard_workspace_room_identity`. The room
   guard, trigger and tombstones must be installed by the room owner. Reapply
   [`web/documents-grants.sql`](../../web/documents-grants.sql) to the separate
   non-owner room service login. Do not grant that login room `DELETE`.
2. Upgrade **all** `workspace-documents` replicas before enabling the native
   writer. Stop and drain replicas that predate the room identity guard. If
   using Dragonfly editor seeds, wait 300 seconds after the last old replica
   stops publishing. Keep the same MacroDB and room ownership on both sides of
   the upgrade.
3. Set `SYNC_SERVICE_AUTH_KEY` in `workspace-storage-secrets` to a distinct
   random, header-safe key of at least 32 bytes. The sync component passes
   just that key to the room API to enable its private 8081 listener. DSS
   reads the same key from its mounted Secret. Do not copy it into
   `workspace-documents-config` or give it to the browser or Lexical sidecar.
   Roll both the room API and DSS after rotating the key.
4. Add `self-host/storage-api/sync` after `self-host/storage-api` under
   `components:`. It gives DSS two ClusterIP endpoints, `workspace-sync:8081`
   and `workspace-lexical:8096`. The override URLs are bare HTTP origins.
   The component reads `DOCUMENT_PERMISSION_JWT` from
   `workspace-documents-config` for DSS grants on the private sync listener.
   A DSS grant does not open a cookie-bound browser socket. The component
   reads the same Secret's `LEXICAL_SERVICE_AUTH_KEY` into the DSS option of
   the same name for the stateless Markdown converter. Do not reuse it for
   the connection gateway. The generic `INTERNAL_API_KEY` and the DSS inbound
   service key stay unchanged. This wiring does not port Lexical calls that
   read an existing room.
5. Apply the [base runtime grants](../runtime/grants.sql), then
   [the native editor grants](grants.sql) to the **same dedicated DSS login**,
   as the MacroDB owner. For example, against the intended self-host MacroDB:

   ```sh
   psql -X -v storage_role=YOUR_DSS_LOGIN -f infra/k8s/self-host/storage-api/runtime/grants.sql
   psql -X -v storage_role=YOUR_DSS_LOGIN -f infra/k8s/self-host/storage-api/sync/grants.sql
   ```

   Qualify the exact runtime login before adding browser routes. Keep
   `DSS_AWAIT_MARKDOWN_INITIALIZATION=true` and
   `DSS_SQS_CONSUMERS_ENABLED=false`. Keep the installation's recorded link
   sharing policy. Use installation-only credentials and denied egress.
   Native browser edits do not fetch or upload an object.
   Keep the no-Drive S3 signer inputs and closed loopback endpoint. Canvas
   creation still generates a presigned URL internally and discards it.
   Removing the inert signer inputs can return 500 without any S3 request. Task
   duplicate detection is not part of this release; do not grant vendor
   egress or supply vendor credentials to make it work.
6. Use a `MODE=selfhost` web bundle that posts workbook creation to
   `/dss/documents/create_spreadsheet`. A bundle that sends spreadsheet
   creation to `POST /dss/documents` does not work with this allowlist.
   Release the matched web, DSS and room images as private digests. Keep the
   meetings-profile gateway and `storage-api/browser-graphql` with its
   live Better Auth session check, then add `self-host/storage-api/sync/browser`
   **after** those components. Render the combined overlay before rollout.

The editor grants add native metadata, task property and link sharing writes.
The existing creation cleanup requires table-level `DELETE` on `"Document"`
and `entity`. The existing link policy change requires `DELETE` on
`entity_access`. Keep the login dedicated, keep permanent deletion disabled,
and do not expose a purge route. A room is removed by the document foreign
key, not by granting the storage login access to `workspace_sync`. These
grants do not replace the room writer's grants.

## Public boundary

The browser component sends these exact, queryless POSTs to DSS:

- `/dss/documents/create_markdown`
- `/dss/documents/create_task`
- `/dss/documents/create_spreadsheet`
- `/dss/documents/create_canvas`

It also sends two exact, queryless GETs to DSS:

- `/dss/properties/definitions/{uuid}/options`, for Tasks' Status and other
  option pickers. DSS checks which definitions the caller can read. Values
  still use the checked GraphQL endpoint.
- `/dss/documents/{uuid}/permissions`, for the Share roster. DSS requires
  Owner access, not just Edit access to the document.

All six routes pass only the checked access cookie as a credential. Writes
require the request's exact Origin; reads use the separate read verifier and
return `Cache-Control: private, no-store`. The browser still uses
`workspace-documents:8080` for permission tokens and sync sockets. The
editor component does not claim direct grants, metadata or `location_v3`,
nor does it mount property definitions, tag management or property writes.
If another component moves document reads or direct grants to DSS, verify
that `location_v3` still returns ready `syncServiceContent` without a
presigned URL and that revoking the last direct grant still closes the socket.

The base sync component also owns the single checked
`POST /dss/collab_surfaces/{id}/token` route. The room service only admits
[Form drafts](../data-workflows/form-layout/README.md) and
[project descriptions](../tasks-projects/descriptions/README.md) when
their separate profiles are installed. The gateway does not forward
versioned surface routes or other methods to DSS.

Keep `/sync/ws`, private `/document/` management, `/surface/`, DSS `/internal/`
and `/sync_service/` off the public gateway. A private `8081` connect supports
the DSS proxy contract but does not bind its token to a browser session.
Self-host browser sources always use the direct socket. The room service
checks the cookie with `workspace-auth` before issuing a room grant and
before accepting it. The grant binds a room kind and ID to the exact Better
Auth session, not just the user's profile. A different session for the same
user cannot use that grant. The direct socket rechecks its original cookie
every ten seconds and still checks current entity access on writes and
broadcasts. An unavailable verifier denies new requests and closes open
sockets when their next check fails. Canvas uses the same exact session and
current View access for the
`HEAD /sync/document/{id}/exists` probe, which does not initialize legacy JSON
canvases.

Only the new native document types are in scope. Room-backed spreadsheets and
Canvas are documents, not `/surface/` resources. The editor adapter does not
import hosted rooms, migrate legacy Canvas or workbook files, enable
agent/SDK editing, or offer additional grant levels. The direct-access API
accepts an authorized Edit grant for Markdown, tasks and spreadsheets. Canvas
uses the same View and Comment levels as upstream direct access and refuses
new direct Edit grants with 400. The native room accepts edits only for
callers whose current grant allows them.

With `DSS_DEFAULT_DOCUMENT_LINK_SHARE_OFF` unset, DSS keeps the upstream
creation defaults. Teamless Markdown and tasks start with Public Edit. With
a team scope, DSS keeps Edit for Markdown and tasks and uses View for
workbooks and Canvas. A team can choose Off instead. On this gateway, Public
Edit still requires an enrolled session. An enrolled user with the link does
not need a separate grant.

Set `DSS_DEFAULT_DOCUMENT_LINK_SHARE_OFF=true` only for an installation that
explicitly wants new native documents and copies to start without a default
link grant.
This does not rewrite existing access, override an exact initial grant, or
disable the Tasks composer's separate **Share with team** choice.

### Link sharing

The existing Share dialog changes link scope and level through
`UpdateEntitySharePolicies` on `POST /dss/items/soup/graphql`. It reads the
current policy again after the mutation succeeds. DSS requires Owner access.
Selecting **Only people with access** clears the link scope and level. DSS
also removes standalone direct grants to non-owners when setting Off or
Team. Channel, team, and inherited folder grants stay in place. The room
continues to enforce the caller's current access on an already-open socket.

Reapply [`grants.sql`](grants.sql) to existing DSS logins before enabling
upstream link defaults. Do not switch those defaults if an owner cannot
disable the link in the browser with the actual runtime login.

### Optional channel sharing

The Share dialog's explicit document channel grant uses the existing
`UpdateEntitySharePolicies` GraphQL mutation. Sending the reference posts a
message through the existing [Channels component](../../connections/README.md).
Automatic forwarding without an explicit grant gives document recipients View;
it does not upgrade them to Edit.

After the base runtime, editor and channel writer grants, apply
[`channel-sharing-grants.sql`](channel-sharing-grants.sql) as the MacroDB
owner to the same dedicated DSS login. The upstream write updates both the
channel roster and the effective grant. Revocation needs table-level `DELETE`
on `"ChannelSharePermission"`, in addition to the `entity_access` privilege
in the editor grants. These are shared tables. Keep the login dedicated and
let the existing DSS handlers enforce ownership.

## Qualification and rollback

Run these checks without contacting the deployment:

```sh
WORKSPACE_NGINX_BIN=nginx python3 infra/k8s/self-host/storage-api/sync/browser/test_proxy.py
kubectl kustomize PATH_TO_RELEASE_OVERLAY
cargo test -p workspace_documents internal_sync::test
```

Use a disposable migrated PostgreSQL with `DATABASE_URL` for the Cargo
command. The tests cover internal-key isolation, native typed seeds and the
bound direct socket, cross-replica convergence and revocation of one login
without disturbing the same user's other session. Inspect the
Kustomize render for `document-create.conf` and `editor-reads.conf` in the
server routes ConfigMap and `editor-reads-http.conf` in the HTTP ConfigMap.
Check the secret references, the private room-to-auth TCP 8080 policies,
and the same-namespace TCP 8081/8096 policies. Roll out the workspace-auth verifier
with both `/check` and `/check-read` before upgrading the room images; drain
old sockets that would otherwise keep their old auth behavior.

On a disposable **combined** release, enroll two human test accounts. With
`WORKSPACE_E2E_ORIGIN`, a test-only `WORKSPACE_E2E_MAILPIT`,
`WORKSPACE_E2E_OWNER_EMAIL` and `WORKSPACE_E2E_EDITOR_EMAIL` set, run
`node services/workspace-documents/tests/upstream-editors.mjs` with
Playwright Chromium installed or `CHROMIUM_PATH` set. Use a fixture whose
Markdown and tasks start with link sharing Off. When testing upstream
defaults, set the fixture owner's team default to Off for this run. The
fixture uses real email-code login. It creates a Markdown document through
Drive's New menu and a task with a body through the Tasks composer. It checks
that a Status change survives opening the list in a fresh browser context.
It also checks
seeded Markdown and task bodies, two editors, cold reopening, workbook cell
edits, Canvas owner edits visible to a reader, owner-only permission reads
and grant revocation. It sets and revokes grants with the direct-access API,
not the Share dialog.

Also run `node services/workspace-documents/tests/editor-logout.mjs` with the
same environment. It signs into the same account twice, logs out one real
Better Auth session, and checks that its existing socket closes and its old
cookie cannot mint another grant. The other browser session remains open and
saves an edit that a fresh browser context can read.

If enabling channel sharing, also run
`node services/workspace-documents/tests/editor-channel-sharing.mjs` with the
same environment. The owner grants Edit and forwards the document from the
unchanged Share dialog. Both members edit the room, then the owner's removal
of the channel grant closes the other member's socket and denies a new token.
Use a document without another grant for the recipient.

Before enabling upstream link defaults, also run
`node services/workspace-documents/tests/editor-link-sharing.mjs` on the
channel-enabled fixture. Set `WORKSPACE_E2E_OWNER_EMAIL` to an enrolled
human with no team and `WORKSPACE_E2E_LINK_ONLY_EMAIL` to a third enrolled
account. Leave `DSS_DEFAULT_DOCUMENT_LINK_SHARE_OFF` unset. The test uses
the actual Share dialog to disable Public Edit, verifies an enrolled
link-only editor loses their room and cold access, and verifies that
someone with an independent channel grant stays able to edit.

Before employee rollout, also exercise these through the installed UI and role:

- Verify that new documents appear in the intended Drive list. Where
  applicable, verify explicit team numbering and folder inheritance, including
  a create denied to a viewer of the parent.
- Force initial seed failure on the disposable stack. Verify the creator
  does not report ready and inspect the database for failed-creation cleanup.
- Test two room replicas and a cold reopen after restarting the room pods.
  Confirm missing rooms and unsupported file formats are not initialized by
  an open. Check no vendor traffic. Use the DSS creation trace and the
  room listener's initialization span to check the same document ID.

To stop the cutover, remove `sync/browser` and restore the previous paired
web and gateway release. Leave MacroDB and its room rows intact. Do not run
old room replicas that cannot read existing spreadsheet and Canvas rooms.
Retire the DSS login and keys separately if decommissioning the writer.

## Native search candidate

The verified DSS `9f762ab` and room service `2abddcd` passed a disposable
public HTTP and WebSocket proof on PostgreSQL 18.7. The room OCI manifest was
`sha256:d8c8609addb5419d61da5c14c9323e160e6b59d236a6c3346c048e9539695ba7`.
Two live fixture sessions used the release gateway to create and share a
workbook, a Canvas and a Markdown note. They saved edits and cold-reopened
each room using the browser's generated Bebop protocol. The test waited
for the room's committed index update after the save ACK. Unified search
found the new literal cell and shape label, not the previous text, hidden row
or decorator payload. Markdown still indexed through Lexical. Revocation
removed each search result immediately, denied a new editor token and closed
the original socket. No Drive bucket, parser or native folder copy was enabled.

This is a transport and worker check, not a browser or OTP run. Keep
`/dss/search` on the [current DSS reader](../../../../../crates/search_service/SELF_HOST_SEARCH.md#stage-and-deploy)
when upgrading all room replicas. The DSS login gets the room ID and head,
not checkpoints, deltas or room writes. Deployment does not scan historical
rooms. An older writer can advance the head without enqueueing it.

### Optional backfill for older spreadsheets and Canvas

Once **all** room writers enqueue native revisions and the head-checking DSS
reader is serving, an operator can enqueue one page on the private MacroDB:

```sh
psql -X -v after_id='' -f infra/k8s/self-host/storage-api/sync/enqueue_native_search_page.sql
```

Use the existing room writer login, never the DSS login. The cursor walks
up to 64 room IDs, including ineligible ones. For each live spreadsheet or
Canvas it queues the current head under the room lock. It does not read room
contents, change documents, overwrite indexed text or reset active leases.
The ordinary worker and the reader's current-grant and revision checks still
apply. This does not index historical revisions, Markdown or Drive files.

The command prints `scanned`, `enqueued` and `next_after_id` after commit.
Repeat with `-v after_id='<last cursor>'`; stop when `scanned` is less than
64, **not** when `enqueued` is zero. Pace pages so the indexer can keep up.
On lock contention or any error the page rolls back. Retry the same cursor;
never skip a busy room. Replaying a committed page is safe. A restored
document skipped while in Trash can be picked up in a later pass or on edit.

`python3 infra/k8s/self-host/storage-api/sync/test_native_search_backfill.py`
checks sparse pages, lock contention, replay and lease preservation on a
temporary socket-only database. Set `PG_BINDIR` to test another PostgreSQL
version. On PostgreSQL 14 and 18, with 10 million document keys, 1.1 million
rooms and 100,000 projections, the measured custom and generic plans read
at most 64 room keys and made at most 64 document primary-key lookups per
invocation. No whole-table search or room payload scan is needed.
