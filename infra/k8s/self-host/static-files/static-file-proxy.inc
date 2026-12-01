# Shared by the static file locations. The service receives the checked
# session as its only credential and an allowlist of request headers, so no
# browser-supplied internal key or bearer token reaches it.
if ($workspace_session_token = "") { return 401; }
access_log off;
# Upstream errors would log the request target.
error_log /dev/null;
# The service serves /api, /upload and /file at its root.
rewrite ^/static-file(/.*)$ $1 break;
proxy_http_version 1.1;
proxy_request_buffering off;
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 120s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Range $http_range;
proxy_set_header If-Range $http_if_range;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
add_header Cache-Control "private, no-store" always;
add_header X-Content-Type-Options nosniff always;
proxy_pass http://workspace-static-files:8080;
