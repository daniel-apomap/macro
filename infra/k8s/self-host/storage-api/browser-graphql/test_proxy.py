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
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        routes = (ROOT / "storage-graphql.conf").read_text()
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
                server {{
                    listen unix:{self.socket};
                    {routes}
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

    def request(self, path=PATH, cookie=f"a=1; macro-access-token={TOKEN}; b=2", method="POST"):
        client = http.client.HTTPConnection("localhost", timeout=4)
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(4)
            sock.connect(self.socket)
            client.sock = sock
            client.putrequest(method, path)
            for value in cookie if isinstance(cookie, tuple) else (cookie,):
                client.putheader("Cookie", value)
            client.putheader("Origin", ORIGIN)
            client.putheader("Authorization", "Bearer unrelated")
            client.putheader("X-Internal-Auth-Key", "unrelated")
            client.putheader("X-Workspace-Session-Token", "unrelated")
            client.putheader("Content-Length", "2")
            client.endheaders(b"{}")
            response = client.getresponse()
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

    def test_only_the_exact_post_is_routed(self):
        self.assertEqual(self.request(cookie="a=1"), 401)
        valid, empty = f"macro-access-token={TOKEN}", "macro-access-token="
        for cookie in (empty, f"{valid}; {valid}", f"{empty}; {valid}",
                       f"{valid}; {empty}", (valid, valid)):
            with self.subTest(cookie=cookie):
                self.assertEqual(self.request(cookie=cookie), 401)
        self.assertEqual(self.request(path=f"{PATH}?unexpected=1"), 400)
        self.assertEqual(self.request(path="/_workspace/authorize-storage"), 404)
        self.assertEqual(self.request(method="GET"), 403)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)


if __name__ == "__main__":
    unittest.main()
