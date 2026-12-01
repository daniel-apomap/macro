# Public meeting-link routes. Forward no cookie and no credential other than
# the RTC bearer these routes verify, plus the code-mode header guest join
# uses to refuse programs. Storage's per-IP limits read the last
# X-Forwarded-For address, so replace it with the gateway's client address.
if ($workspace_dss_bad_query) { return 400; }
access_log off;
# Upstream errors would log the meeting token from the request path.
error_log /dev/null;
client_max_body_size 64k;
proxy_http_version 1.1;
proxy_cache off;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Authorization $http_authorization;
proxy_set_header X-Macro-Code-Execution $http_x_macro_code_execution;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
add_header Cache-Control "private, no-store" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy same-origin always;
proxy_pass http://workspace-storage:8080;
