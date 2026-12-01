# Private Tasks and Projects candidate

Keep this component and its grant delta off in release overlays. The shared
Tasks and Projects UI stays in place. **New project** creates an initiative,
not a Drive folder.

## Browser requests

| UI action | Existing request |
| --- | --- |
| List and reopen projects | `ProjectSoup` and `Initiative` on `POST /dss/items/soup/graphql`. The deep link reads `user.visibleInitiative`. |
| Create, share and revoke a project | `CreateInitiative` and `UpdateInitiative` on the same checked GraphQL route. Team, collaborator and channel grants use the upstream initiative authorization. |
| Save, reopen and share a Tasks or Projects view | `SavedViews`, `SavedView`, `CreateSavedView` and `UpdateSavedView` on the same GraphQL route. Sharing the definition does not share matching tasks or projects. |
| List and create tasks | The existing `Soup` and `GroupSoup` GraphQL queries and the native editor's `POST /dss/documents/create_task`. |
| Load property choices | `GET /dss/properties/definitions?scope=system&include_options=true` for the project composer and Tasks views. The property editors use `scope=all&include_options=true`; the task composer adds `&for_entity_type=TASK`. Tag sets use `GET /dss/properties/tags`. The [native editor component](../sync/README.md#public-boundary) already routes `GET /dss/properties/definitions/{uuid}/options`. |

The component adds only the exact catalog GETs listed above, except for the
option-by-ID read already routed by the native editor. It uses the live read
verifier and forwards the checked cookie. Catalog responses are private
and not cacheable. No property REST writes, initiative REST API, saved-view
REST API, or description socket is added by the base profile.
The Share dialog also uses `/auth/team` and the existing private Chat routes
for channel selection and forwarding. Project discussion and access-request
routes are outside this component.

Project descriptions use the separate
[descriptions profile](descriptions/README.md). Nonempty Markdown on
`CreateInitiative` must seed the room before creating the initiative.
The editor calls `EnsureInitiativeDescriptionSurface` before it asks for a
token or opens a socket. Without the profile, both operations that initialize
a description fail rather than dropping the text or saving a blank room.

The separate [Features profile](features/README.md) supplies the grants and
checked routes for Start Date, task templates, colors and icons, Activity
and team tag sharing. It does not enable them on an existing installation.

## Disposable qualification

Use the meetings-profile gateway, `browser-graphql` and the native editor
browser component in the fixture overlay, then add `tasks-projects`. Use
both DSS pools with the same dedicated `NOINHERIT` non-owner login and
`DSS_FRESH_ACCESS_MEMBERSHIPS=true`. In the disposable MacroDB apply the
[runtime](../runtime/grants.sql), [sync](../sync/grants.sql),
[channel sharing](../sync/channel-sharing-grants.sql) and
[Tasks/Projects](grants.sql) grants to that login. Do not install Database
or Form grants to make this check pass. Use the
[data workflow fixture](../data-workflows/README.md#disposable-checks) for
the synthetic users, private channel, gateway and cookie input.

The DSS candidate is `9f762ab2f4ee3d4307346e5e4ba6df236498231b`, Linux amd64
OCI manifest `sha256:fb84a5a9a388f9b76103f54a2108c33a48ba111d80c7535bf975600c8f6df88b`.
Use a matching packaged web build for browser qualification. A PostgreSQL
check on the source checkout is not qualification of either release image.

```sh
storage=infra/k8s/self-host/storage-api
python3 "$storage/browser-graphql/test_proxy.py"
psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -U "$DSS_ROLE" \
  -v auth_database="$AUTH_DB_NAME" -f "$storage/tasks-projects/check_grants.sql"
python3 "$storage/data-workflows/check_tasks_projects.py" \
  "$GATEWAY_PORT" "$PGSOCKET" "$PGPORT" < "$FIXTURE_COOKIE_FILE"
```

The first check uses Nginx and fixture upstreams. The second checks the
effective login privileges. The signed-in service check uses the web
GraphQL documents for initiatives and saved views. It verifies cold reopen
with a non-default status, independent team, collaborator and channel
grant/revoke on list and detail, and denial for a nonmember. For each view
kind it checks definition access and matching-item access separately. A
seeded task and its direct grant isolate the latter check from room setup.
The fixture above tests the base profile with descriptions off. With them on,
run `check_project_descriptions.py` as described in the profile. Neither
script drives the browser. In the packaged browser, repeat the
core create, cold reopen, share and revoke paths in separate user contexts.

### Storage image required

DSS `9f762ab` asks for Database rows even on an initiative-only load.
PostgreSQL checks `database_entities.trashed_at` even when that branch
matches no rows, so the restricted login cannot hydrate the initiative.
The [GraphQL loader](../../../../../crates/graphql_soup/src/loaders.rs)
now omits that branch when the batch names no Database rows. Build DSS
with this fix rather than granting more Database access to the old image.
The signed-in checks above must use the rebuilt image and the narrow login.
