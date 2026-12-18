# Workspace Auth settings

This service implements a subset of the existing Macro web auth contract. The
browser uses the same-origin `/auth` routes. The service checks the live Better
Auth cookie against its session database, then checks the current verified
primary account binding and block list in MacroDB. Macro access JWTs and API
tokens cannot authorize these routes. The operator bootstraps the first login
and finishes pending offboarding. This service is for a dedicated self-host MacroDB,
not a database shared with the hosted auth service.

## Workspace roles

The roster reports `member` or `admin`. The technical `owner_id` and its
matching `owner` membership stay in MacroDB for compatibility. They grant
no additional workspace privileges. Before demoting, removing or offboarding
that admin, `workspace_employees.take_ownership` transfers both fields to
the acting admin under the team lock. The transaction rolls the transfer
back if the requested operation fails. Nobody can demote, remove or
offboard themselves, so the last admin cannot be lost through the app.

Apply `20261218114509_workspace_admin_handoff.sql` and rerun `grants.sql`
before updating auth. Do not grant the service direct `team.owner_id` writes.

## Private gateway session check

`GET /_workspace/session/check` is for internal gateway subrequests only. It
does not sit under `/auth`. The gateway must not expose it publicly. Send one
`X-Workspace-Session-Token` header with the exact raw workspace access JWT
selected by the gateway, not an incoming bearer or identity header. Also
forward the viewer's original `Origin`. A missing origin or one different
from `BETTER_AUTH_URL` returns 401. Do not synthesize it at the gateway or use
this check for browser requests that do not send an origin. Send no body or
query string. The verifier ignores `Cookie` and `Authorization`. Downstream
requests must use the same JWT that the subrequest checked.

For read-only HTTP routes, the gateway can use `GET /_workspace/session/check-read`
instead. It checks the same live session and profile. When `Origin` is absent,
it requires browser Fetch Metadata: site `same-origin`, mode `cors` or
`same-origin`, and destination `empty`. Forward the original headers unchanged.
Never select this path from a client header or use it for a write or socket.

The service returns an empty 204 if the signed claims still match the exact
Better Auth session and the current unblocked, verified MacroDB profile. It
returns 401 for missing, invalid, expired or revoked credentials and 503 if
the check cannot reach a dependency. Do not cache the result or log the JWT.
The check does not mint or refresh credentials. A signed `sid` is the
Better Auth session row ID, never its session token. OTP sign-in and refresh
cap the JWT's five-minute lifetime at that row's actual expiry.

Roll out the auth service before turning on this gateway check. Existing
access cookies without `sid` fail the check until the browser refreshes them
using its Better Auth cookie. No Better Auth migration or new database grant
is needed. A result authorizes only its request. The
[workspace GraphQL socket](../../infra/k8s/self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately)
repeats this check with the original `Origin` and JWT while connected.

## Supported routes

