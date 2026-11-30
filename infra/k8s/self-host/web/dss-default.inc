# Handles /dss requests that no more specific location claims. The base
# profile sends them to workspace-documents. The storage-api/route-all
# component replaces this file to send them to upstream DSS instead.
client_max_body_size 25m;
proxy_http_version 1.1;
proxy_request_buffering off;
proxy_pass http://workspace-documents:8080;
