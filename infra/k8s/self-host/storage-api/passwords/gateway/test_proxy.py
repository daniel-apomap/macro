"""Run the gateway snippets in real Nginx against loopback fixtures only."""

import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import threading
import unittest


GATEWAY = Path(__file__).resolve().parent
SHARED = Path(os.environ.get("WORKSPACE_SHARED_GATEWAY_DIR", GATEWAY.parents[1] / "browser-graphql"))
WEB = GATEWAY.parents[2] / "web"
OPENAPI = GATEWAY.parents[5] / "apps/web/src/lib/service-clients/service-storage/openapi.json"
ORIGIN = "https://workspace.example.test"
TOKEN = "fixture.session.token"
COOKIE = f"macro-access-token={TOKEN}"
UUID = "00000000-0000-7000-8000-000000000001"
TEAM = f"/dss/passwords/teams/{UUID}"
ITEM = f"{TEAM}/items/{UUID}"
METHODS = ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
READ_CHECK = "/_workspace/session/check-read"
WRITE_CHECK = "/_workspace/session/check"
TRACE = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01"
FETCH_METADATA = {"Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}


class Endpoint(BaseHTTPRequestHandler):
    def respond(self):
        self.server.started.set()
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.seen.append((self.command, self.path, self.headers, body))
        status = self.server.status
        if status is None:
            return
        if self.server.kind == "auth":
            exact_origin = self.headers.get("Origin") == ORIGIN
            same_origin_read = (
                self.path == READ_CHECK and self.headers.get("Origin") is None
                and all(self.headers.get(key) == value for key, value in FETCH_METADATA.items())
            )
            if status == 204 and (
                not (exact_origin or same_origin_read)
                or self.headers.get("X-Workspace-Session-Token") != TOKEN
            ):
                status = 401
        self.send_response(status)
        if self.server.kind == "storage":
            self.send_header("Cache-Control", "public, max-age=60")
            self.send_header("Set-Cookie", "unrelated=fixture")
            self.send_header("X-Accel-Redirect", "/health")
            if self.server.payload:
                self.send_header("Content-Type", "application/json")
        self.end_headers()
        if self.command != "HEAD" and self.server.payload:
            self.wfile.write(self.server.payload)

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = respond

    def log_message(self, *_):
        pass


class PasswordsProxyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.auth = cls.endpoint("auth", 204)
        cls.storage = cls.endpoint("storage", 200)
        cls.documents = cls.endpoint("documents", 404)
        cls.root = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        cls.sock = str(cls.root / "gateway.sock")
        routes = cls.root / "routes"
        routes.mkdir()

        def config(file):
            text = file.read_text().replace("/etc/nginx/workspace-routes/", f"{routes}/")
            for name in ("auth", "storage", "documents"):
                endpoint = getattr(cls, name)
                text = text.replace(f"workspace-{name}:8080", f"127.0.0.1:{endpoint.server_port}")
            return text

        for name in ("storage-graphql.conf", "storage-post.inc", "storage-checked-post.inc"):
            (routes / name).write_text(config(SHARED / name))
        for name in ("passwords.conf", "passwords-proxy.inc"):
            (routes / name).write_text(config(GATEWAY / name))
        (routes / "00-request-path.conf").write_text(config(WEB / "00-request-path.conf"))
        base = config(WEB / "default.conf").replace(
            "listen 8080;", f"listen unix:{cls.sock};"
        )
        (cls.root / "nginx.conf").write_text(f"""
            pid {cls.root}/nginx.pid;
            error_log {cls.root}/nginx.log;
            events {{}}
            http {{
                client_body_temp_path {cls.root}/body;
                proxy_temp_path {cls.root}/proxy;
                fastcgi_temp_path {cls.root}/fastcgi;
                uwsgi_temp_path {cls.root}/uwsgi;
                scgi_temp_path {cls.root}/scgi;
                include {WEB}/request-path-map.conf;
                include {SHARED}/session-token.conf;
                include {GATEWAY}/passwords-map.conf;
                {base}
            }}
        """)
        command = [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(cls.root),
                   "-c", str(cls.root / "nginx.conf")]
        subprocess.run(command, check=True)
        cls.addClassCleanup(subprocess.run, [*command, "-s", "stop"], check=True)

    @classmethod
    def endpoint(cls, kind, status):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
        server.seen, server.kind, server.status = [], kind, status
        server.started = threading.Event()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def setUp(self):
        for server, status in ((self.auth, 204), (self.storage, 200), (self.documents, 404)):
            server.seen.clear()
            server.status = status
            server.payload = b""
            server.started.clear()

    def request(self, path, method="GET", *, cookie=f"other=fixture; {COOKIE}", origin=None,
                csrf=None, metadata=FETCH_METADATA, body=b"", stream=False, length=None,
                expected_json=None):
        client = http.client.HTTPConnection("localhost", timeout=4)
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(4)
            sock.connect(self.sock)
            client.sock = sock
            client.putrequest(method, path)
            for value in cookie if isinstance(cookie, tuple) else (cookie,):
                client.putheader("Cookie", value)
            if origin is not None:
                client.putheader("Origin", origin)
            if csrf is not None:
                client.putheader("X-Macro-Passwords", csrf)
            for key, value in metadata.items():
                client.putheader(key, value)
            client.putheader("Authorization", "Bearer unrelated")
            client.putheader("X-Internal-Auth-Key", "unrelated")
            client.putheader("X-Workspace-Session-Token", "unrelated")
            client.putheader("X-Macro-Agent-Session-Id", UUID)
            client.putheader("traceparent", TRACE)
            if body or length is not None:
                client.putheader("Content-Type", "application/json")
                client.putheader("Content-Length", str(len(body) if length is None else length))
            if stream:
                client.endheaders(body[:256])
                self.assertTrue(self.storage.started.wait(3), "gateway buffered the upload")
                client.send(body[256:])
            else:
                client.endheaders(body)
            response = client.getresponse()
            payload = response.read()
            client.close()
            if expected_json is not None:
                self.assertEqual(response.headers["Content-Type"], "application/json")
                self.assertEqual(json.loads(payload), expected_json)
            if path.lower().startswith("/dss/passwords"):
                self.assertEqual(response.headers.get_all("Cache-Control"), ["private, no-store"])
                self.assertIsNone(response.headers["Set-Cookie"])
                self.assertIn("default-src 'self'", response.headers["Content-Security-Policy"])
                self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
            return response.status

    def test_human_route_inventory_and_header_boundary(self):
        paths = json.loads(OPENAPI.read_text())["paths"]
        self.assertIn("/passwords/teams", paths)
        for template, operations in paths.items():
            if template != "/passwords/teams" and not template.startswith("/passwords/teams/"):
                continue
            path = "/dss" + re.sub(r"\{[^{}]+\}", UUID, template)
            review = {"agent-access-requests", "agents"}.intersection(template.split("/"))
            for method in METHODS:
                with self.subTest(path=path, method=method):
                    operation = "get" if method == "HEAD" else method.lower()
                    if review or operation not in operations:
                        self.assertEqual(self.request(path, method, origin=ORIGIN, csrf="1"), 404)
                        continue
                    read = method in ("GET", "HEAD")
                    body = b"" if read else b'{"value":"synthetic-only"}'
                    origin = None if read else ORIGIN
                    self.assertEqual(self.request(path, method, origin=origin, csrf="1", body=body), 200)
                    auth_method, check, auth_headers, auth_body = self.auth.seen.pop()
                    self.assertEqual((auth_method, check, auth_body), ("GET", READ_CHECK if read else WRITE_CHECK, b""))
                    self.assertEqual(auth_headers["X-Workspace-Session-Token"], TOKEN)
                    received, target, headers, payload = self.storage.seen.pop()
                    self.assertEqual((received, target, payload), (method, path, body))
                    self.assertEqual(headers["Cookie"], COOKIE)
                    self.assertEqual(headers["X-Macro-Passwords"], None if read else "1")
                    self.assertEqual(headers["traceparent"], TRACE)
                    for name in ("Authorization", "X-Internal-Auth-Key", "X-Macro-Agent-Session-Id"):
                        self.assertIsNone(auth_headers[name])
                        self.assertIsNone(headers[name])
                    self.assertIsNone(auth_headers["Cookie"])
                    self.assertIsNone(headers["X-Workspace-Session-Token"])
        self.assertFalse(self.auth.seen or self.storage.seen or self.documents.seen)

    def test_provider_failures_keep_the_upstream_codes_private(self):
        for status, code in ((409, "vault_not_provisioned"), (503, "vault_unavailable")):
            with self.subTest(code=code):
                self.storage.status = status
                self.storage.payload = json.dumps({"code": code}).encode()
                self.assertEqual(
                    self.request(f"{ITEM}/reveal", "POST", origin=ORIGIN, csrf="1",
                                 body=b"{}", expected_json={"code": code}),
                    status,
                )

    def test_reads_need_a_live_session_and_writes_need_exact_origin_and_csrf(self):
        self.assertEqual(self.request(ITEM), 200)
        self.storage.seen.clear()
        self.assertEqual(self.request(ITEM, metadata={}), 401)
        self.assertEqual(self.request(ITEM, metadata={**FETCH_METADATA, "Sec-Fetch-Mode": "navigate"}), 401)
        self.assertEqual(self.request(ITEM, origin="https://other.example.test"), 401)
        self.assertEqual(self.request(f"{ITEM}/reveal", "POST", csrf="1"), 401)
        self.assertEqual(self.request(f"{ITEM}/reveal", "POST", origin=ORIGIN), 403)
        self.assertEqual(self.request(ITEM, "PATCH", origin=ORIGIN, csrf="1",
                                      metadata={"Sec-Fetch-Site": "cross-site"}), 403)
        for cookie in ("unrelated=fixture", f"{COOKIE}; {COOKIE}", (COOKIE, COOKIE)):
            self.assertEqual(self.request(ITEM, cookie=cookie), 401)

        for provider_status, expected in ((401, 401), (503, 500)):
            self.auth.status = provider_status
            self.assertEqual(self.request(ITEM), expected)
            self.assertEqual(self.request(ITEM, "DELETE", origin=ORIGIN, csrf="1"), expected)
        self.assertFalse(self.storage.seen or self.documents.seen)

    def test_only_canonical_human_methods_paths_and_queries_are_forwarded(self):
        search = f"{TEAM}/items?search=synthetic%20name"
        self.assertEqual(self.request(search), 200)
        self.assertEqual(self.storage.seen.pop()[1], search)
        self.auth.seen.clear()
        for method, path, status in (
            ("GET", f"{TEAM}/items?search=x&search=y", 400),
            ("POST", search, 400),
            ("GET", f"{ITEM}/username?search=x", 400),
            ("GET", f"{ITEM}?", 400),
            ("GET", ITEM.replace("/items/", "//items/"), 400),
            ("GET", ITEM.replace("/items/", "/%69tems/"), 400),
            ("GET", ITEM.replace("/passwords/", "/Passwords/"), 404),
            ("GET", f"{TEAM}/", 404),
            ("GET", f"{TEAM}/agent-access-requests", 404),
            ("GET", f"/dss/passwords/agent/teams/{UUID}/items", 404),
            ("DELETE", f"/dss/internal/passwords/teams/{UUID}", 404),
            ("DELETE", f"/dss/v1/internal/passwords/teams/{UUID}", 404),
            ("GET", ITEM.removeprefix("/dss"), 404),
            ("GET", ITEM.replace("/dss/", "/dss/v1/"), 404),
            ("GET", "/_workspace/authorize-storage-read", 404),
            ("GET", f"{ITEM}/totp/code", 404),
            ("OPTIONS", ITEM, 404),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method, origin=ORIGIN, csrf="1"), status)
        self.assertFalse(self.auth.seen or self.storage.seen or self.documents.seen)

    def test_import_streams_at_the_upstream_limit_and_errors_stay_private(self):
        path = f"{TEAM}/imports/{UUID}/items"
        body = b"x" * (4 * 1024 * 1024)
        self.storage.status = 409
        self.assertEqual(self.request(path, "POST", origin=ORIGIN, csrf="1", body=body, stream=True), 409)
        self.assertEqual(len(self.storage.seen.pop()[3]), len(body))
        self.auth.seen.clear()
        self.assertEqual(self.request(path, "POST", origin=ORIGIN, csrf="1", length=len(body) + 1), 413)
        self.assertEqual(self.request(f"{TEAM}/items", body=b"unexpected"), 400)
        self.assertFalse(self.auth.seen or self.storage.seen)
        self.assertEqual(list((self.root / "body").iterdir()), [])
        self.assertEqual(list((self.root / "proxy").iterdir()), [])

        # An upstream connection that closes early normally logs the original URI.
        self.storage.status = None
        self.assertEqual(self.request(f"{TEAM}/items?search=fixture-query"), 502)
        for marker in (TOKEN, "fixture-query", "synthetic-only"):
            self.assertNotIn(marker, (self.root / "nginx.log").read_text())
