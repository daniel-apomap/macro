"""Exercise the editor routes and the existing session gate with real Nginx."""

import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import unittest


HERE = Path(__file__).resolve().parent
AUTH_ROUTES = HERE.parent.parent / "browser-graphql"
ROUTE_ALL = HERE.parent.parent / "route-all"
ROUTE_ALL_ROUTES = ("dss-default.inc", "dss-default.conf", "dss-proxy.inc", "dss-documents.inc")
WEB = HERE.parent.parent.parent / "web"
ORIGIN = "https://workspace.example.test"
COOKIE = "macro-access-token=fixture.session.token"
TRACE = "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01"
CREATION_PATHS = tuple(
    f"/dss/documents/create_{kind}"
    for kind in ("markdown", "task", "spreadsheet", "canvas")
)
DOCUMENT = "018f0000-0000-7000-8000-000000000001"
EDITOR_READS = (
    "/dss/properties/definitions/00000001-0000-0000-0000-000000000002/options",
    f"/dss/documents/{DOCUMENT}/permissions",
)


class Upstream(BaseHTTPRequestHandler):
    def respond(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.server.calls.append((self.command, self.path, self.headers, body))
        self.send_response(self.server.status)
        self.send_header("Set-Cookie", "must-not-be-forwarded=yes")
        self.end_headers()

    do_GET = do_HEAD = do_POST = do_PUT = respond

    def log_message(self, *_):
        pass


class EditorProxyTest(unittest.TestCase):
    def upstream(self, status):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        server.status = status
        server.calls = []
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def setUp(self):
        self.auth = self.upstream(204)
        self.storage = self.upstream(200)
        self.documents = self.upstream(404)
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.address = str(root / "proxy.sock")
        routes = root / "routes"
        routes.mkdir()
        for snippet in AUTH_ROUTES.glob("*.inc"):
            (routes / snippet.name).write_text(
                snippet.read_text().replace("/etc/nginx/workspace-routes", str(routes))
            )
        for path in (
            AUTH_ROUTES / "storage-graphql.conf",
            HERE / "document-create.conf",
            HERE / "editor-reads.conf",
            WEB / "00-request-path.conf",
            WEB / "default.conf",
            *(ROUTE_ALL / name for name in ROUTE_ALL_ROUTES),
        ):
            text = path.read_text().replace("/etc/nginx/workspace-routes", str(routes))
            for service, upstream in (
                ("auth", self.auth),
                ("storage", self.storage),
                ("documents", self.documents),
            ):
                text = text.replace(
                    f"workspace-{service}:8080", f"127.0.0.1:{upstream.server_port}"
                )
            if path.name == "default.conf":
                text = text.replace("listen 8080;", f"listen unix:{self.address};")
                (root / path.name).write_text(text)
            else:
                (routes / path.name).write_text(text)

        config = root / "nginx.conf"
        paths = "".join(
            f"{name}_temp_path {root}/{name};\n"
            for name in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi")
        )
        config.write_text(f"""
            pid {root}/nginx.pid;
            error_log {root}/nginx.log;
            events {{}}
            http {{
                {paths}
                include {WEB}/request-path-map.conf;
                include {AUTH_ROUTES}/session-token.conf;
                include {HERE}/editor-reads-http.conf;
                include {ROUTE_ALL}/dss-default-http.conf;
                include {root}/default.conf;
            }}
        """)
        command = [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(config)]
        subprocess.run(command, check=True)
        self.addCleanup(subprocess.run, [*command, "-s", "stop"], check=True)

    def request(self, path, method="POST", cookie=COOKIE):
        client = http.client.HTTPConnection("localhost", timeout=4)
        with socket.socket(socket.AF_UNIX) as unix:
            unix.settimeout(4)
            unix.connect(self.address)
            client.sock = unix
            client.request(
                method, path, b"{}" if method == "POST" else None,
                {
                    "Cookie": f"unrelated=yes; {cookie}",
                    "Origin": ORIGIN,
                    "traceparent": TRACE,
                    "Authorization": "Bearer unrelated",
                    "X-Internal-Auth-Key": "unrelated",
                    "X-Macro-Internal-Call": "unrelated",
                    "X-Workspace-Session-Token": "unrelated",
                },
            )
            response = client.getresponse()
            response.read()
            client.close()
            return response.status, response.headers

    def test_creators_get_only_the_verified_browser_cookie(self):
        for path in CREATION_PATHS:
            with self.subTest(path=path):
                status, response_headers = self.request(path)
                self.assertEqual(status, 200)
                self.assertNotIn("Set-Cookie", response_headers)
                method, checked_path, headers, body = self.auth.calls.pop()
                self.assertEqual((method, checked_path, body), ("GET", "/_workspace/session/check", b""))
                self.assertEqual(headers["Origin"], ORIGIN)
                self.assertEqual(headers["X-Workspace-Session-Token"], "fixture.session.token")
                self.assertNotIn("Cookie", headers)
                method, received_path, headers, body = self.storage.calls.pop()
                self.assertEqual((method, received_path, body), ("POST", path, b"{}"))
                self.assertEqual(headers["Cookie"], COOKIE)
                self.assertEqual(headers["Content-Type"], "application/json")
                self.assertEqual(headers["traceparent"], TRACE)
                for name in (
                    "Authorization", "X-Internal-Auth-Key", "X-Macro-Internal-Call",
                    "X-Workspace-Session-Token",
                ):
                    self.assertNotIn(name, headers)
        self.assertFalse(self.documents.calls)

    def test_auth_and_method_fail_closed_without_legacy_fallback(self):
        for path in CREATION_PATHS:
            with self.subTest(path=path):
                self.assertEqual(self.request(path, "GET")[0], 403)
                self.assertEqual(self.request(f"{path}?extra=1")[0], 400)
                self.assertEqual(self.request(path, cookie="other=yes")[0], 401)
                self.assertEqual(self.request(path, cookie=f"{COOKIE}; {COOKIE}")[0], 401)
                for auth_status, expected in ((401, 401), (403, 403), (503, 500)):
                    self.auth.status = auth_status
                    self.assertEqual(self.request(path)[0], expected)
        self.assertFalse(self.storage.calls)
        self.assertFalse(self.documents.calls)

    def test_editor_reads_get_only_the_verified_browser_cookie(self):
        for path in EDITOR_READS:
            with self.subTest(path=path):
                status, response_headers = self.request(path, "GET")
                self.assertEqual(status, 200)
                self.assertEqual(response_headers["Cache-Control"], "private, no-store")
                self.assertEqual(response_headers["X-Content-Type-Options"], "nosniff")
                self.assertNotIn("Set-Cookie", response_headers)
                method, checked_path, headers, body = self.auth.calls.pop()
                self.assertEqual((method, checked_path, body), ("GET", "/_workspace/session/check-read", b""))
                self.assertEqual(headers["X-Workspace-Session-Token"], "fixture.session.token")
                self.assertNotIn("Cookie", headers)
                method, received_path, headers, body = self.storage.calls.pop()
                self.assertEqual((method, received_path, body), ("GET", path, b""))
                self.assertEqual(headers["Cookie"], COOKIE)
                self.assertEqual(headers["traceparent"], TRACE)
                self.assertNotIn("Authorization", headers)
                self.assertNotIn("X-Internal-Auth-Key", headers)
        self.assertFalse(self.documents.calls)

    def test_editor_reads_fail_closed_and_changes_need_the_strict_check(self):
        for path in EDITOR_READS:
            with self.subTest(path=path):
                self.auth.status = 204
                # Changes, such as sharing, use the route-all write default.
                self.assertEqual(self.request(path)[0], 200)
                self.assertEqual(self.auth.calls.pop()[1], "/_workspace/session/check")
                self.assertEqual(self.storage.calls.pop()[:2], ("POST", path))
                self.assertEqual(self.request(f"{path}?extra=1", "GET")[0], 400)
                self.assertEqual(self.request(path, "GET", cookie="other=yes")[0], 401)
                self.assertEqual(self.request(path, "GET", cookie=f"{COOKIE}; {COOKIE}")[0], 401)
                for auth_status, expected in ((401, 401), (403, 403), (503, 500)):
                    self.auth.status = auth_status
                    self.assertEqual(self.request(path, "GET")[0], expected)
        self.assertFalse(self.storage.calls)
        self.assertFalse(self.documents.calls)

    def test_other_dss_routes_use_the_checked_default_but_sync_stays_private(self):
        checked = (
            ("POST", "/dss/documents", "/_workspace/session/check"),
            ("POST", "/dss/v1/documents/create_markdown", "/_workspace/session/check"),
            ("GET", f"/dss/documents/{DOCUMENT}/location_v3", "/_workspace/session/check-read"),
            ("GET", f"/dss/entities/document/{DOCUMENT}/direct-access", "/_workspace/session/check-read"),
            ("POST", "/dss/properties/definitions", "/_workspace/session/check"),
        )
        for method, path, check in checked:
            with self.subTest(path=path):
                self.assertEqual(self.request(path, method)[0], 200)
                self.assertEqual(self.auth.calls.pop()[1], check)
                self.assertEqual(self.storage.calls.pop()[:2], (method, path))
        # A signed-out request never reaches DSS or the verifier.
        self.assertEqual(self.request("/dss/properties/definitions", cookie="other=yes")[0], 401)
        # Editor tokens and sockets keep using the room service.
        for method, path in (
            ("POST", f"/dss/documents/permissions_token/{DOCUMENT}"),
            ("GET", f"/sync/document/{DOCUMENT}/connect?token=fixture"),
            ("HEAD", f"/sync/document/{DOCUMENT}/exists"),
            ("POST", f"/sync/document/{DOCUMENT}/initialize"),
        ):
            with self.subTest(path=path):
                self.request(path, method)
                self.assertEqual(self.documents.calls.pop()[:2], (method, path))
        # The private room API and the hosted sync socket are not public.
        for method, path in (
            ("GET", f"/document/{DOCUMENT}/raw"),
            ("GET", "/sync/ws"),
        ):
            with self.subTest(path=path):
                self.assertEqual(self.request(path, method)[0], 404)
        self.assertFalse(self.storage.calls)
        self.assertFalse(self.auth.calls)
        self.assertFalse(self.documents.calls)


if __name__ == "__main__":
    unittest.main()
