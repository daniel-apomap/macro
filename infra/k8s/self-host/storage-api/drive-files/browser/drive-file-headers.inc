if ($workspace_session_token = "") { return 401; }
access_log off;
error_log /dev/null;
proxy_http_version 1.1;
proxy_pass_request_headers off;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header Traceparent $http_traceparent;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
add_header Cache-Control "private, no-store, no-transform" always;
add_header X-Content-Type-Options nosniff always;
