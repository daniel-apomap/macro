# Shared by every /email location. The service receives only the checked
# session as its cookie and an allowlist of request headers, so no
# browser-supplied API key, bot or internal credential (x-internal-auth-key,
# x-macro-*) reaches it.
if ($workspace_session_token = "") { return 401; }
if ($workspace_email_bad_query) { return 400; }
access_log off;
# Upstream errors would log the request target, which can name an address.
error_log /dev/null;
proxy_http_version 1.1;
proxy_request_buffering off;
proxy_buffering off;
proxy_cache off;
# Sends and provider reads wait on the mail server.
proxy_read_timeout 120s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
# Selects an inbox, not an identity. Mail verifies the session's access to it.
proxy_set_header X-Email-Link-Id $http_x_email_link_id;
proxy_set_header Origin $http_origin;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
add_header Cache-Control "private, no-store" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy same-origin always;
# With no URI part, Nginx forwards the original path and query.
proxy_pass http://workspace-email:8080;
