"""End-to-end check of the Calendar routes in a rendered gateway.

Render an installation with this component, mail, route-all and
browser-graphql (`kubectl kustomize <overlay>`), write the data of the
`workspace-gateway-nginx` and `workspace-meeting-routes` ConfigMaps to two
directories, then run in a Linux container with Nginx:

    WORKSPACE_GATEWAY_CONF_D=<dir> WORKSPACE_GATEWAY_ROUTES=<dir> \
        python3 test_gateway.py

Nginx (`WORKSPACE_NGINX_BIN`, default `nginx`) serves the files with every
service replaced by a recording mock on its own loopback address.
"""

import http.client
import http.server
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path

ORIGIN = "https://workspace.example.test"
TOKEN = "aaa.bbb.ccc"
UUID = "0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b"
OTHER = "0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6c"
# Host, loopback address and port of every upstream the rendered files name.
SERVICES = {
    "workspace-auth": ("127.0.0.2", 8080),
    "workspace-documents": ("127.0.0.3", 8080),
    "workspace-storage": ("127.0.0.4", 8080),
    "workspace-notification": ("127.0.0.5", 8080),
    "workspace-connection-gateway": ("127.0.0.6", 8080),
    "workspace-livekit": ("127.0.0.7", 7880),
    "workspace-sync": ("127.0.0.8", 8081),
    "workspace-agents": ("127.0.0.9", 8101),
    "workspace-lexical": ("127.0.0.10", 8096),
    "workspace-static-files": ("127.0.0.11", 8080),
    "workspace-unfurl": ("127.0.0.12", 8080),
    "workspace-image-proxy": ("127.0.0.13", 8080),
    "workspace-drive-preview": ("127.0.0.14", 8090),
    "workspace-email": ("127.0.0.15", 8080),
    "workspace-calendar": ("127.0.0.16", 8080),
    "workspace-ai-editing": ("127.0.0.17", 8080),
    "workspace-sales": ("127.0.0.18", 8080),
}
PUBLIC = "/calendar/scheduling/public"


class Recorder(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def handle_any(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        headers = {k.lower(): v for k, v in self.headers.items()}
        self.server.seen.append((self.command, self.path, headers, body))
        status = self.server.answer(self.command, self.path, headers)
        payload = json.dumps({"service": self.server.name}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload) if status != 204 else 0))
        self.send_header("Set-Cookie", "upstream=1")
        self.send_header("Cache-Control", "public, max-age=600")
        self.end_headers()
        if status != 204 and self.command != "HEAD":
            self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = handle_any


