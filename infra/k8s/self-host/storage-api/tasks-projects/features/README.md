# Optional Tasks and workspace Features

Admits the DSS APIs behind five workspace switches without activating any.
Add it after `storage-api/data-workflows` and `storage-api/route-all`, with
matched web, auth and DSS releases.

| Switch | Uses |
| --- | --- |
| Start dates | Canonical task creation, initiative creation and GraphQL property edits. |
| Task templates | Exact list, get, create, update and revisioned delete pairs on `/dss/task_templates`. |
| Colors and icons | Exact `PUT …/appearance` for documents, initiatives, saved views, Forms and Databases. |
| Activity feed | The checked `MyActivity` and `MyActivityOverview` GraphQL queries. |
| Team tag sharing | Checked GraphQL tag-set operations; no tag REST write. |

The component sets `WORKSPACE_FEATURES_TASKS=true`, which lists these
switches in Settings. The browser keeps them off if the profile response is
unavailable; DSS authorization applies regardless. Removing the component
closes its routes and hides the switches but keeps saved values.
