# Shared by @workspace-dss-read and @workspace-dss-write. DSS receives one
# credential, the checked session as its cookie or a well-formed user API key
# that DSS checks itself, and an allowlist of request headers, so no bot,
# harness or internal credential reaches it.
if ($workspace_dss_private_path) { return 404; }
if ($workspace_dss_signed_out) { return 401; }
# DSS prefers a macro-api-token query credential over the cookie the
# verifier checked. Refuse it and any percent-encoded query key.
if ($workspace_dss_bad_query) { return 400; }
access_log off;
# Upstream errors would log the request target.
error_log /dev/null;
proxy_http_version 1.1;
proxy_request_buffering off;
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 120s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Content-Encoding $http_content_encoding;
proxy_set_header Range $http_range;
proxy_set_header If-Range $http_if_range;
proxy_set_header If-None-Match $http_if_none_match;
proxy_set_header If-Match $http_if_match;
proxy_set_header Origin $http_origin;
proxy_set_header Cookie $workspace_dss_cookie;
proxy_set_header X-Macro-User-Api-Key $workspace_dss_api_key;
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_set_header X-Macro-CRM-Access-Signal $http_x_macro_crm_access_signal;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
# A location-level add_header drops the server's, so restate the ones an API
# response needs. Responses depend on the caller's live grants.
add_header Cache-Control "private, no-store" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy same-origin always;
# With no URI part, Nginx forwards the original path and query.
proxy_pass http://workspace-storage:8080;
