if ($workspace_session_token = "") { return 401; }
access_log off;
error_log /dev/null;
proxy_http_version 1.1;
proxy_pass_request_headers off;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_set_header Traceparent $http_traceparent;
proxy_set_header X-Macro-CRM-Access-Signal $http_x_macro_crm_access_signal;
proxy_hide_header Set-Cookie;
proxy_cache off;
# With no URI here Nginx sends the original path and query admitted by the map.
proxy_pass http://workspace-storage:8080;
