"""Verify the release snippets with a real Nginx and two loopback upstreams."""

import http.client
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


ROOT = Path(__file__).resolve().parent
TOKEN = "fixture.session.token"
PATH = "/dss/items/soup/graphql"
ORIGIN = "https://workspace.example.test"


class Endpoint(BaseHTTPRequestHandler):
    def respond(self):
        length = int(self.headers.get("Content-Length", "0"))
        self.server.seen.append((self.path, self.headers, self.rfile.read(length)))
        self.send_response(self.server.status)
        self.end_headers()

    do_GET = do_POST = respond

    def log_message(self, *_):
        pass


class ProxyTest(unittest.TestCase):
    def setUp(self):
        self.auth = self.server(204)
        self.storage = self.server(200)
        # Stands in for the storage-api/route-all DSS default.
        self.default = self.server(200)

    def start_proxy(self, channel_find=False, tasks_projects=False):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        for snippet in ROOT.glob("*.inc"):
            (root / snippet.name).write_text(
                snippet.read_text().replace("/etc/nginx/workspace-routes/", f"{root}/")
            )
        routes = (ROOT / "storage-graphql.conf").read_text().replace(
            "/etc/nginx/workspace-routes/", f"{root}/"
        )
        routes += (ROOT.parent / "search/storage-search.conf").read_text().replace(
            "/etc/nginx/workspace-routes/", f"{root}/"
        )
        if channel_find:
            routes += (ROOT.parent / "channel-find/storage-channel-find.conf").read_text().replace(
                "/etc/nginx/workspace-routes/", f"{root}/"
            )
        http_includes = ""
        if tasks_projects:
            component = ROOT.parent / "tasks-projects"
            routes += (component / "tasks-projects.conf").read_text()
            http_includes = f"include {component}/tasks-projects-http.conf;"
        for target, server in (("workspace-auth", self.auth), ("workspace-storage", self.storage)):
            routes = routes.replace(f"{target}:8080", f"127.0.0.1:{server.server_port}")
        self.socket = str(root / "proxy.sock")
        cfg = root / "nginx.conf"
        cfg.write_text(f"""
            pid {root}/nginx.pid;
            error_log {root}/nginx.log;
            events {{}}
            http {{
                access_log off;
                client_body_temp_path {root}/body;
                proxy_temp_path {root}/upstream;
                fastcgi_temp_path {root}/fastcgi;
                uwsgi_temp_path {root}/uwsgi;
                scgi_temp_path {root}/scgi;
                include {ROOT}/session-token.conf;
                include {ROOT.parent}/route-all/dss-default-http.conf;
                {http_includes}
                server {{
                    client_max_body_size 1k;
                    listen unix:{self.socket};
                    {routes}
                    location @workspace-dss-read {{ proxy_pass http://127.0.0.1:{self.default.server_port}; }}
                    location @workspace-dss-write {{ proxy_pass http://127.0.0.1:{self.default.server_port}; }}
                    location / {{ return 404; }}
                }}
            }}
        """)
        # Daemon mode returns only after the config is parsed and the listener is bound.
        command = [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(cfg)]
        subprocess.run(command, check=True)
        self.addCleanup(subprocess.run, [*command, "-s", "stop"], check=True)

    def server(self, status):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
        server.seen = []
        server.status = status
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def request(self, path=PATH, cookie=f"a=1; macro-access-token={TOKEN}; b=2", method="POST",
                origin=ORIGIN, fetch=False, body=b"{}", program=False):
        if not hasattr(self, "socket"):
            self.start_proxy()
        client = http.client.HTTPConnection("localhost", timeout=4)
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(4)
            sock.connect(self.socket)
            client.sock = sock
            client.putrequest(method, path)
            for value in cookie if isinstance(cookie, tuple) else (cookie,):
                client.putheader("Cookie", value)
            if origin is not None:
                client.putheader("Origin", origin)
            if program:
                client.putheader("X-Macro-Code-Execution", "1")
            if fetch:
                client.putheader("Sec-Fetch-Site", "same-origin")
                client.putheader("Sec-Fetch-Mode", "cors")
                client.putheader("Sec-Fetch-Dest", "empty")
            client.putheader("Authorization", "Bearer unrelated")
            client.putheader("X-Internal-Auth-Key", "unrelated")
            client.putheader("X-Workspace-Session-Token", "unrelated")
            client.putheader("Content-Length", str(len(body)))
            client.endheaders(body)
            response = client.getresponse()
            self.response_headers = response.headers
            response.read()
            client.close()
            return response.status

    def test_exact_credential_and_no_forward_on_denial(self):
        self.assertEqual(self.request(), 200)
        path, headers, body = self.auth.seen.pop()
        self.assertEqual((path, body), ("/_workspace/session/check", b""))
        self.assertEqual(headers["Origin"], ORIGIN)
        self.assertEqual(headers["X-Workspace-Session-Token"], TOKEN)
        self.assertIsNone(headers["Cookie"])
        path, headers, body = self.storage.seen.pop()
        self.assertEqual((path, body), (PATH, b"{}"))
        self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
        for name in ("Authorization", "X-Internal-Auth-Key", "X-Workspace-Session-Token"):
            self.assertIsNone(headers[name])

        for auth_status, expected in ((401, 401), (503, 500)):
            self.auth.status = auth_status
            self.assertEqual(self.request(), expected)
        self.assertFalse(self.storage.seen)

    def test_public_route_owns_body_limit_and_auth_never_receives_the_body(self):
        body = b"x" * 2048
        self.assertEqual(self.request(path="/dss/projects", body=body), 200)
        self.assertEqual(self.auth.seen.pop()[2], b"")
        self.assertEqual(self.storage.seen.pop()[2], body)
        self.assertEqual(self.request(path="/dss/projects", body=b"x" * 8193), 413)
        self.assertFalse(self.storage.seen)

    def test_only_the_exact_post_is_routed(self):
        self.assertEqual(self.request(cookie="a=1"), 401)
        valid, empty = f"macro-access-token={TOKEN}", "macro-access-token="
        for cookie in (empty, f"{valid}; {valid}", f"{empty}; {valid}",
                       f"{valid}; {empty}", (valid, valid)):
            with self.subTest(cookie=cookie):
                self.assertEqual(self.request(cookie=cookie), 401)
        self.assertEqual(self.request(path=f"{PATH}?unexpected=1"), 400)
        self.assertEqual(self.request(path="/_workspace/authorize-storage"), 404)
        self.assertEqual(self.request(path="/dss/properties/tags", method="GET"), 404)
        self.assertEqual(self.request(method="GET"), 403)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)

    def test_only_folder_creation_moves_to_the_upstream_writer(self):
        path = "/dss/projects"
        self.assertEqual(self.request(path=path), 200)
        received, headers, body = self.storage.seen.pop()
        self.assertEqual((received, body), (path, b"{}"))
        self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
        self.auth.status = 401
        self.assertEqual(self.request(path=path), 401)
        self.assertEqual(self.request(path=path + "/upload_extract"), 404)
        self.assertEqual(self.request(path=path + "?user=other"), 400)
        self.assertFalse(self.storage.seen)

    def test_recent_uses_the_checked_post_with_only_an_opaque_cursor(self):
        path = "/dss/items/soup/ast"
        for suffix in ("", "?cursor=YWJjZA==", "?cursor=%2B%2F8%3D"):
            self.assertEqual(self.request(path=path + suffix), 200)
            self.assertEqual(self.auth.seen.pop()[0], "/_workspace/session/check")
            upstream, headers, body = self.storage.seen.pop()
            self.assertEqual((upstream, body), (path + suffix, b"{}"))
            self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
            self.assertIsNone(headers["Authorization"])
        for query in ("?other=1", "?cursor=a&cursor=b", "?cursor=a&user=b", "?cursor=%26x"):
            self.assertEqual(self.request(path=path + query), 400)
        self.assertEqual(self.request(path=path + "/grouped"), 404)
        self.assertFalse(self.storage.seen)

    def test_code_execution_does_not_become_a_browser_session_when_proxied(self):
        for path in (PATH, "/dss/search"):
            self.assertEqual(self.request(path=path, program=True), 403)
        self.assertEqual(self.request(
            path="/dss/projects/00000000-0000-4000-8000-000000000001/permissions",
            method="GET", origin=None, fetch=True, program=True,
        ), 403)
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.auth.seen)

    def test_upstream_search_preserves_browser_paging_only(self):
        path = "/dss/search"
        for query in ("", "?page_size=100", "?page_size=100&cursor=pg-search-v2%3AYWJj",
                      "?page_size=50&cursor=pg-company-v1%3AYWJj",
                      "?cursor=pg-company-v1:YWJj"):
            route = path + query
            self.assertEqual(self.request(path=route), 200)
            self.assertEqual(self.auth.seen.pop()[0], "/_workspace/session/check")
            actual, headers, body = self.storage.seen.pop()
            self.assertEqual((actual, body), (route, b"{}"))
            self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
        for query in ("?page_size=100&user=other", "?cursor=pg-company-v1%3Aa&user=other",
                      "?cursor=unexpected%3Aa", "?cursor=pg-company-v1:" + "a" * 257):
            self.assertEqual(self.request(path=path + query), 400)
        self.assertFalse(self.auth.seen)
        self.auth.status = 401
        self.assertEqual(self.request(path=route), 401)
        self.assertEqual(self.request(path="/dss/search/channel"), 404)
        self.assertFalse(self.storage.seen)

    def test_channel_find_requires_its_optional_checked_route_and_cursor(self):
        path = "/dss/search/channel"
        self.start_proxy(channel_find=True)
        body = (ROOT.parents[4] / "crates/search_service/fixtures/channel_find_request.json").read_bytes()
        for suffix in ("?page_size=50", "?page_size=50&cursor=pg-find-v1%3AYWJj"):
            self.assertEqual(self.request(path=path + suffix, body=body), 200)
            self.assertEqual(self.auth.seen.pop()[0], "/_workspace/session/check")
            route, headers, received_body = self.storage.seen.pop()
            self.assertEqual((route, received_body), (path + suffix, body))
            self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
            self.assertIsNone(headers["Authorization"])
            self.assertIsNone(headers["X-Internal-Auth-Key"])
        for suffix in ("?user=other", "?cursor=pg-search-v2%3AYWJj",
                       "?cursor=pg-find-v1:" + "a" * 161):
            self.assertEqual(self.request(path=path + suffix), 400)
        self.storage.status = 503
        self.assertEqual(self.request(path=path, body=body), 503)
        self.storage.seen.pop()
        self.assertEqual(self.request(path=path, method="GET"), 403)
        self.assertEqual(self.request(path=path + "/name"), 404)
        self.assertEqual(self.request(path=path, cookie=""), 401)
        self.assertEqual(self.request(path=path, program=True, body=body), 403)
        self.auth.status = 401
        self.assertEqual(self.request(path=path), 401)
        self.assertFalse(self.storage.seen)

    def test_folder_permissions_use_read_verifier_and_only_the_session_cookie(self):
        base = "/dss/projects/f0000000-0000-0000-0000-000000000001"
        for suffix in ("/permissions", "/access_level"):
            route = base + suffix
            self.assertEqual(self.request(path=route, method="GET", origin=None, fetch=True), 200)
            self.assertIn("no-store", self.response_headers["Cache-Control"])
            path, headers, body = self.auth.seen.pop()
            self.assertEqual((path, body), ("/_workspace/session/check-read", b""))
            self.assertIsNone(headers["Origin"])
            self.assertEqual(headers["Sec-Fetch-Site"], "same-origin")
            self.assertEqual(headers["X-Workspace-Session-Token"], TOKEN)
            path, headers, body = self.storage.seen.pop()
            self.assertEqual((path, body), (route, b""))
            self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
            self.assertIsNone(headers["Authorization"])
            self.assertIsNone(headers["X-Internal-Auth-Key"])
            # Changes such as sharing use the route-all write default.
            self.assertEqual(self.request(path=route), 200)
            self.assertEqual(self.default.seen.pop()[0], route)
            self.assertEqual(self.request(path=route + "?other=1", method="GET"), 400)
        self.auth.status = 401
        self.assertEqual(self.request(path=base + "/permissions", method="GET"), 401)
        self.assertEqual(self.request(path="/_workspace/authorize-storage-read", method="GET"), 404)
        self.assertFalse(self.storage.seen)


    def test_tasks_catalogs_use_the_read_verifier_without_opening_writes(self):
        self.start_proxy(tasks_projects=True)
        definitions = "/dss/properties/definitions"
        tags = "/dss/properties/tags"
        for route in (definitions + "?scope=system&include_options=true",
                      definitions + "?scope=all&include_options=true",
                      definitions + "?scope=all&include_options=true&for_entity_type=TASK", tags):
            with self.subTest(route=route):
                self.assertEqual(self.request(path=route, method="GET", origin=None, fetch=True), 200)
                self.assertIn("no-store", self.response_headers["Cache-Control"])
                path, headers, body = self.auth.seen.pop()
                self.assertEqual((path, body), ("/_workspace/session/check-read", b""))
                self.assertIsNone(headers["Origin"])
                self.assertEqual(headers["Sec-Fetch-Site"], "same-origin")
                self.assertEqual(headers["X-Workspace-Session-Token"], TOKEN)
                path, headers, body = self.storage.seen.pop()
                self.assertEqual((path, body), (route, b""))
                self.assertEqual(headers["Cookie"], f"macro-access-token={TOKEN}")
                self.assertIsNone(headers["Authorization"])
                self.assertIsNone(headers["X-Internal-Auth-Key"])
                self.assertEqual(self.request(path=route, method="POST"), 405)

        for route in (definitions, definitions + "?scope=team&include_options=true",
                      definitions + "?scope=all&include_options=true&extra=1",
                      definitions + "?scope=all&include_options=true&for_entity_type=FORM",
                      tags + "?extra=1", "/dss/properties/%74ags"):
            self.assertEqual(self.request(path=route, method="GET"), 400)
        for route in ("/dss/initiatives", "/dss/saved_views/definitions", "/dss/v1/properties/tags"):
            self.assertEqual(self.request(path=route, method="GET"), 404)
        self.assertEqual(self.request(path=tags, method="GET", cookie=""), 401)
        self.assertEqual(self.request(path=tags, method="GET", program=True), 403)
        self.assertFalse(self.auth.seen)
        self.auth.status = 401
        self.assertEqual(self.request(path=tags, method="GET", origin=None, fetch=True), 401)
        self.assertFalse(self.storage.seen)


if __name__ == "__main__":
    unittest.main()