def auth_answer(method, path, headers):
    if headers.get("x-workspace-session-token") != TOKEN:
        return 401
    origin = headers.get("origin")
    if path == "/_workspace/session/check":
        return 204 if origin == ORIGIN else 401
    if path == "/_workspace/session/check-read":
        if origin:
            return 204 if origin == ORIGIN else 401
        same_origin = (
            headers.get("sec-fetch-site") == "same-origin"
            and headers.get("sec-fetch-mode") in ("cors", "same-origin")
            and headers.get("sec-fetch-dest") == "empty"
        )
        return 204 if same_origin else 401
    return 404


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Gateway(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        conf_d = Path(os.environ["WORKSPACE_GATEWAY_CONF_D"])
        routes = Path(os.environ["WORKSPACE_GATEWAY_ROUTES"])
        cls.tmp = Path(tempfile.mkdtemp())
        cls.port = free_port()
        out_conf, out_routes = cls.tmp / "conf.d", cls.tmp / "routes"
        out_conf.mkdir()
        out_routes.mkdir()

        def rewrite(text):
            text = text.replace("/etc/nginx/conf.d/", f"{out_conf}/")
            text = text.replace("/etc/nginx/workspace-routes/", f"{out_routes}/")
            for host, (ip, _) in SERVICES.items():
                text = re.sub(rf"\b{re.escape(host)}:", f"{ip}:", text)
            return text.replace("listen 8080;", f"listen 127.0.0.1:{cls.port};")

        for src, dst in ((conf_d, out_conf), (routes, out_routes)):
            for f in src.iterdir():
                (dst / f.name).write_text(rewrite(f.read_text()))
        (cls.tmp / "html" / "app").mkdir(parents=True)
        (cls.tmp / "html" / "app" / "index.html").write_text("app")
        conf = (out_conf / "default.conf").read_text()
        (out_conf / "default.conf").write_text(
            conf.replace("root /usr/share/nginx/html;", f"root {cls.tmp / 'html'};")
        )
        (cls.tmp / "nginx.conf").write_text(
            f"""
            pid {cls.tmp}/nginx.pid;
            error_log {cls.tmp}/error.log;
            events {{}}
            http {{
                access_log off;
                client_body_temp_path {cls.tmp}/body;
                proxy_temp_path {cls.tmp}/proxy;
                include {out_conf}/*.conf;
            }}
            """
        )

        cls.mocks = {}
        for name, (ip, port) in SERVICES.items():
            server = http.server.ThreadingHTTPServer((ip, port), Recorder)
            server.name, server.seen = name, []
            server.answer = auth_answer if name == "workspace-auth" else (lambda *_: 200)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            cls.mocks[name] = server

        nginx = os.environ.get("WORKSPACE_NGINX_BIN", "nginx")
        check = subprocess.run(
            [nginx, "-t", "-p", str(cls.tmp), "-c", str(cls.tmp / "nginx.conf")],
            capture_output=True,
            text=True,
        )
        assert check.returncode == 0, check.stderr
        cls.proc = subprocess.Popen([nginx, "-p", str(cls.tmp), "-c", str(cls.tmp / "nginx.conf"), "-g", "daemon off;"])
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", cls.port), 0.1).close()
                break
            except OSError:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait()
        for server in cls.mocks.values():
            server.shutdown()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        for server in self.mocks.values():
            server.seen.clear()

    def request(self, path, method="GET", cookie=True, origin=ORIGIN, site=None, mode="cors", dest="empty", headers=None, body=None):
        h = {}
        if cookie:
            h["Cookie"] = f"macro-access-token={TOKEN}"
        if origin:
            h["Origin"] = origin
        if site:
            h.update({"Sec-Fetch-Site": site, "Sec-Fetch-Mode": mode, "Sec-Fetch-Dest": dest})
        h.update(headers or {})
        if body is None and method not in ("GET", "HEAD"):
            body = b"{}"
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request(method, path, body=body, headers=h)
        response = conn.getresponse()
        response.read()
        conn.close()
        return response

    def served_by(self):
        hits = [name for name, s in self.mocks.items() if name != "workspace-auth" and s.seen]
        return hits[0] if len(hits) == 1 else hits

    def last(self, service):
        return self.mocks[service].seen[-1]

    def checks(self):
        return [path for _, path, _, _ in self.mocks["workspace-auth"].seen]

    def test_reads_use_the_read_verifier(self):
        for path in (
            "/calendar/calendars",
            f"/calendar/events/{UUID}/provider-url",
            f"/calendar/replacements/{UUID}",
            "/calendar/team-sharing",
            "/calendar/availability-calendars",
            "/calendar/time-zone",
            "/calendar/scheduling/settings",
            "/calendar/scheduling/bookings?from=2026-12-01T00%3A00%3A00Z&to=2026-12-31T00%3A00%3A00Z",
            f"/calendar/scheduling/bookings/{UUID}/slots?date=2026-12-08",
            "/calendar/caldav/accounts",
            "/calendar/caldav/delivery-failures",
        ):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(path, origin=None, site="same-origin")
                self.assertEqual(response.status, 200)
                self.assertEqual(self.served_by(), "workspace-calendar")
                self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
                method, forwarded, headers, _ = self.last("workspace-calendar")
                self.assertEqual((method, forwarded), ("GET", path))
                self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertIsNone(response.getheader("Set-Cookie"))

    def test_writes_need_the_exact_origin(self):
        for method, path in (
            ("POST", "/calendar/events"),
            ("PATCH", f"/calendar/events/{UUID}"),
            ("DELETE", f"/calendar/events/{UUID}"),
            ("PUT", f"/calendar/events/{UUID}/rsvp"),
            ("POST", f"/calendar/events/{UUID}/guests"),
            ("POST", f"/calendar/events/{UUID}/copy"),
            ("POST", f"/calendar/events/{UUID}/replacement"),
            ("POST", f"/calendar/replacements/{UUID}/confirm"),
            ("DELETE", f"/calendar/replacements/{UUID}"),
            ("PUT", f"/calendar/calendars/{UUID}/color"),
            ("PUT", f"/calendar/join-requests/{UUID}"),
            ("PUT", "/calendar/team-sharing"),
            ("PUT", f"/calendar/availability-calendars/{UUID}"),
            ("PUT", "/calendar/time-zone"),
            ("PUT", "/calendar/scheduling/settings"),
            ("POST", "/calendar/scheduling/links"),
            ("PUT", f"/calendar/scheduling/links/{UUID}"),
            ("POST", "/calendar/scheduling/insights"),
            ("POST", f"/calendar/scheduling/bookings/{UUID}/cancel"),
            ("POST", f"/calendar/caldav/delivery-failures/{UUID}/retry"),
        ):
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method).status, 200)
                self.assertEqual(self.served_by(), "workspace-calendar")
                self.assertEqual(self.checks(), ["/_workspace/session/check"])
                self.assertEqual(self.last("workspace-calendar")[:2], (method, path))
                self.setUp()
                self.assertEqual(self.request(path, method=method, origin="https://other.test").status, 401)
                self.assertEqual(self.served_by(), [])

    def test_unlisted_methods_are_refused_before_any_check(self):
        for method, path in (
            ("GET", "/calendar/events"),
            ("POST", "/calendar/calendars"),
            ("HEAD", "/calendar/calendars"),
            ("GET", f"/calendar/events/{UUID}"),
            ("DELETE", "/calendar/caldav/accounts"),
            ("GET", f"/calendar/caldav/delivery-failures/{UUID}/retry"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method).status, 405)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_private_routes_answer_404_before_any_check(self):
        for method, path in (
            ("PUT", f"/calendar/internal/caldav/accounts/{UUID}"),
            ("GET", f"/calendar/internal/caldav/accounts/{UUID}"),
            ("DELETE", f"/calendar/internal/caldav/accounts/{UUID}"),
            ("PUT", f"/internal/caldav/accounts/{UUID}"),
            ("POST", "/calendar/notifications"),
            ("GET", "/calendar/docs/"),
            ("GET", "/calendar/api-doc/openapi.json"),
            ("GET", "/calendar/health"),
            ("GET", "/calendar/"),
            ("GET", "/calendar"),
            # DSS serves the event lists; they are not calendar_service routes.
            ("GET", "/calendar/calendar-events"),
            ("GET", "/calendar/calendar-events/team"),
            ("GET", "/calendar/events/not-a-uuid/provider-url"),
            ("GET", "/calendar/scheduling/public"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method).status, 404)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_signed_out_and_program_requests_are_refused(self):
        self.assertEqual(self.request("/calendar/calendars", cookie=False).status, 401)
        self.assertEqual(self.request("/calendar/events", method="POST", cookie=False).status, 401)
        self.assertEqual(
            self.request("/calendar/events", method="POST", headers={"X-Macro-Code-Execution": "1"}).status, 403
        )
        self.assertEqual(self.served_by(), [])

    def test_only_allowlisted_headers_and_checked_cookie_reach_the_service(self):
        self.request(
            "/calendar/events",
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer other.token.value",
                "X-Internal-Auth-Key": "k",
                "X-Internal-Macro-User-Id": "macro|someone@example.test",
                "X-Macro-User-Api-Key": "k",
                "Cookie": f"macro-access-token={TOKEN}; other=1",
                "traceparent": "00-abc-def-01",
            },
        )
        _, _, headers, body = self.last("workspace-calendar")
        for name in ("authorization", "x-internal-auth-key", "x-internal-macro-user-id", "x-macro-user-api-key"):
            self.assertNotIn(name, headers)
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        self.assertEqual(headers["content-type"], "application/json")
        self.assertEqual(headers["traceparent"], "00-abc-def-01")
        self.assertEqual(body, b"{}")

    def test_query_credentials_and_encoded_paths_are_refused(self):
        for path in (
            "/calendar/calendars?macro-api-token=x",
            "/calendar/calendars?a=1&macro-api-token=x",
            "/calendar/calendars?%6dacro-api-token=x",
            "/calendar/calendars?bare",
            "/calendar/time%2Dzone",
            f"{PUBLIC}/{UUID}?macro-api-token=x",
        ):
            with self.subTest(path=path):
                self.assertEqual(self.request(path).status, 400)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_public_booking_reads_are_anonymous(self):
        credentials = {
            "Authorization": "Bearer other.token.value",
            "X-Internal-Auth-Key": "k",
            "X-Macro-User-Api-Key": "k",
        }
        for path in (
            f"{PUBLIC}/{UUID}",
            f"{PUBLIC}/{UUID}/{OTHER}/slots?date=2026-12-08&timeZone=Europe%2FBerlin",
            f"{PUBLIC}/bookings/{UUID}/slots?date=2026-12-08",
            f"{PUBLIC}/bookings/{UUID}",
        ):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(path, origin="https://elsewhere.test", headers=credentials)
                self.assertEqual(response.status, 200)
                self.assertEqual(self.served_by(), "workspace-calendar")
                self.assertEqual(self.checks(), [])
                method, forwarded, headers, _ = self.last("workspace-calendar")
                self.assertEqual((method, forwarded), ("GET", path))
                for name in ("cookie", "authorization", "x-internal-auth-key", "x-macro-user-api-key", "origin"):
                    self.assertNotIn(name, headers)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertIsNone(response.getheader("Set-Cookie"))

    def test_only_a_receipt_read_carries_the_booking_token(self):
        bearer = f"Bearer {OTHER}"
        self.request(f"{PUBLIC}/bookings/{UUID}", cookie=False, headers={"Authorization": bearer})
        self.assertEqual(self.last("workspace-calendar")[2]["authorization"], bearer)
        self.request(f"{PUBLIC}/bookings/{UUID}/slots?date=2026-12-08", cookie=False, headers={"Authorization": bearer})
        self.assertNotIn("authorization", self.last("workspace-calendar")[2])
        self.request(f"{PUBLIC}/{UUID}", cookie=False, headers={"Authorization": bearer})
        self.assertNotIn("authorization", self.last("workspace-calendar")[2])

    def test_public_booking_writes_need_no_session(self):
        # Two writes only: the write budget is small (see the rate tests).
        for path in (f"{PUBLIC}/{UUID}/{OTHER}/book", f"{PUBLIC}/bookings/{UUID}/cancel"):
            with self.subTest(path=path):
                self.setUp()
                body = json.dumps({"token": OTHER}).encode()
                response = self.request(
                    path,
                    method="POST",
                    origin="https://elsewhere.test",
                    headers={"Content-Type": "application/json"},
                    body=body,
                )
                self.assertEqual(response.status, 200)
                self.assertEqual(self.served_by(), "workspace-calendar")
                self.assertEqual(self.checks(), [])
                method, forwarded, headers, forwarded_body = self.last("workspace-calendar")
                self.assertEqual((method, forwarded, forwarded_body), ("POST", path, body))
                self.assertEqual(headers["content-type"], "application/json")
                self.assertNotIn("cookie", headers)

    def test_public_booking_bodies_are_capped(self):
        path = f"{PUBLIC}/{UUID}/{OTHER}/book"
        response = self.request(path, method="POST", cookie=False, body=b"x" * (129 * 1024))
        self.assertEqual(response.status, 413)
        self.assertEqual(self.served_by(), [])

    def test_unlisted_public_routes_answer_404(self):
        for method, path in (
            ("GET", f"{PUBLIC}/{UUID}/{OTHER}/book"),
            ("POST", f"{PUBLIC}/{UUID}"),
            ("POST", f"{PUBLIC}/{UUID}/{OTHER}/slots"),
            ("GET", f"{PUBLIC}/bookings/{UUID}/cancel"),
            ("GET", f"{PUBLIC}/bookings/{UUID}/manage"),
            ("POST", f"{PUBLIC}/bookings/{UUID}/approve"),
            ("GET", f"{PUBLIC}/not-a-uuid"),
            ("GET", f"{PUBLIC}/"),
            ("DELETE", f"{PUBLIC}/bookings/{UUID}"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method, cookie=False).status, 404)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    # Named to run last: they exhaust the per-client budgets.
    def test_zz_public_booking_writes_are_rate_limited(self):
        path = f"{PUBLIC}/{UUID}/{OTHER}/book"
        statuses = [self.request(path, method="POST", cookie=False).status for _ in range(20)]
        self.assertIn(429, statuses)
        self.assertLessEqual(len(self.mocks["workspace-calendar"].seen), 6)
        self.assertEqual(set(statuses), {200, 429})

    def test_zz_public_booking_reads_are_rate_limited(self):
        path = f"{PUBLIC}/{UUID}"
        statuses = [self.request(path, cookie=False).status for _ in range(60)]
        self.assertIn(429, statuses)
        self.assertLessEqual(len(self.mocks["workspace-calendar"].seen), 25)
        # Signed-in routes keep their own path: no booking budget applies.
        self.setUp()
        response = self.request("/calendar/calendars", origin=None, site="same-origin")
        self.assertEqual(response.status, 200)


if __name__ == "__main__":
    unittest.main()
