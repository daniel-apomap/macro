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

See the [search contract](../../../../../crates/search_service/SELF_HOST_SEARCH.md#in-channel-find)
for the limits and matching rules.
