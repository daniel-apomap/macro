# Optional Tasks and workspace Features

This component admits the existing DSS APIs used by five workspace
switches. It does not activate a switch. Add it after `storage-api/sync`,
`storage-api/sync/browser`, `storage-api/tasks-projects`,
`storage-api/data-workflows` and `storage-api/route-all`. Apply the base
grants for those components, then [`grants.sql`](grants.sql) as the
MacroDB owner with `-v storage_role=<DSS login>`. Use the same restricted
login in both DSS pools. Install and qualify the matched web, auth and
DSS releases together.

| Switch | Uses |
| --- | --- |
| Start dates | The canonical DSS `POST /dss/documents/create_task`, initiative creation and GraphQL property edits. The legacy room task creator is not a substitute. Start Date already has a system property definition; no new grant or migration. |
| Task templates | Exact list, get, create, update and revisioned delete pairs on `/dss/task_templates`. Team templates use current membership; the role cannot update template ownership or attribution. |
| Colors and icons | Exact `PUT …/appearance` for Markdown notes and snippets, initiatives, saved views, Forms and Databases. Routine writers belong to a different service and are not exposed by this profile. |
| Activity feed | The existing checked `MyActivity` and `MyActivityOverview` GraphQL queries. `activity_events` payload read only; no operator query or activity history rewrite. Kafka still delivers producer events. |
| Team tag sharing | Checked GraphQL tag-set provisioning, option creation, promotion and collision merge. No tag REST write is opened. |

`WORKSPACE_FEATURES_TASKS=true` lists these switches in Settings after the
auth update. Unset keeps them unavailable even if a historical value exists.
Qualify the overlay before making it available to employees. The browser
keeps the switches off if the profile response is unavailable; the service's
authorization still applies, regardless of UI switches.

On the disposable combined release run
[`check_task_features.py`](../../data-workflows/check_task_features.py) with
the [data-workflow fixture arguments](../../data-workflows/README.md#disposable-checks).
Use fresh synthetic accounts. In the packaged web client also check adding
the date to a template and using it to create a task, live Activity updates,
and saving/reopening an icon and color on a Markdown note, Form, Database,
project and saved view. Repeat with a viewer who cannot edit. After removing
a teammate, their old login must lose access to the team template and team
tags. Reload Settings on desktop and phone after turning a switch off.

Removing the profile closes the exact opt-in routes and hides the switches,
but preserves saved values and data. Shared GraphQL handlers remain available
with their normal authorization; retire the extra ACLs separately.
