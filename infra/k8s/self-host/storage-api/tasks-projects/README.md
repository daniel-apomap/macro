# Private Tasks and Projects

The shared Tasks and Projects UI uses upstream DSS through route-all; no
gateway route is specific to it. **New project** creates an initiative, not a
Drive folder. Projects, saved views and tasks use the checked GraphQL POST;
property catalogs (`GET /dss/properties/definitions`, `/dss/properties/tags`)
and native task creation use the route-all default. The Share dialog also
uses `/auth/team` and the private Chat routes.

Two opt-ins add what route-all cannot:

- [`descriptions`](descriptions/README.md): project descriptions in private
  Loro rooms. Without it, creating a project with a description fails rather
  than dropping the text.
- [`features`](features/README.md): the Start Date, task template,
  appearance, Activity and team tag switches.
