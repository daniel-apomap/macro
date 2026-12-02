"""Copy release Nginx snippets into a loopback-only test configuration."""

import argparse
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release", type=Path, help="Release snapshot with infra/k8s/self-host")
    parser.add_argument("output", type=Path, help="New disposable gateway directory")
    parser.add_argument("--route-all", action="store_true", help="Include the upstream DSS routing profile")
    parser.add_argument("--channel-find", action="store_true", help="Include the opt-in Find route")
    parser.add_argument("--drive-processing", action="store_true", help="Include private Drive routes")
    args = parser.parse_args()
    source = args.release / "infra/k8s/self-host"
    gateway = args.output.resolve()
    gateway.mkdir(mode=0o700)
    routes = gateway / "routes"
    routes.mkdir()
    storage = source / "storage-api"
    graphql = storage / "browser-graphql"

    replacements = {
        "/etc/nginx/workspace-routes": str(routes),
        "workspace-storage:8080": "127.0.0.1:15980",
        "workspace-auth:8080": "127.0.0.1:15981",
        "workspace-documents:8080": "127.0.0.1:1",
        "workspace-drive-preview:8090": "127.0.0.1:15983",
        "listen 8080;": "listen 127.0.0.1:15982;",
    }
    files = [
        (source / "web/default.conf", gateway),
        (graphql / "session-token.conf", gateway),
        (graphql / "storage-graphql.conf", routes),
        (graphql / "storage-post.inc", routes),
        (graphql / "storage-checked-post.inc", routes),
        (graphql / "websocket/storage-websocket.conf", routes),
        (storage / "search/storage-search.conf", routes),
    ]
    if args.channel_find:
        files.append((storage / "channel-find/storage-channel-find.conf", routes))
    extra_http = []
    if args.route_all or args.drive_processing:
        route_all = storage / "route-all"
        files.extend((route_all / name, routes) for name in (
            "dss-default.conf", "dss-default.inc", "dss-documents.inc", "dss-proxy.inc",
        ))
        files.append((route_all / "dss-default-http.conf", gateway))
        extra_http.append(f"include {gateway}/dss-default-http.conf;")
    if args.drive_processing:
        drive = storage / "drive-files"
        files.extend((drive / "browser" / name, routes) for name in (
            "drive-files.conf", "drive-file-headers.inc", "drive-file-read.inc",
        ))
        files.extend([
            (drive / "processing/drive-processing.conf", routes),
            (drive / "browser/drive-file-upstreams.conf", gateway),
        ])
        extra_http.append(f"include {gateway}/drive-file-upstreams.conf;")
    # Older release snapshots predate the shared request guard. When it is
    # present, exercise both halves just as the base web ConfigMaps do.
    path_map = source / "web/request-path-map.conf"
    path_guard = source / "web/00-request-path.conf"
    http_guard = ""
    if path_guard.exists() or path_map.exists():
        files.extend([(path_map, gateway), (path_guard, routes)])
        http_guard = f"include {gateway}/{path_map.name};"
    for path, destination in files:
        text = path.read_text()
        for original, local in replacements.items():
            text = text.replace(original, local)
        (destination / path.name).write_text(text)

    (gateway / "nginx.conf").write_text(f"""\
pid {gateway}/nginx.pid;
error_log {gateway}/nginx.log;
events {{}}
http {{
    client_body_temp_path {gateway}/body;
    proxy_temp_path {gateway}/proxy;
    fastcgi_temp_path {gateway}/fastcgi;
    uwsgi_temp_path {gateway}/uwsgi;
    scgi_temp_path {gateway}/scgi;
    {http_guard}
    {" ".join(extra_http)}
    include {gateway}/session-token.conf;
    include {gateway}/default.conf;
}}
""")


if __name__ == "__main__":
    main()
