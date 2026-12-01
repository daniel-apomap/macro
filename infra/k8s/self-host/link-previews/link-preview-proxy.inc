# Shared by the link preview locations. Forward the request line and an
# allowlist of headers only; the original cookies never reach these services.
access_log off;
# Upstream errors would log the request target, which names the fetched URL.
error_log /dev/null;
proxy_http_version 1.1;
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 30s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Set-Cookie;
# The hosted image proxy and remote sites can return public cache directives.
# A workspace response must go through live session admission on its next use.
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
proxy_hide_header ETag;
proxy_hide_header Last-Modified;
proxy_hide_header Cross-Origin-Resource-Policy;
add_header Cache-Control "private, no-store" always;
add_header Cross-Origin-Resource-Policy same-origin always;
add_header X-Content-Type-Options nosniff always;
