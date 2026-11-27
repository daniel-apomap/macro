# Workspace Auth settings

This service implements a subset of the existing Macro web auth contract. The
browser uses the same-origin `/auth` routes. The service checks the live Better
Auth cookie against its session database, then checks the current verified
primary account binding and block list in MacroDB. Macro access JWTs and API
tokens cannot authorize these routes. Better Auth enrollment and offboarding
remain operator commands. This service is for a dedicated self-host MacroDB,
not a database shared with the hosted auth service.

## Supported routes

| Route | Behavior |
| --- | --- |
| `GET` / `PUT /auth/user/name` | Read the caller's first and last name. `PUT` accepts `first_name` and/or `last_name` as query parameters; omitted fields are unchanged. |
| `GET` / `PUT /auth/user/language` | Use `{"language":"fr"}`, for example, or `{"language":null}` to follow the team or browser. |
| `PATCH /auth/user/tutorial`, `PATCH /auth/user/ai_consent` | Update the caller's `tutorialComplete` or `aiDataConsent` boolean. |
| `POST /auth/user/get_names`, `POST /auth/user/get_names_with_email`, `POST /auth/user/profile_pictures` | Return only the caller's and their current team's verified, unblocked primary human profiles. There is no global directory or email-contact lookup. Picture reads allow only existing same-origin `/static-file/file/` references. |
| `GET /auth/permissions`, `GET /auth/permissions/me` | Read the permission catalog and the caller's assigned permissions, respectively. |
| `GET /auth/team`, `GET /auth/team/user` | Return the caller's current team and roster, or their team list. No team returns 204 or `[]`, respectively. The team roster contains the existing membership IDs, roles, seat plans and effective CRM access. It does not read billing schedules. |
| `PATCH /auth/team` | Owners change name, slug and roles (`member` or `admin` only). Owners and admins change team language and the link default (`TEAM` or `null`). Role batches are atomic, can only target current eligible human teammates and cannot change ownership. |

These routes reject browser writes without the configured `Origin`. Team
authorization comes from current `team_user` and `team.owner_id` rows, not
from permission IDs or client claims. Contradictory membership is rejected.
Directory batches are limited to 200 IDs and roster reads to 500 members.

## Database access

Keep `BETTER_AUTH_DATABASE_URL` in its own database. In MacroDB, keep
`MACRO_PROFILE_DATABASE_URL` on the dedicated read-only role. For writes, set
`MACRO_SETTINGS_DATABASE_URL` on the server to a different dedicated runtime
role. Both connection strings must verify the server hostname against the
trusted CA (`sslmode=verify-full`). Without the writer URL, reads and login
still work and settings writes return 503.

After applying the normal MacroDB migrations, use a MacroDB owner connection
to run [grants.sql](grants.sql) with `psql -X -v profile_role=workspace_profile
-v settings_role=workspace_settings -f grants.sql`. Create the roles and
provide their credentials separately. Neither role should own objects, inherit
an operator role or have schema creation privileges. The script grants only
the required columns and does not undo inherited or pre-existing grants.
Never supply `MACRO_OPERATOR_DATABASE_URL` to the server. Keep the Better Auth
migration and offboarding credentials in operator jobs.

`WORKSPACE_OTLP_TRACES_URL` optionally enables export to an explicitly chosen
collector. Pass the complete trace endpoint URL. Requests adopt `traceparent`
and `tracestate` and record the route template, phase timings, and opaque
subject and team IDs. Do not add query strings, user IDs containing email,
credentials or message bodies to traces.

## Not supported

Profile picture upload or writes, public link defaults, CRM preference writes,
hosted status and OAuth, native/SDK authentication and billing are not
implemented. Team creation, member removal, team deletion, invitations,
domain auto-join and billing workflows are not supported.
