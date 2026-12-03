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

### Storage image required

DSS `9f762ab` asks for Database rows even on an initiative-only load.
PostgreSQL checks `database_entities.trashed_at` even when that branch
matches no rows, so the restricted login cannot hydrate the initiative.
The [GraphQL loader](../../../../../crates/graphql_soup/src/loaders.rs)
now omits that branch when the batch names no Database rows. Build DSS
with this fix rather than granting more Database access to the old image.
The signed-in checks above must use the rebuilt image and the narrow login.
