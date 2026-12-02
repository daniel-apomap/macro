# Integrated Home search and Home and Drive live feeds

Run this check on a disposable stack only. It uses gateway HTTP and
`graphql-transport-ws`, two open authenticated sockets, upstream DSS,
Kafka, and PostgreSQL. It does not build or change any service. It creates
and renames folders through the gateway and uses fixture SQL to set grants,
memberships, and notifications. It does not test the sharing UI or routes. The
fixture uses the read and write verifiers in the release's `workspace-auth`
module with synthetic live sessions. It does not exercise OTP or a browser.

## Result on `9f762ab`

The [verified DSS candidate](../channel-find/README.md#disposable-role-and-http-check)
passed on PostgreSQL 18.7 with the same 938 MacroDB migrations as the
`1aa951b` serving release. Both pools used the restricted DSS login.
The [browser-shaped Home Signal request](../../../../../crates/search_service/fixtures/home_signal_request.json)
passed its notification filters, paging and cursor replay after direct,
channel and team revocation. `check_home_live.py --expire-session` also
passed once Kafka assigned `macro.projects` to `activity-materializer` and
`soup-realtime`. The two live feeds kept the control and dropped revoked
updates. The old session's socket closed with 4403 and a new upgrade got 401.

The same candidate passed immediate-child Drive paging and inherited grant
revocation with the old cursor, My Tasks assignment removal, company paging
and revoked CRM access, and
[`check_favorites.py`](../data-workflows/check_favorites.py). These checks did
not use a room writer, Drive bucket, parser or employee data.

On the candidate, removing only `SELECT (document_id, head)` on
`workspace_sync.rooms` caused a 500 on an eligible Markdown content search.
Restoring those two column grants restored the read with no room payload
access. Apply the [search grant delta](../../../../../crates/search_service/self_host_search_grants.sql)
before the DSS image change, even if leaving the room image and Drive options
unchanged. Keep the unified route on DSS.

## Result on `54588e3`

The verified DSS image from `54588e3` passed the full fixture with
`DSS_FRESH_ACCESS_MEMBERSHIPS=true` on an isolated PostgreSQL 18, Kafka and
Redis stack. After the membership transaction committed, the same session
was denied on the first access-level read for all three revoked folders:
direct, channel and team. Neither feed delivered the subsequent edits to
those folders; both delivered the still-shared control. The filtered Home
search, cursor replay and live-session expiry checks also passed. These
were HTTP and WebSocket clients, not browser or employee sessions.

## Baseline on `3488fa1`

Tested `workspace-storage-3488fa1d6c048889ef2a1f8c39c87b48087f394f-linux-amd64.oci.tar`
after verifying the archive checksum. The services ran in a network
namespace with only loopback. Both DSS pools used the same fresh, non-owner
login on PostgreSQL 18. All 936 MacroDB migrations were applied. Kafka 3.9.1
and Redis 7 were local.

| Check | Result |
| --- | --- |
| `POST /dss/search` using the exact Home Signal shape | Passed with `self_host_search_grants.sql`. Without the search profile, the runtime login returned 500 on the agent-session metadata branch. The fixture checks folder names, the seen-only filter, exclusion of an inaccessible notified folder, cursor paging, and exclusion on reuse of a cursor after revocation. |
| `WorkFeedUpdates` and `SoupUpdates` | Both carried actual folder creation and rename for the owner. Both carried an update to each directly, channel and team-shared folder for the member. |
| Revocation with the original subscriptions still open | Both feeds kept delivering the still-shared control. Neither delivered any of the renamed revoked folders during the check. Search, DriveFolders and WorkFeed also omitted these folders on new HTTP requests. The test does not require already delivered content to be purged from a browser cache. |
| Immediate `GET /dss/projects/{id}/access_level` | **Failed.** The direct grant was refused. The channel and team checks still returned 200 immediately after their membership rows changed. `3488fa1` caches membership source IDs for ten seconds. Do not count this revision as qualified for immediate membership revocation. |
| Expired live auth session, original JWT | DSS closed the same open socket with 4403 and a replacement upgrade was refused with 401. This was live session expiry, not an OTP, logout or offboarding run. |

The fixture exits nonzero on the immediate access-level failure even when
the other checks pass. `3488fa1` predates the fresh membership setting.

## Reproduce

Use the **same Git snapshot as the binary** for routes, auth and grants.
The ports below are local to a disposable network namespace. Run the
services and the client inside it. Use an absolute private scratch
directory for `$FIXTURE`. Do not import hosted integration keys.
The [Drive processing fixture](../drive-files/processing/README.md#disposable-checks)
reuses these auth fixtures and adds the parser, object store and Drive routes.

1. Prepare an empty PostgreSQL `feature_macro` database and an empty
   `feature_auth` database in the disposable cluster. Use PostgreSQL 18
   with the repository's extensions and `max_locks_per_transaction=8192`.
   Export `PGSOCKET` (an absolute Unix socket directory) and `PGPORT`.
   Run the migration and seed commands as its administrator:

   ```sh
   revision=54588e3adcdb3e772329a07cacf5889826e02fd3
   component=infra/k8s/self-host/storage-api
   qualification="$component/qualification"
   git archive "$revision" crates/macro_db_client/migrations | tar -xf - -C "$FIXTURE"
   sqlx migrate run --source "$FIXTURE/crates/macro_db_client/migrations" \
     --database-url "postgresql:///feature_macro?host=$PGSOCKET&port=$PGPORT"
   psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -v ON_ERROR_STOP=1 \
     -c 'CREATE ROLE integrated_home LOGIN NOINHERIT;' \
     -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC;' \
     -f "$component/data-workflows/fixture-users.sql" \
     -f "$component/data-workflows/fixture-channel.sql" \
     -f "$qualification/fixture-sessions.sql"
   for grants in "$component/runtime/grants.sql" "$component/data-workflows/grants.sql" \
     crates/search_service/self_host_search_grants.sql; do
     git show "$revision:$grants" |
       psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -v storage_role=integrated_home
   done
   psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -U integrated_home \
     -v auth_database=feature_auth -f "$component/data-workflows/check_grants.sql"
   ```

2. Start the disposable nodes. Provide `macro.projects`, `macro.activity`,
   `macro.soup` and `macro.notifications` on the private Kafka broker before
   DSS starts. Make sure the activity and Soup consumers have joined their
   `macro.projects` partition before running the check; HTTP health alone
   does not show that the consumers can receive a just-published event.
   Use `storage.yaml` from the release for the rest of the DSS
   config, including the local secrets directory and disabled provider
   egress. For this fixture set `ISSUER=https://workspace.example.test`,
   `AUDIENCE=workspace-fixture`, `PORT=15980`,
   `DSS_WORKSPACE_GRAPHQL_SESSION_CHECK_URL=http://127.0.0.1:15981/_workspace/session/check`,
   `DSS_SEARCH_BACKEND=postgres`, `DSS_FRESH_ACCESS_MEMBERSHIPS=true`, and both DSS DSNs to the dedicated
   `integrated_home` login. The local broker is `127.0.0.1:15593`
   and Redis is `redis://127.0.0.1:15679`. DSS's `JWT_SECRET_KEY` file is a randomly
   generated test-only secret; point `DSS_JWT_SECRET_FILE` at the same file
   for the auth fixture. Use `ENVIRONMENT=prod`, not local auth.

   The verified OCI archive can be unpacked locally and run using its
   loader, without compiling DSS. With its layers extracted to `$ROOTFS`:

   ```sh
   "$ROOTFS/lib64/ld-linux-x86-64.so.2" \
     --library-path "$ROOTFS/lib/x86_64-linux-gnu" "$ROOTFS/usr/local/bin/workspace-storage"
   ```

3. Prepare the release snapshot and the fixture dependencies. Install the
   dependencies before entering the network namespace.

   ```sh
   mkdir "$FIXTURE/release"
   git archive "$revision" infra/k8s/self-host services/workspace-auth \
     | tar -xf - -C "$FIXTURE/release"
   git show "$revision:crates/search_service/fixtures/home_signal_request.json" \
     > "$FIXTURE/home_signal_request.json"
   auth="$FIXTURE/release/services/workspace-auth"
   cp "$qualification/session-fixture.mjs" "$auth/session-fixture.mjs"
   ( \cd "$auth" && bun install --production --ignore-scripts --frozen-lockfile )
   python3 -m venv "$FIXTURE/venv"
   "$FIXTURE/venv/bin/python" -m pip install 'websockets==15.0.1'
   ```

4. Start the gateway and auth fixture inside the network namespace. The
   snippets remain unchanged apart from listener locations, upstream
   addresses and include paths. Export `DSS_JWT_SECRET_FILE`, `PGSOCKET`
   and `PGPORT` in the auth server and client terminals.

   ```sh
   python3 "$qualification/prepare_gateway.py" "$FIXTURE/release" "$FIXTURE/gateway"
   nginx -t -p "$FIXTURE/gateway" -c "$FIXTURE/gateway/nginx.conf"
   nginx -p "$FIXTURE/gateway" -c "$FIXTURE/gateway/nginx.conf"
   bun "$auth/session-fixture.mjs"
   ```

5. Run the check from another terminal in the same network namespace.
   Supply cookies over a pipe, not in shell arguments, files in the
   checkout or logs. The fixture restores the test membership and auth
   session for repeat runs and leaves synthetic folder rows behind.

   ```sh
   bun "$auth/session-fixture.mjs" cookies |
     "$FIXTURE/venv/bin/python" "$qualification/check_home_live.py" \
       15982 "$PGSOCKET" "$PGPORT" "$FIXTURE/home_signal_request.json" --expire-session
   ```

For folder route qualification, prepare the gateway with `--route-all`,
run DSS under the route-all runtime login, and also pass `--project-routes`
to `check_home_live.py`. It checks GET/HEAD, denial after grant removal,
owner-only recursive trash, and that filed forms and databases return to
the root while document room data remains intact.
