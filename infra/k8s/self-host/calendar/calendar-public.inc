# Shared by the public booking locations. The service treats every request
# as anonymous: no cookie, session or caller header is forwarded. Only a
# receipt read carries the booking's own bearer token (see calendar-http.conf).
access_log off;
# Upstream errors would log the request target.
error_log /dev/null;
proxy_http_version 1.1;
proxy_intercept_errors off;
proxy_cache off;
# Booking writes the event at the host's provider before answering.
proxy_read_timeout 60s;
proxy_pass_request_headers off;
proxy_set_header Accept $http_accept;
proxy_set_header Content-Type $http_content_type;
proxy_set_header Authorization $workspace_calendar_booking_token;
proxy_set_header traceparent $http_traceparent;
proxy_set_header tracestate $http_tracestate;
proxy_hide_header Set-Cookie;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
proxy_pass http://workspace-calendar:8080;
