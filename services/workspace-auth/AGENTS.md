# Workspace authentication

Better Auth owns browser OTPs and revocable sessions in the self-host profile.
The internal Macro access cookie is a short-lived projection of that session,
not a second way to authenticate.

- `auth.mjs` allows specific browser routes. Never expose Better Auth's entire
  handler, return its session token to JavaScript, trust forwarded identity
  headers, or accept public sign-up. Keep the legacy hosted provider untouched.
- `smtp.mjs` accepts implicit TLS or mandatory STARTTLS. Never allow a relay
  URL to override certificate verification or fall back to plaintext.
- `profile.sql` binds an operator-enrolled UUID and the current verified primary
  address to an existing human MacroDB profile. Email alone is not a binding.
- `main.mjs` is the Kubernetes entrypoint and the operator CLI. Offboarding
  commits the MacroDB block before deleting the login and sessions. Never
  supply the operator connection to the serving pods; they only read MacroDB.
- Run `npm ci` in this directory with Node 24. Run `npm test` with
  `TEST_DATABASE_URL` set to a disposable local PostgreSQL database in which
  the test role can create schemas.
