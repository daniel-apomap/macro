if ($request_method !~ "^(GET|HEAD)$") { return 405; }
include /etc/nginx/workspace-routes/drive-file-headers.inc;
auth_request /_workspace/authorize-storage-read;
proxy_pass_request_body off;
proxy_set_header Content-Length "";
proxy_set_header Range $http_range;
proxy_set_header If-Range $http_if_range;
proxy_buffering off;
proxy_cache off;
gzip off;
proxy_pass http://drive_file_dss$uri$is_args$args;
