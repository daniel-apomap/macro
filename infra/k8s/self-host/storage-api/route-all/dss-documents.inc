# The service checks the live browser session itself, as before route-all.
client_max_body_size 25m;
proxy_http_version 1.1;
proxy_request_buffering off;
proxy_pass http://workspace-documents:8080;
