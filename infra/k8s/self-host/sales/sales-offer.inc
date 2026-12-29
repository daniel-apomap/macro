# Shared by the /offer locations. Whoever holds the link is the customer: no
# cookie, session or caller credential is forwarded, and the target, which
# holds the link, is never logged.
access_log off;
error_log /dev/null;
proxy_http_version 1.1;
proxy_intercept_errors off;
proxy_cache off;
proxy_read_timeout 30s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Origin $http_origin;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_pass http://workspace-sales:8080;
