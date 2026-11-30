"""Run the collaboration route snippets in Nginx with loopback upstreams."""

import base64
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import unittest


ROOT = Path(__file__).resolve().parent
STORAGE_PROXY = ROOT.parents[1] / "storage-api/browser-graphql"
ORIGIN = "https://workspace.example.test"
TOKEN = "fixture.session.token"
COOKIE = f"macro-access-token={TOKEN}"
CHANNEL = "12345678-1234-1234-1234-123456789abc"
JOIN_LINK = f"/dss/channels/{CHANNEL}/join-link"
MESSAGES = f"/dss/messages/channel/{CHANNEL}"
PREFERENCES = "/notification/notification_settings"
CHECK = "/_workspace/session/check"
CHECK_READ = "/_workspace/session/check-read"
TRACEPARENT = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01"
TRACESTATE = "fixture=1"


class Upstream(BaseHTTPRequestHandler):
    def respond(self):
        length = int(self.headers.get("Content-Length", "0"))
        self.server.seen.append((self.path, self.headers, self.rfile.read(length)))
        status = self.server.status
        if self.server.verify:
            origin = self.headers.get("Origin")
            if self.path == "/auth/logout" and self.command == "POST":
                self.server.revoked = True
                status = 204
            else:
                fetch_read = (
                    self.path == CHECK_READ
                    and origin is None
                    and self.headers.get("Sec-Fetch-Site") == "same-origin"
                    and self.headers.get("Sec-Fetch-Mode") in ("cors", "same-origin")
                    and self.headers.get("Sec-Fetch-Dest") == "empty"
                )
                if (
                    self.path not in (CHECK, CHECK_READ)
                    or self.command != "GET"
                    or not (origin == ORIGIN or fetch_read)
                    or self.headers.get("X-Workspace-Session-Token") != TOKEN
                    or self.server.revoked
                ):
                    status = 401
        self.send_response(status)
        if not self.server.verify:
            self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("Expires", "Wed, 01 Jan 2031 00:00:00 GMT")
            self.send_header("Set-Cookie", "ignored=1")
        self.end_headers()

    do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = respond

    def log_message(self, *_):
        pass


