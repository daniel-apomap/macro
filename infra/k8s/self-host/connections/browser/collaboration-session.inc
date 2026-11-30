if ($workspace_collaboration_bad_path) { return 400; }
if ($workspace_collaboration_bad_query) { return 400; }
if ($workspace_collaboration_methods = "") { return 404; }
if ($workspace_collaboration_access = "") { return 405; }
if ($workspace_session_token = "") { return 401; }
access_log off;
error_log /dev/null;
proxy_http_version 1.1;
proxy_pass_request_headers off;
proxy_intercept_errors off;
proxy_cache off;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
proxy_hide_header Set-Cookie;
