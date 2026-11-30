# The caller must reject query parameters or explicitly validate its cursor.
limit_except POST { deny all; }
if ($workspace_session_token = "") { return 401; }
auth_request /_workspace/authorize-storage;
access_log off;
error_log /dev/null;
proxy_http_version 1.1;
proxy_pass_request_headers off;
proxy_set_header Content-Type application/json;
proxy_set_header Cookie "macro-access-token=$workspace_session_token";
proxy_hide_header Set-Cookie;
