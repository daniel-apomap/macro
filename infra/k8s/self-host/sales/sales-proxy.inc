# Shared by the /sales locations. The service receives only the checked
# session or the caller's own API key, and the headers it reads, never a
# caller's Authorization header: API tokens are for agents, which call the
# service privately.
access_log off;
# Upstream errors would log the request target.
error_log /dev/null;
proxy_http_version 1.1;
proxy_intercept_errors off;
proxy_cache off;
# A label or the payment service is read while the person waits.
proxy_read_timeout 90s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Origin $http_origin;
proxy_set_header Cookie $workspace_sales_cookie;
proxy_set_header X-Macro-User-Api-Key $workspace_sales_api_key;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
# With no URI part, Nginx forwards the original path.
proxy_pass http://workspace-sales:8080;
