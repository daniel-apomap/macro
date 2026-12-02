# Private in-channel Find

Add this component after `storage-api` and `storage-api/browser-graphql`.
It selects `DSS_SEARCH_BACKEND=postgres_with_channel_find` and adds exactly
`POST /dss/search/channel` to the session-checked gateway. No new secret,
provider, network path, or schema migration is specific to Find. Use the
[search grants](../../../../../crates/search_service/self_host_search_grants.sql)
from the DSS release for both pools. The newer unified reader requires
`SELECT (document_id, head)` on `workspace_sync.rooms` even for Markdown
search. Do not grant DSS reads of checkpoints or deltas. The room writer,
Drive bucket and parser can stay unchanged. Keep `/search/channel/name`
and the internal search mount private.

Use a DSS image that accepts this backend selection before adding the route.
Use a web bundle that shows **Unavailable** rather than an apparent zero
count when the request fails. The self-hosted Find field searches literal
text and does not offer upstream's `from:` filter. Keep
[unified search](../search) on DSS. It is independent of channel Find and
still uses its existing cursor formats.

To roll back Find, remove this component so the gateway no longer forwards
this route and DSS returns to `DSS_SEARCH_BACKEND=postgres`.

## Disposable role and HTTP check

Follow the [integrated fixture setup](../qualification/README.md#reproduce)
with the DSS revision under test. Use that revision's route, auth and grant
files. Set `DSS_SEARCH_BACKEND=postgres_with_channel_find` and pass
`--channel-find` to `prepare_gateway.py`. No Drive or room process is needed.
After loading `fixture-users.sql`, `fixture-channel.sql` and
`fixture-sessions.sql`, run this once as the fixture database owner:

```sh
find=infra/k8s/self-host/storage-api/channel-find
psql -X -h "$PGSOCKET" -p "$PGPORT" -d feature_macro -f "$find/fixture-messages.sql"
bun "$auth/session-fixture.mjs" cookies |
  python3 "$find/check_find.py" 15982 "$PGSOCKET" "$PGPORT" \
    crates/search_service/fixtures/channel_find_request.json
```

The test exercises the actual checked route with three fixture sessions. It
checks two pages with exact counts and root/reply IDs, literal case-sensitive
matching, a true zero, signed-out and nonmember denial, rejection of a cursor
from another channel, and 503 with neither results nor a count past each
history limit. The same member cookie receives 403 on a fresh request and a
cursor replay after the membership changes. On a combined disposable release,
also check root/reply navigation and **Unavailable** in the packaged browser.

The Linux amd64 DSS archive for `9f762ab` (OCI manifest
`sha256:fb84a5a9a388f9b76103f54a2108c33a48ba111d80c7535bf975600c8f6df88b`)
passed the HTTP check through Nginx and the release session verifier on
PostgreSQL 18.7 with the 938 serving-schema migrations. Both DSS pools used
the same restricted non-owner login. Base runtime and search grants sufficed.
The role could not connect to the auth database, create in `public`, write
messages or memberships, read checkpoints or deltas, or access the Drive
version journal. This API check does not replace the target migration ledger check.

### Packaged browser

Serve the matching web bundle on the disposable HTTPS Chat stack with its
OTP inbox, the Find route above, and the [channel writer grants](../../connections/channel-writer-grants.sql).
Seed the same channels and messages; use the owner, who belongs to both the
normal and over-budget channel. With the Chat browser fixture's
`WORKSPACE_E2E_ORIGIN`, `WORKSPACE_E2E_MAILPIT` and `WORKSPACE_E2E_OWNER_EMAIL`,
run:

```sh
WORKSPACE_E2E_WEB_REVISION="$(git rev-parse 9f762ab)" \
  node infra/k8s/self-host/storage-api/channel-find/check_find_browser.mjs
```

In Chromium the `9f762ab` bundle passed OTP login, targeted the actual root
and reply with the Find buttons, showed `0/0` for a true zero, and showed
**Unavailable** for a real 503. A fixture with a call root exposed a separate
timeline dependency: without the call-status column grant the timeline returned
500 before Find could open. No Drive bucket or converter was used.

See the [search contract](../../../../../crates/search_service/SELF_HOST_SEARCH.md#in-channel-find)
for the limits and matching rules.
