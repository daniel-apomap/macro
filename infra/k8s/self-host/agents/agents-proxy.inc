# Shared by @workspace-agents-read and @workspace-agents-write. The harness
# receives only the checked session as its cookie and an allowlist of request
# headers, so no browser-supplied API key, bot, harness or internal credential
# (x-internal-auth-key, x-macro-*) reaches it.
if ($workspace_session_token = "") { return 401; }
# The harness prefers a macro-api-token query credential over the cookie the
# verifier checked. Refuse it and any percent-encoded query key.
if ($workspace_agents_bad_query) { return 400; }
access_log off;
# Upstream errors would log the request target.
error_log /dev/null;
proxy_http_version 1.1;
proxy_request_buffering off;
# No browser route streams today (chat replies arrive over the connection
# gateway), but never hold a response back, and allow long completions.
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 600s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Origin $http_origin;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
# A location-level add_header drops the server's, so restate the ones an API
# response needs. Responses depend on the caller's live grants.
add_header Cache-Control "private, no-store" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy same-origin always;
# With no URI part, Nginx forwards the original path and query.
proxy_pass http://workspace-agents:8101;
