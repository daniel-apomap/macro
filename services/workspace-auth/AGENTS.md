# Workspace authentication

Better Auth owns browser OTPs and revocable sessions in the self-host profile.
The internal Macro access cookie is a short-lived projection of that session,
not a second way to authenticate.

- `auth.mjs` allows specific browser routes. Never expose Better Auth's entire
  handler, return its session token to JavaScript, trust forwarded identity
  headers, or accept public sign-up. Keep the legacy hosted provider untouched.
- `access-session.mjs` binds each workspace access JWT to the exact Better
  Auth session row. Keep its verifier off the public gateway and recheck
  both databases without caching a successful result. Only the read verifier
  accepts same-origin Fetch Metadata in place of an absent `Origin`.
- `smtp.mjs` accepts implicit TLS or mandatory STARTTLS. Never allow a relay
  URL to override certificate verification or fall back to plaintext.
- `profile.mjs` binds the enrolled UUID and the current verified primary
  address to an existing human MacroDB profile. Email alone is not a binding.
- `settings.mjs` allowlists same-origin browser settings. Use the current
  Better Auth session and MacroDB binding, not the Macro access token.
  `account.mjs` scopes directory fields to the caller and current teammates.
  Only a complete profile-picture reservation with the same verified owner
  UUID can be published. Never promote a general static upload.
  `team.mjs` resolves team authority from live membership and owner rows.
- Team removal uses `workspace_auth.remove_team_member`, not a roster table
  `DELETE` grant. Keep revocation and the seat change in the same transaction.
  Team removal is not workspace offboarding.
- `team-bootstrap.mjs` starts only the first unbilled team for a privately
  designated UUID. The existing browser session guard and the restricted
  MacroDB function both check the current binding. Any team permanently closes
  creation; keep the singleton after disabling retries or deleting the team.
- `invitations.mjs` uses existing MacroDB team invites and the verified TLS
  relay. Keep enrollment separate and don't add a membership unless the
  current verified recipient accepts. The web client's legacy GET accept
  route requires same-origin Fetch Metadata, not navigations or embeds. Auto-join
  runs the real participant trigger; do not grant the settings writer access
  to `comms_channel_agents`.
- Store CRM access on the invitation until acceptance, then set it on the new
  membership atomically; owners and admins retain access regardless of the bit.
- Keep employee creation separate from invitations: authorize the live admin,
  create a new primary identity only, and use the exact subject to retry login
  enrollment. Never return employee app passwords or grant an operator DB login
  to the HTTP server. Only send credentials over TLS to the fixed provider hosts.
- `features.mjs` stores workspace values for the web flags listed in
  `feature-flags.json`, the one catalog the web app's Settings → Features
  page also imports. Add a key only after the checks in the
  [self-hosted web guide](../../docs/agent-guide/self-hosted.md#workspace-feature-flags);
  the Dockerfile copies the file. Only the settings writer can reach
  `workspace_auth.feature_flags`, for reads too. The optional DSS CRM merge
  reader sees one boolean through `workspace_crm.merge_gate`, not this schema.
  Entries with a `profile` are offered and accepted only for installed profiles.
- `ai-models.mjs` stores the workspace-wide chat model policy for ids in
  `ai-models.json`, the one catalog the web app's Settings → AI models page
  also imports; the Dockerfile copies the file. Here only the settings writer
  can reach `workspace_ai.model_policy`, for reads too. The chat agent service
  reads and enforces the same row through its own login.
- `main.mjs` is the Kubernetes entrypoint and the operator CLI. Offboarding
  commits the MacroDB block before deleting the login and sessions. Never
  supply the operator connection to the serving pods. Follow [README.md](README.md)
  and `grants.sql` for the separate MacroDB reader and settings writer.
- Run `npm ci` in this directory with Node 24.22.3 or later. Run `npm test`
  with `TEST_DATABASE_URL` set to a disposable local PostgreSQL database.
  Bootstrap tests also require `psql` on `PATH` and a test admin that can
  create databases and login roles (`CREATEDB`, `CREATEROLE`).