| Route | Behavior |
| --- | --- |
| `GET` / `PUT /auth/user/name` | Read the caller's first and last name. `PUT` accepts `first_name` and/or `last_name` as query parameters; omitted fields are unchanged. |
| `GET` / `PUT /auth/user/language` | Use `{"language":"fr"}`, for example, or `{"language":null}` to follow the team or browser. |
| `PATCH /auth/user/tutorial`, `PATCH /auth/user/ai_consent` | Update the caller's `tutorialComplete` or `aiDataConsent` boolean. |
| `POST /auth/user/get_names`, `POST /auth/user/get_names_with_email`, `POST /auth/user/profile_pictures` | Return only the caller's and their current team's verified, unblocked primary human profiles. There is no global directory or email-contact lookup. Picture reads return only active, uploaded files bound to the named profile. |
| `PUT /auth/user/profile_picture?url=` | Set the caller's picture to a complete raster upload reserved for their profile UUID by the [static file component](../../infra/k8s/self-host/static-files/README.md). Only `{origin}/static-file/file/{uuid}` is accepted. An empty `url` removes it. A cached directory URL does not keep the old picture readable by other members. |
| `GET /auth/permissions`, `GET /auth/permissions/me` | Read the permission catalog and the caller's assigned permissions, respectively. |
| `GET /auth/team`, `GET /auth/team/user` | Return the caller's current team and roster, or their team list. No team returns 204 or `[]`, respectively. The team roster contains the existing membership IDs, roles, seat plans and effective CRM access. It does not read billing schedules. |
| `POST /auth/team` | Allow a designated, signed-in operator to create the first team. Accept `{ "name": "Example Team", "allow_domain_join": false }` and return the existing `Team` shape. Domain join stays off even if onboarding submits `true`. |
| `PATCH /auth/team` | Admins change name, slug, roles (`member` or `admin` only), team language and the link default (`TEAM` or `null`). Role batches are atomic and can only target current eligible human teammates. |
| `DELETE /auth/team/remove/{user_id}` | An admin of the caller's unbilled team removes another human teammate. Returns 204 once the membership, seat count, pending invite to that address and team-channel access have changed together. |
| `POST /auth/team/invite`, `GET /auth/team/invites`, `DELETE /auth/team/invite/{id}` | Admins send, list or cancel an invitation for their current team. Send and list accept an optional `team_id` to reject a stale team selection. |
| `GET /auth/team/user/invites`, `GET` / `DELETE /auth/team/join/{id}` | The signed-in invited primary address lists, accepts or declines its own invitations. Accept adds `member` to the team and its auto-join channels, increments the seat count and consumes the invite in one transaction. |
| `POST /auth/workspace/employees`, `POST /auth/workspace/employees/retry-login` | Admins of the caller's current unbilled team create an employee or finish their pending login, then email them an invitation. The 200 body carries `invitation: "sent"` or `"failed"`; a failed invitation never undoes the employee. See [Invitation behavior](#invitation-behavior). |
| `POST /auth/workspace/employees/invitation` | Admins send `{"teamId":"…","email":"…"}` to email a current human teammate their sign-in invitation again. Returns 409 until the employee has a login, 429 within a minute of the last invitation to that employee and 502 if the relay refuses it. |
| `POST /auth/workspace/employees/offboard` | Send `{"teamId":"…","email":"…"}` with the exact primary address. A 200 response has `cleanupPending: false`. A 202 has `cleanupPending: true`: the block and removal committed but an operator must finish cleanup. See [Employee offboarding](#employee-offboarding). |
| `GET` / `PUT /auth/workspace/features` | Any signed-in member reads the workspace's web feature flag values as `{"flags":{"enable-gantt":true}}`; a key without a value is absent. Admins of the caller's current team send `{"flags":{"enable-gantt":false,"enable-recent-view":null}}`, where `null` returns a key to the web build's value. Both answer with all current values. See [Workspace features](#workspace-features). |
| `GET` / `PUT /auth/workspace/ai-models` | Any signed-in member reads the workspace's AI model policy as `{"allowed":["mistral/mistral-5-flash"],"default":"mistral/mistral-5-flash","defaultEfforts":{"mistral/mistral-5-flash":"low"},"routineEfforts":{}}`, or `{"allowed":[],"default":null,"defaultEfforts":{},"routineEfforts":{}}` before anyone has chosen. Admins of the caller's current team replace it by sending the same four fields. Both answer with the current policy. See [AI models](#ai-models). |

These routes reject browser writes without the configured `Origin`. Team
authorization comes from current `team_user` and `team.owner_id` rows, not
from permission IDs or client claims. Contradictory membership is rejected.
Directory batches are limited to 200 IDs and roster reads to 500 members.

## First team bootstrap

This route is disabled until a MacroDB owner explicitly designates one
operator. Use the stable root UUID of the human account already verified and
enrolled for this workspace. Do not choose an email, infer an operator from the
first sign-in, or put the UUID into source control or public deployment config.
After applying the MacroDB migrations and runtime grants, the owner can set
`operator_subject` in a private `psql` session. In that session, set the
`operator_subject` variable to the intended UUID, then run:

```sql
UPDATE workspace_auth.team_bootstrap
SET operator_subject = :'operator_subject'::uuid
WHERE singleton AND NOT closed;
```

If the command reports `UPDATE 0`, bootstrap is closed. The migration closes
it for a database with an existing team. Any subsequent team insert also
closes it, even if that team is later removed.

The designated operator signs in and chooses the intended name in **Settings →
Create a team**, or in onboarding's team step. Submit only the name first if
invitation delivery is not configured. Creation commits the unbilled team and
its one owner membership together. It does not buy a seat, grant premium roles,
open domain joining, create a default channel, or transfer any memberships.
Invitations are separate requests. If delivery fails, the team exists and no
new membership or seat has been added. Find the team in Settings and use the
pending invitations to resend rather than creating another team.

The same operator can retry the same name and receive the same team. A different
name, an already existing team, or a deleted first team does not create a new
team. After confirming creation, the MacroDB owner can disable retries by
clearing `operator_subject`. To close bootstrap before any team exists, set
`closed = TRUE, operator_subject = NULL` on the singleton row. Do not delete
that row or reset `closed`, including when restoring a backup.

## Invitation behavior

**Create employee** is separate from an invitation. A current admin
of the unbilled company team enters a verified work address, names, and CRM
choice. Any admin can create another admin. The guarded database function
creates new identities only; it cannot rebind an existing account or alias.
Membership, seats, auto-join channels, and the provisioning receipt commit in
one MacroDB transaction. Better Auth enrollment uses that exact new subject.
If the identity database is unavailable after commit, repeat the same request
or use **Mail and calendar → Finish workspace login setup** on the roster.
Login still requires the code delivered to the employee's mailbox.

Once the login exists and any connection is saved, creation (or the login
retry that finishes it) emails the employee an invitation through the same
`WORKSPACE_SMTP_URL` relay and TLS rules as sign-in codes. It names the team
and the inviting admin and gives the sign-in page
(`BETTER_AUTH_URL/app/login`), the employee's sign-in address and that they
sign in with a one-time code by email, without a password. The text is German
when the team language is German, or, without a team language, when the
admin's is; otherwise English. A relay failure is reported as
`invitation: "failed"` and leaves the employee, login and membership in
place; the web client then offers **Resend invitation**, which is also in the
employee's roster menu. Each auth pod sends at most one invitation per
employee a minute; with two replicas that is at most two. A failed send does
not count. The limit lives in memory and resets when a pod restarts, so keep
outbound quotas at the relay as well.

New and replacement connections accept only `zoho-eu`. The settings endpoint
still returns a previously saved provider and calendar URL. To switch an
employee to Zoho EU, use **Mail and calendar** with fresh app passwords.
Before applying the Zoho-only egress policies and CalDAV configuration,
confirm no active sync still needs another provider.

Use a paid Zoho EU business mailbox with IMAP enabled. The employee's primary
email is the IMAP/SMTP/CalDAV username. Leave the prefilled calendar host
to let **Verify and save** find
the account's calendar by CalDAV discovery: the only writable event calendar,
else the scheduling default, else Zoho's personal `events/` calendar. If that
is ambiguous, paste the collection URL from Calendar → Settings →
Synchronize → CalDAV.
Supply a mail app password; supply a separate calendar app password if needed.
**Verify and save** checks IMAP INBOX, SMTP authentication and CalDAV calendar
write privileges without changing a provider record. The mailbox must already
exist. This saves an admin-managed connection, not a Google/Outlook OAuth
link.

With the [mail component](../../infra/k8s/self-host/mail/README.md)
installed, set `WORKSPACE_EMAIL_SERVICE_URL` (`http://workspace-email:8080`)
and `INTERNAL_API_KEY` on the auth pods. After each successful save (create or
update) auth asks the email service to create or reconnect the employee's
Mail inbox from the saved row; only the user and team cross that call. If
that step fails the connection stays saved and the dialog says so; saving
again retries. Replacing the password reconnects the same inbox and stops
its previous synchronization. Removing a team member, and `offboard` when
the operator job has the same two settings, asks the email service to
disconnect that employee's inbox (best effort; the email service also
disconnects inboxes without a saved connection on its own).

With the calendar service installed as well, also set
`CALENDAR_SERVICE_INTERNAL_URL` (`http://workspace-calendar:8080`) and
`WORKSPACE_CALENDAR_INTERNAL_API_KEY`; the URL requires the key and the
email service URL. After the inbox step, each save registers the calendar
with `PUT /internal/caldav/accounts/{linkId}` on the inbox's link: the
employee's address as the login, the calendar app password and the resolved
collection URL. The calendar service checks it again, stores it sealed and
synchronizes. A refusal is reported like the calendar check, and saving again
retries. The employee dialog shows the calendar's state from the same
service. Removing the member from the team ends the calendar (forgetting its
password) before the removal commits; if the calendar service cannot be
reached the member stays and the removal can be retried. When the email
service removes the inbox (team removal, `offboard` or its own sweep), the
calendar's data goes with the inbox's link. Before setting the URL, rerun
`grants.sql`: auth reads the inbox link's id from `email_links`. Without the
URL, nothing is sent to a calendar service and the dialog reports no calendar
state.

Supply a random 32-byte key (standard Base64) from the installation's secret
manager via `workspace-employee-credentials/encryption-key` to auth pods only.
Keep that key with the database recovery material, outside Git. Changing it
requires re-encrypting saved connections or having an admin re-enter them.
Without a key, creation without a connection still works; credential writes
fail closed. Enable `auth/employee-connections` in the Cilium overlay for
provider egress. Neither plaintext nor ciphertext is returned to the browser.
Replacing a connection requires fresh secrets. Never paste passwords into
logs, examples, support messages or deployment manifests.

The self-hosted roster invitation accepts an optional boolean `crm_access`
on each address. New invitations default to false. A resend without a choice
keeps the saved choice. Acceptance creates the ordinary membership with that
permission in the same transaction. Existing memberships are not backfilled.
Afterward, admins can patch `member_crm_access` on its own for a
current ordinary human teammate. Admins always have CRM access.
This permission does not change email contribution or independent shares.

- Invitation sends and acceptance work only on existing unbilled teams. The
  service does not grant login, buy a seat or create an account. An operator
  must enroll an invited address separately unless an admin created its
  employee account instead.
  Invitation links open the existing `/app/team-invite` page. The ID is not
  a credential. The recipient's current, matching primary mailbox is required.
- The web client accepts with `GET`. Forward `Sec-Fetch-Site`, `Sec-Fetch-Mode`
  and `Sec-Fetch-Dest` through the gateway. Accept requires a same-origin fetch
  (not a navigation, embed, cross-site request or a client without those
  headers). Writes using `POST`, `PUT`, `PATCH` or `DELETE` require exact
  `Origin` as before.
- Delivery uses the configured verified-TLS SMTP relay. The API reserves a
  pending invitation before calling SMTP so an accepted email has a durable
  invite behind it. A 200 means the relay confirmed every message, not that an
  inbox received it. On failure or possible partial delivery the API returns
  502 and keeps the pending invitations. The MacroDB `last_sent_at` field
  records the attempt, not an inbox receipt. A resend keeps the same ID and
  requires a five-minute cooldown. A later admin can resend an invitation
  issued by a demoted or offboarded admin; until then it cannot be accepted.
- Each request can send up to 10 invitations. Each team can hold up to 100
  pending invitations (including expired invites); cancel old ones or resend
  as needed. Recipients can accept for seven days after the last attempt.
  Enforce outbound mail quotas at the relay as well: the pending cap is not
  a rate limit on new addresses after cancellations.

## Member removal

Use **Settings → Team → Members** and confirm **Remove**. The self-host web
client sends the team ID from the selected member's roster row. A stale team
ID returns 409. The browser needs a live Better Auth session and exact
`Origin`. Removal only applies to unbilled, non-enterprise teams and does not
operate on agent or included seats.

Removal ends access based on that membership and on joined channels attached
to that team, including channels the member joined manually. It preserves
direct shares, personal data and channel memberships outside the team.
It does not block the enrolled account or end its Better Auth sessions. Choose
**Offboard employee** instead to revoke workspace access.

## Employee offboarding

Admins can offboard another admin or an ordinary member.
No self, agent, included seat, alias or other
team is eligible. A base address with a separate plus-address profile needs
operator review because blocking it affects both. Use the operator command
for an employee already removed from the roster.

The settings writer calls `workspace_employees.offboard` under the team lock.
It resolves the verified human subject, uses `workspace_auth.remove_team_member`
for seat, invite, channel and saved connection cleanup, and records the block
and a private retry receipt in the same commit. A failed commit does none of
these. Existing workspace sessions fail their next live check even if the
login database is down. The browser never supplies a UUID for the employee,
sees a receipt or gets operator access.

After commit, auth independently deletes the exact Better Auth login and its
sessions, revokes personal API keys, cancels standalone meeting links and
requests mail and calendar disconnection. Only the receipt-scoped function
can revoke keys or links for the settings writer. Channel links and other
participants are unaffected. A current participant or any failed step leaves
the receipt for `node main.mjs offboard-pending`. If the browser loses the
response, check the roster, block and pending jobs before taking more action.
Do not reassign the address or lift the block during cleanup.

Apply `workspace_employee_offboarding` and `workspace_plus_address_guard`,
then rerun `grants.sql`. Before enabling the UI, provision the
[isolated job](../../infra/k8s/self-host/README.md#members). Run
`offboard-grants.sql` as the MacroDB owner with the same `profile_role` and
`settings_role` variables and a distinct, dedicated `offboard_role`. Neither
the job nor the web login gets direct writes to keys or meetings. The job
cannot create blocks. In the Better Auth DB use a separate login
with schema usage, `SELECT (id,email)` and `DELETE` on `"user"` and the same
search path as auth. The job needs neither the session nor the JWT secret.

The job claims at most ten due rows, starting one minute after the request.
It rechecks the exact blocked binding before repeating operator cleanup.
A crash or failure releases the lease after five minutes. Alert on failed
jobs and old rows in `workspace_employees.pending_offboard`; inspect changed
bindings manually. The job retries mail disconnection, not the direct calendar
request: deleting the mail link also removes the calendar. The mail service
independently sweeps unmanaged or blocked inboxes. Revoke external provider
access separately. The block does not wipe files, messages, downloaded data
or already issued meeting tokens.

## Workspace features

[feature-flags.json](feature-flags.json) lists the web app's remote feature
flags that a self-hosted workspace can switch, with the label and description
**Settings → Team → Features** shows. It is the only catalog: the server
rejects any other key with 400, and the web app imports the same file. A
request applies all its changes or none. Values apply to the whole workspace
and are stored in `workspace_auth.feature_flags` with the admin's
`macro_user` ID. A row for a key the catalog no longer lists stays stored
but is not returned. Keep the table private to the settings writer. The
optional [DSS merge gate](../../infra/k8s/self-host/storage-api/data-workflows/crm-merge/README.md)
can only read one boolean through a view in its own schema.

The self-hosted web build reads these values before it renders and keeps its
own base values if the request fails. Optional profile switches are disabled
unless the response also lists the key in `available`. The Tasks Features
and CRM merge components set their corresponding `WORKSPACE_FEATURES_*`
selectors. Values for a removed profile stay stored but cannot be read or
changed until the profile returns. Changes reach each browser on its next load.
When upgrading, apply the MacroDB migrations and rerun `grants.sql` before
rolling out this image. Until then the routes return 503 and browsers keep
their build values.
Before adding a key, follow the checks in the
[self-hosted web guide](../../docs/agent-guide/self-hosted.md#workspace-feature-flags).

## AI models

[ai-models.json](ai-models.json) lists the chat models a self-hosted workspace
can offer, with the label and description **Settings → AI models** shows. It
is the only catalog: the server rejects any other id with 400, and the web app
imports the same file. The policy applies to the whole workspace, not to one
team. `allowed` lists the models members may use, without duplicates, and
`default` is the one of them that new chats start with. `defaultEfforts` maps
an allowed model to the reasoning effort the Macro agent, chats and members'
own agents on it run at until a chat picks its own, and a model left out runs
at its provider's default. `routineEfforts` does the same for routine runs
and drafts, and a model left out there takes its `defaultEfforts` entry. Each
effort must be one of the model's `efforts` in the catalog. A write replaces
all four fields.
The policy is one row in `workspace_ai.model_policy`, stored with the admin's
`macro_user` ID. Until an admin saves it there is no row, the routes
return no models and the chat agent refuses to run. Responses list models in
catalog order. Stored ids the catalog no longer lists are not returned, a
dropped default reads as `null`, and an effort for a model no longer allowed,
or one the catalog no longer lists for it, is left out.

The chat agent service reads the same row through its own login and enforces
it. Here, only the settings writer can read or write it. When upgrading, apply the MacroDB migrations and
rerun `grants.sql` before rolling out this image. Until then the routes
return 503.

## Database access

Keep `BETTER_AUTH_DATABASE_URL` in its own database. In MacroDB, keep
`MACRO_PROFILE_DATABASE_URL` on the dedicated read-only role. The server also
requires `MACRO_SETTINGS_DATABASE_URL`, on a different dedicated runtime role,
for writes. Both connection strings must verify the server hostname against
the trusted CA (`sslmode=verify-full`).

After applying the normal MacroDB migrations, use a MacroDB owner connection
to run [grants.sql](grants.sql) with `psql -X -v profile_role=workspace_profile
-v settings_role=workspace_settings -f grants.sql`. Create the roles and
provide their credentials separately. Neither role should own objects, inherit
an operator role or have schema creation privileges. The script grants only
the required columns and does not undo inherited or pre-existing grants.
The writer gets narrowly scoped `EXECUTE` on the removal function, not `DELETE`
on `team_user`. It also reads and writes `workspace_auth.feature_flags` and
`workspace_ai.model_policy`; the reader has no access to either schema. For
employee calendars the writer reads the id and link-selection columns of
`email_links`, not their mail. The chat
agent service's login gets `USAGE` on `workspace_ai` and `SELECT` on that
table from the agent component's own grants. That is expected and does not
affect the provisioning checks below. Only the settings service
authenticates the caller's session; the removal function rechecks that binding and team authority against current rows.
Provisioning fails if either runtime role can delete or
truncate `team_user`, if a named or PUBLIC grant exposes the private schema,
receipt or functions, or if another login with database access can inherit or
assume the writer role. The migrations also reject unexpected default grants.
Remove the unsafe grant or membership, and narrow the underlying default
privileges before retrying. Do not designate an operator until provisioning
passes.
Never supply `MACRO_OPERATOR_DATABASE_URL` to the server. Keep the Better Auth
migration and offboarding credentials in operator jobs.
The manual [offboarding job](../../infra/k8s/self-host/README.md#members)
uses a different login. It needs `INSERT` on `"BlockedEmail"` to create a block, and
`SELECT` on `"User"`, `macro_user` (to reject linked addresses), `calls` and
`call_participants`, `SELECT` and `UPDATE (cancelled_at)`
on `call_meetings`, and `SELECT` and `DELETE` on `"UserApiKey"`. The block is
committed first. Mail disconnect runs independently of the other revocations.
The command can be repeated after a database or LiveKit error.
Only the job receives the room administration credentials. Team removal is
not offboarding and does not invalidate all of a person's credentials.

## Not supported

The SDK profile picture upload route, public link defaults,
hosted status and OAuth, native/SDK authentication and billing are not
implemented. Additional team creation, team deletion, agent invitations,
domain auto-join, member invites, reusable invite links and automatic invite
reminders are not supported. The service does not emit hosted team events or
run hosted billing, email, CRM or directory jobs.
