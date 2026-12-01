# Private form layout authoring

This opt-in adds collaborative authoring to the existing Forms builder. The
browser still uses the original layout, share and respondent screens. DSS
initializes the draft and publishes its latest valid revision. A respondent
never receives an unpublished draft, even on a public-link form.

## Configure

1. Apply MacroDB migration `20261128124438_workspace_form_rooms.sql` as the
   schema owner. It adds a table to `workspace_sync` and changes no existing
   rows. Back up that table with `collab_surfaces` and `forms`. There is no
   backfill or hosted import. A form already using a draft in another sync
   service needs an explicit migration of that draft before cutover. The
   room service refuses to initialize it from a stale published layout.
2. Use the `MODE=selfhost` web build and the
   [base data-workflows prerequisites](../README.md#installation-prerequisites).
   Include `storage-api/sync` for private DSS-to-room traffic on port 8081
   and `storage-api/data-workflows` for the authenticated Forms HTTP API.
   Add `data-workflows/form-sharing` for channel sharing in the builder.
   Keep the private sync service key and document permission signer matched
   with DSS, as in the [sync installation guide](../../sync/README.md).
   Forms use the existing direct socket route. `sync/browser` and its native
   document creation grants are not required for Forms.
3. Apply [`grants.sql`](grants.sql) as the schema owner after
   [`data-workflows/grants.sql`](../grants.sql) and
   [`web/documents-grants.sql`](../../../web/documents-grants.sql):

   ```sh
   psql -X -v storage_role=YOUR_DSS_LOGIN -v documents_role=YOUR_ROOM_LOGIN \
     -f infra/k8s/self-host/storage-api/data-workflows/form-layout/grants.sql
   ```

   Use the separate non-owner runtime roles. DSS can update the metadata and
   project the layout, but cannot read or write the room table. The room role
   locks the form binding and writes the draft, but cannot publish a layout.
4. Upgrade every `workspace-documents` replica and enable
   `WORKSPACE_FORM_ROOMS_ENABLED=true` on each API container before opening
   the gateway routes. The `data-workflows/form-layout` component sets the
   environment variable and adds the layout management paths. `storage-api/sync`
   owns the shared surface token location; there must be exactly one rule
   even when project descriptions are installed too. Stage the rollout
   so there are no old sockets or replicas when authoring first opens.
   Render the combined overlay with `kubectl kustomize` before applying it.

## Request boundaries

- `POST /dss/forms/{id}/collaboration` and `PUT /dss/forms/{id}/layout` use
  the base data-workflows session and Origin gate. DSS still requires Form
  Edit and applies the existing layout publication rules.
- `POST /dss/collab_surfaces/{id}/token` uses that same live session gate. The
  room service mints a browser grant bound to that exact Better Auth session
  and the **surface** room kind. It requires Form Edit and a ready private room
  whose live parent is the form with the same ID. Project descriptions only
  work with their own opt-in.
- The original `/sync/document/{id}/connect` browser URL accepts the typed
  surface grant and checks the same live session and current Form Edit.
  Neither a document token nor a View or Comment grant can connect to a
  draft. On an open socket the server rechecks on framed messages and
  broadcasts, and checks the original cookie every 10 seconds while idle.
  Logout affects only that session. A failed check closes the socket.
- DSS's legacy `/document/{id}/state?shallow=true` and `/document/{id}/update`
  wire calls are private and require the service key and a signed server
  grant for that form. The URL does not imply a `Document` row. Both HTTP
  CAS and browser deltas use the same lock and durable snapshot. A stale
  CAS returns 409; an already applied delta is an idempotent success.
  No HTTP state or management route is exposed to browsers.

The room stores a full Loro snapshot capped at 4 MiB and rewrites it for
each changed batch. The private GET can return a shallow snapshot at the
same revision to DSS. This component does not add document agent editing,
generic surface hosting, an isolated `/surface` listener, or public guest
access. Removing the gateway fragment stops authoring entry points. Do not
disable the room backend while serving enabled forms: DSS uses it to
refresh the respondent projection too.

## Qualify on a disposable stack

1. Set `DATABASE_URL` to a disposable PostgreSQL database the test runner
   can use to create and migrate test databases, then run:

   ```sh
   cargo test -p workspace_documents --locked internal_sync::test
   ```

   The form fixture uses two room replicas and the upstream sync HTTP client.
   It checks one-shot initialization, cross-replica editing, stale and
   duplicate HTTP writes, stale-token revocation and denial at other routes.
2. With a disposable combined gateway, DSS and room release, run
   `python3 infra/k8s/self-host/storage-api/data-workflows/check_form_layout.py`
   with the arguments for [`check_workflows.py`](../README.md#disposable-checks).
   Apply `fixture-channel.sql` as for the form-sharing fixture. This checks
   DSS initialization, replacement, respondent publication and the scoped
   token endpoint using the two runtime roles.
3. On the same disposable release with denied egress, enroll two test users
   and put them in a fixture channel owned by the first user. Set
   `WORKSPACE_E2E_ORIGIN` to its HTTPS origin, `WORKSPACE_E2E_MAILPIT` to the
   test inbox URL, `WORKSPACE_E2E_OWNER_EMAIL` and `WORKSPACE_E2E_EDITOR_EMAIL`
   to the two test accounts, and `WORKSPACE_E2E_FORM_CHANNEL_ID` to that
   channel's UUID. With the workspace's Playwright dependencies and Chromium
   installed (or `CHROMIUM_PATH` set), run from the repository root:

   ```sh
   node infra/k8s/self-host/storage-api/data-workflows/form-layout/check-browser.mjs
   ```

   If the disposable HTTPS endpoint uses an untrusted certificate, set
   `WORKSPACE_E2E_DISPOSABLE_CA=true`. The check signs in with email codes,
   creates a fresh form, and changes different section fields in two open
   **Build** tabs. Both edits must reach the other editor and survive a cold
   reopen. Replacing the channel's Edit grant with View in one request must
   close the editor's socket and deny new draft access while keeping the
   published respondent view readable. The browser must not contact another
   origin. This check uses the channel-sharing API; it does not qualify the
   Share dialog itself.