class CollaborationProxyTest(unittest.TestCase):
    def setUp(self):
        self.auth = self.server(204, verify=True)
        self.storage = self.server(200)
        self.notification = self.server(200)
        self.gateway = self.server(200)
        # Stands in for the storage-api/route-all DSS default.
        self.default = self.server(404)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        routes = (ROOT / "collaboration.conf").read_text().replace(
            "/etc/nginx/workspace-routes/collaboration-session.inc",
            str(ROOT / "collaboration-session.inc"),
        )
        # Run the repository's shared auth subrequest config, not a second
        # fixture-specific proxy for the read verifier.
        includes = root / "storage-includes"
        includes.mkdir()
        for snippet in STORAGE_PROXY.glob("*.inc"):
            (includes / snippet.name).write_text(
                snippet.read_text().replace("/etc/nginx/workspace-routes/", f"{includes}/")
            )
        routes += (STORAGE_PROXY / "storage-graphql.conf").read_text().replace(
            "/etc/nginx/workspace-routes/", f"{includes}/"
        )
        for name, upstream in (
            ("workspace-auth", self.auth),
            ("workspace-storage", self.storage),
            ("workspace-notification", self.notification),
            ("workspace-connection-gateway", self.gateway),
        ):
            routes = routes.replace(f"{name}:8080", f"127.0.0.1:{upstream.server_port}")
        self.socket = str(root / "proxy.sock")
        cfg = root / "nginx.conf"
        cfg.write_text(f"""
            pid {root}/nginx.pid;
            error_log {root}/nginx.log;
            events {{}}
            http {{
                access_log off;
                client_body_temp_path {root}/body;
                proxy_temp_path {root}/proxy;
                fastcgi_temp_path {root}/fastcgi;
                uwsgi_temp_path {root}/uwsgi;
                scgi_temp_path {root}/scgi;
                include {STORAGE_PROXY}/session-token.conf;
                include {ROOT}/collaboration-http.conf;
                include {STORAGE_PROXY.parent}/route-all/dss-default-http.conf;
                server {{
                    listen unix:{self.socket};
                    add_header X-Content-Type-Options nosniff always;
                    {routes}
                    location @workspace-dss-read {{ proxy_pass http://127.0.0.1:{self.default.server_port}; }}
                    location @workspace-dss-write {{ proxy_pass http://127.0.0.1:{self.default.server_port}; }}
                    location = /auth/logout {{
                        proxy_pass http://127.0.0.1:{self.auth.server_port};
                    }}
                    location = /health {{ return 200; }}
                    location / {{ return 404; }}
                }}
            }}
        """)
        command = [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(cfg)]
        subprocess.run(command, check=True)
        self.addCleanup(subprocess.run, [*command, "-s", "stop"], check=True)

    def server(self, status, verify=False):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        server.seen = []
        server.status = status
        server.verify = verify
        server.revoked = False
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def request(
        self, path, *, method="GET", origin=ORIGIN, site="same-origin",
        mode="cors", dest="empty", cookie=COOKIE, upgrade=False,
    ):
        client = http.client.HTTPConnection("workspace.example.test", timeout=4)
        headers = {
            "Cookie": cookie,
            "Sec-Fetch-Site": site,
            "Sec-Fetch-Mode": mode,
            "Sec-Fetch-Dest": dest,
            "X-Internal-Auth-Key": "stripped",
            "Authorization": "Bearer stripped",
            "traceparent": TRACEPARENT,
            "tracestate": TRACESTATE,
        }
        if origin is not None:
            headers["Origin"] = origin
        if upgrade:
            headers.update({
                "Connection": "Upgrade",
                "Upgrade": "websocket",
                "Sec-WebSocket-Key": base64.b64encode(os.urandom(16)).decode("ascii"),
                "Sec-WebSocket-Version": "13",
            })
        body = None if method in ("GET", "HEAD") else b'{"content":"fixture"}'
        if body is not None:
            headers["Content-Type"] = "application/json"
        with socket.socket(socket.AF_UNIX) as stream:
            stream.settimeout(4)
            stream.connect(self.socket)
            client.sock = stream
            client.request(method, path, body=body, headers=headers)
            response = client.getresponse()
            response.read()
            return response

    def status(self, path, **kwargs):
        return self.request(path, **kwargs).status

    def assert_no_store(self, response):
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
        self.assertIsNone(response.getheader("Expires"))
        self.assertIsNone(response.getheader("Set-Cookie"))
        self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")

    def test_browser_get_without_origin_uses_shared_read_verifier(self):
        path = f"{MESSAGES}?selection=%7B%22limit%22%3A10%7D"
        for target, upstream in (
            (path, self.storage),
            (JOIN_LINK, self.storage),
            (f"{PREFERENCES}/channels", self.notification),
        ):
            with self.subTest(path=target):
                response = self.request(target, origin=None)
                self.assertEqual(response.status, 200)
                self.assert_no_store(response)
                check, headers, body = self.auth.seen.pop()
                self.assertEqual((check, body), (CHECK_READ, b""))
                self.assertIsNone(headers["Origin"])
                self.assertEqual(headers["Sec-Fetch-Site"], "same-origin")
                self.assertEqual(headers["Sec-Fetch-Mode"], "cors")
                self.assertEqual(headers["Sec-Fetch-Dest"], "empty")
                self.assertEqual(headers["X-Workspace-Session-Token"], TOKEN)
                self.assertIsNone(headers["Cookie"])

                received, headers, body = upstream.seen.pop()
                self.assertEqual((received, body), (target, b""))
                self.assertEqual(headers["Cookie"], COOKIE)
                self.assertEqual(headers["traceparent"], TRACEPARENT)
                self.assertEqual(headers["tracestate"], TRACESTATE)
                self.assertIsNone(headers["Authorization"])
                self.assertIsNone(headers["X-Internal-Auth-Key"])

    def test_writes_use_the_strict_verifier(self):
        settings = f"{PREFERENCES}/channels/{CHANNEL}"
        for target, method, upstream in (
            (MESSAGES, "POST", self.storage),
            (settings, "PATCH", self.notification),
        ):
            with self.subTest(path=target):
                response = self.request(target, method=method, origin=None)
                self.assertEqual(response.status, 401)
                self.assert_no_store(response)
                check, headers, body = self.auth.seen.pop()
                self.assertEqual((check, body), (CHECK, b""))
                self.assertIsNone(headers["Origin"])
                self.assertFalse(upstream.seen)

                response = self.request(target, method=method)
                self.assertEqual(response.status, 200)
                self.assert_no_store(response)
                check, headers, body = self.auth.seen.pop()
                self.assertEqual((check, body), (CHECK, b""))
                self.assertEqual(headers["Origin"], ORIGIN)
                received, headers, body = upstream.seen.pop()
                self.assertEqual(received, target)
                self.assertEqual(body, b'{"content":"fixture"}')
                self.assertEqual(headers["Cookie"], COOKIE)
                self.assertEqual(headers["traceparent"], TRACEPARENT)
                self.assertEqual(headers["tracestate"], TRACESTATE)

    def test_join_link_does_not_accept_other_sites_or_missing_session(self):
        # Reading the link can create the channel's code: only a same-origin
        # fetch from the app may do it, never a navigation or another site.
        for request in (
            {"origin": "https://other.example.test"},
            {"origin": "null"},
            {"origin": None, "site": "cross-site"},
            {"origin": None, "mode": "navigate", "dest": "document"},
        ):
            with self.subTest(**request):
                response = self.request(JOIN_LINK, **request)
                self.assertEqual(response.status, 401)
                self.assert_no_store(response)
                check, _, _ = self.auth.seen.pop()
                self.assertEqual(check, CHECK_READ)

        self.assertEqual(self.status(JOIN_LINK, origin=None, cookie=""), 401)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)

    def test_origin_mismatch_non_fetch_reads_and_logout_fail_closed(self):
        path = f"{MESSAGES}/timeline"
        wrong_origin = "https://other.example.test"
        for request in (
            {"origin": wrong_origin},
            {"origin": None, "site": "same-site"},
            {"origin": None, "mode": "navigate", "dest": "document"},
            {"origin": None, "mode": "no-cors", "dest": "image"},
        ):
            response = self.request(path, **request)
            self.assertEqual(response.status, 401)
            self.assert_no_store(response)
        check, headers, _ = self.auth.seen[0]
        self.assertEqual(check, CHECK_READ)
        self.assertEqual(headers["Origin"], wrong_origin)
        self.assertEqual(self.status(MESSAGES, method="POST", origin=wrong_origin), 401)
        check, headers, _ = self.auth.seen[-1]
        self.assertEqual(check, CHECK)
        self.assertEqual(headers["Origin"], wrong_origin)
        self.assertFalse(self.storage.seen)

        self.assertEqual(self.status(path, origin=None), 200)
        self.storage.seen.clear()
        self.auth.status = 503
        response = self.request(path, origin=None)
        self.assertEqual(response.status, 500)
        self.assert_no_store(response)
        self.auth.status = 204
        self.assertEqual(self.status("/auth/logout", method="POST"), 204)
        # Retain the old access cookie deliberately. The verifier, not a
        # client-side cookie clear or HTTP cache, revokes these requests.
        for target, method in (
            (path, "GET"),
            (MESSAGES, "POST"),
            (JOIN_LINK, "GET"),
            (f"{PREFERENCES}/channels", "GET"),
        ):
            response = self.request(target, method=method, origin=None if method == "GET" else ORIGIN)
            self.assertEqual(response.status, 401)
            self.assert_no_store(response)
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.notification.seen)

    def test_query_credentials_and_internal_routes_never_reach_an_upstream(self):
        for query in ("macro-api-token=bad", "macro%2dapi%2dtoken=bad", "limit=10&%6dacro-api-token=bad"):
            self.assertEqual(self.status(f"{MESSAGES}?{query}"), 400)
        for path in (
            MESSAGES.replace("/messages/", "/%6dessages/"),
            MESSAGES.replace("/messages/", "/internal/../messages/"),
            MESSAGES.replace("/messages/", "//messages/"),
        ):
            self.assertEqual(self.status(path), 400)
        for path in (
            "/_workspace/authorize-collaboration",
            "/_workspace/authorize-storage",
            "/_workspace/authorize-storage-read",
            CHECK,
            CHECK_READ,
            "/connection-gateway/message/batch_send",
            f"/connection-gateway/track/channel/{CHANNEL}",
            "/connection-gateway/docs",
            "/notification",
            "/notification/device/register",
            f"/dss/messages/document/{CHANNEL}",
            "/dss/internal/channels",
        ):
            self.assertEqual(self.status(path), 404, path)
        self.assertEqual(self.status(MESSAGES, cookie=f"{COOKIE}; {COOKIE}"), 401)
        for method, path in (
            ("GET", "/notification/user_notifications/item/bulk"),
            ("GET", "/notification/user_notifications/preferences/channel_mention/disable"),
            ("DELETE", f"{PREFERENCES}/sections"),
        ):
            response = self.request(path, method=method)
            self.assertEqual(response.status, 405, f"{method} {path}")
            self.assert_no_store(response)
        self.assertFalse(any(s.seen for s in (self.auth, self.storage, self.gateway, self.notification)))

        # Under /dss, an unlisted path or method goes to the route-all DSS
        # default, which applies its own verifiers, instead of 404 or 405.
        unlisted = (
            ("GET", f"/dss/channels/{CHANNEL}/bots"),
            ("GET", "/dss/channels/Activity"),
            ("GET", f"{MESSAGES}/typing"),
            ("POST", JOIN_LINK),
            ("PUT", f"{MESSAGES}/timeline"),
            ("POST", "/dss/comms/channels"),
        )
        for method, path in unlisted:
            self.request(path, method=method)
        self.assertEqual([route for route, _, _ in self.default.seen], [path for _, path in unlisted])
        self.assertFalse(any(s.seen for s in (self.auth, self.storage, self.gateway, self.notification)))
        self.assertIsNone(self.request("/health").getheader("Cache-Control"))

    def test_only_the_exact_websocket_upgrade_is_forwarded(self):
        path = "/connection-gateway"
        self.assertEqual(self.status(path), 426)
        self.assertEqual(self.status(path, method="POST", upgrade=True), 405)
        self.assertEqual(self.status(path, upgrade=True, cookie=""), 401)
        self.assertEqual(self.status(f"{path}?macro-api-token=bad", upgrade=True), 400)
        self.assertEqual(self.status("/%63onnection-gateway", upgrade=True), 400)
        self.assertFalse(self.gateway.seen)
        response = self.request(path, upgrade=True)
        self.assertEqual(response.status, 200)
        self.assert_no_store(response)
        route, headers, body = self.gateway.seen.pop()
        self.assertEqual((route, body), (path, b""))
        self.assertEqual(headers["Cookie"], COOKIE)
        self.assertEqual(headers["Origin"], ORIGIN)
        self.assertEqual(headers["Upgrade"], "websocket")
        self.assertEqual(headers["traceparent"], TRACEPARENT)
        self.assertIsNone(headers["Authorization"])
        self.assertIsNone(headers["X-Internal-Auth-Key"])


if __name__ == "__main__":
    unittest.main()
