# Private in-channel Find

Selects `DSS_SEARCH_BACKEND=postgres_with_channel_find`; route-all forwards
`POST /dss/search/channel`. Use a DSS image that accepts this backend and a
web bundle that shows **Unavailable** when the request fails. Apply the
[search grants](../../../../../crates/search/search_service/self_host_search_grants.sql)
from the DSS release. The self-hosted Find field searches literal text, without
upstream's `from:` filter. Unified search is independent of this component.

See the [search contract](../../../../../crates/search/search_service/SELF_HOST_SEARCH.md#in-channel-find)
for limits and matching rules. To roll back, remove the component; DSS
returns to `DSS_SEARCH_BACKEND=postgres`.
