# Shared by the signed-in /calendar locations. The service receives only the
# checked session as its cookie and an allowlist of request headers, so no
# browser-supplied API key, bot or internal credential (Authorization,
# x-internal-auth-key, x-macro-*) reaches it.
access_log off;
# Upstream errors would log the request target.
error_log /dev/null;
proxy_http_version 1.1;
proxy_intercept_errors off;
proxy_cache off;
# Writes wait on the provider's CalDAV server (write, then re-read).
proxy_read_timeout 120s;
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
# With no URI part, Nginx forwards the original path and query.
proxy_pass http://workspace-calendar:8080;
