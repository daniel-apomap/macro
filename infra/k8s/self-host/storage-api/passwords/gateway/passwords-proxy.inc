proxy_http_version 1.1;
proxy_pass_request_headers off;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header traceparent $http_traceparent;

proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
proxy_ignore_headers X-Accel-Redirect X-Accel-Buffering X-Accel-Expires;
proxy_buffering off;
proxy_cache off;
proxy_store off;
proxy_intercept_errors off;
proxy_redirect off;
proxy_next_upstream off;
proxy_pass http://workspace-storage:8080;
