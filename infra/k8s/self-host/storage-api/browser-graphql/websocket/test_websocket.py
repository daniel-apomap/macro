"""Exercise the release Nginx config with a real WebSocket client and peer."""

import base64
import http
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import unittest

from websockets.exceptions import InvalidStatus
from websockets.sync.client import unix_connect
from websockets.sync.server import serve


ROOT = Path(__file__).resolve().parent
PUBLIC = "/dss/items/soup/graphql/ws"
PRIVATE = PUBLIC + "/workspace"
ORIGIN = "https://workspace.example.test"
PROTOCOL = "graphql-transport-ws"
COOKIE = "macro-access-token=fixture.session.token"
SPOOFED = {
    "Authorization": "Bearer not-the-cookie",
    "X-Internal-Auth-Key": "fixture-internal-key",
    "X-Document-Storage-Service-Auth-Key": "fixture-storage-key",
    "X-Workspace-Session-Token": "not-the-cookie",
    "X-Macro-User-Api-Key": "fixture-user-key",
    "X-Macro-Bot-Token": "fixture-bot",
    "X-Macro-Harness-Token": "fixture-harness",
    "X-Macro-User-Id": "untrusted-actor",
    "X-Macro-Code-Execution": "1",
    "X-Forwarded-For": "192.0.2.1",
}


class WebSocketProxyTest(unittest.TestCase):
    def setUp(self):
        self.upgrades = []
        self.completed = threading.Event()
        self.storage_status = http.HTTPStatus.SWITCHING_PROTOCOLS
        storage = serve(
            self.subscription,
            "127.0.0.1",
            0,
            process_request=self.check_upgrade,
            process_response=self.set_cookie,
            subprotocols=[PROTOCOL],
        )
        thread = threading.Thread(target=storage.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 4)
        self.addCleanup(storage.socket.close)
        self.addCleanup(storage.shutdown)

        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.start_proxy(root, storage.socket.getsockname()[1])

    def start_proxy(self, root, port):
        upstream = f"127.0.0.1:{port}"
        routes = (ROOT / "storage-websocket.conf").read_text().replace(
            "workspace-storage:8080", upstream
        )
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
                include {ROOT.parent}/session-token.conf;
                server {{
                    listen unix:{self.socket};
                    {routes}
                    location / {{ return 404; }}
                }}
            }}
        """)
        command = [
            os.environ.get("WORKSPACE_NGINX_BIN", "nginx"),
            "-p", str(root), "-c", str(cfg),
        ]
        subprocess.run(command, check=True)
        self.addCleanup(subprocess.run, [*command, "-s", "stop"], check=True)

    def check_upgrade(self, connection, request):
        self.upgrades.append(request)
        if request.path != PRIVATE:
            return connection.respond(http.HTTPStatus.NOT_FOUND, "wrong path")
        if request.headers.get("Origin") != ORIGIN:
            return connection.respond(http.HTTPStatus.UNAUTHORIZED, "wrong origin")
        if self.storage_status != http.HTTPStatus.SWITCHING_PROTOCOLS:
            return connection.respond(self.storage_status, "upgrade rejected")

    @staticmethod
    def set_cookie(_connection, _request, response):
        response.headers["Set-Cookie"] = "backend=unwanted; HttpOnly"

    def subscription(self, client):
        self.assertEqual(json.loads(client.recv(timeout=4)), {"type": "connection_init"})
        client.send(json.dumps({"type": "connection_ack"}))
        op = json.loads(client.recv(timeout=4))
        self.assertEqual(op["type"], "subscribe")
        self.assertEqual(op["payload"]["operationName"], "WorkFeedUpdates")
        client.send(json.dumps({
            "type": "next",
            "id": op["id"],
            "payload": {"data": {"workFeedUpdates": [{"__typename": "WorkFeedInvalidated"}]}},
        }))
        self.assertEqual(json.loads(client.recv(timeout=4)), {"type": "complete", "id": op["id"]})
        self.completed.set()

    def connection(self):
        sock = socket.socket(socket.AF_UNIX)
        sock.settimeout(4)
        sock.connect(self.socket)
        return sock

    def upgrade(self, *, origin=ORIGIN, path=PUBLIC, extra=None):
        return unix_connect(
            self.socket,
            uri=f"ws://localhost{path}",
            proxy=None,
            origin=origin,
            subprotocols=[PROTOCOL],
            additional_headers={
                "Cookie": f"better-auth.session_token=fixture; {COOKIE}; other=1",
                **(extra or {}),
            },
            open_timeout=4,
            close_timeout=4,
        )

    def request(self, path=PUBLIC, method="GET", cookies=(COOKIE,), **overrides):
        with self.connection() as sock:
            client = http.client.HTTPConnection("localhost", timeout=4)
            client.sock = sock
            client.putrequest(method, path)
            headers = {
                "Connection": "keep-alive, Upgrade",
                "Upgrade": "websocket",
                "Origin": ORIGIN,
                "Sec-WebSocket-Key": base64.b64encode(os.urandom(16)).decode("ascii"),
                "Sec-WebSocket-Version": "13",
                "Sec-WebSocket-Protocol": PROTOCOL,
                **SPOOFED,
                **overrides,
            }
            for name, value in headers.items():
                if value is not None:
                    client.putheader(name, value)
            for cookie in cookies:
                client.putheader("Cookie", cookie)
            client.endheaders()
            response = client.getresponse()
            client.close()
            return response.status

    def test_only_the_exact_cookie_upgrade_reaches_dss(self):
        self.assertEqual(self.request(method="POST"), 405)
        self.assertEqual(self.request(method="HEAD"), 405)
        self.assertEqual(self.request(path=PRIVATE), 404)
        self.assertEqual(self.request(path=f"{PUBLIC}?macro-api-token=other"), 400)
        self.assertEqual(self.request(path=f"{PUBLIC}?"), 400)
        self.assertEqual(self.request(path=PUBLIC.replace("/ws", "/%77s")), 400)
        self.assertEqual(self.request(Connection="keep-alive"), 400)
        self.assertEqual(self.request(Upgrade=None), 400)
        self.assertEqual(self.request(**{"Sec-WebSocket-Protocol": "graphql-ws"}), 400)
        self.assertEqual(self.request(**{"Content-Length": "2"}), 400)
        self.assertEqual(self.request(cookies=()), 401)
        self.assertEqual(self.request(cookies=(f"{COOKIE}; {COOKIE}",)), 401)
        self.assertEqual(self.request(cookies=(COOKIE, COOKIE)), 401)
        self.assertEqual(self.upgrades, [])

    def test_negotiates_and_relays_graphql_without_forwarding_credentials(self):
        with self.upgrade(extra=SPOOFED) as client:
            self.assertEqual(client.subprotocol, PROTOCOL)
            self.assertIn("permessage-deflate", client.response.headers["Sec-WebSocket-Extensions"])
            self.assertNotIn("Set-Cookie", client.response.headers)
            client.send(json.dumps({"type": "connection_init"}))
            self.assertEqual(json.loads(client.recv(timeout=4)), {"type": "connection_ack"})
            client.send(json.dumps({
                "id": "feed",
                "type": "subscribe",
                "payload": {
                    "operationName": "WorkFeedUpdates",
                    "query": "subscription WorkFeedUpdates { workFeedUpdates { __typename } }",
                },
            }))
            event = json.loads(client.recv(timeout=4))
            self.assertEqual((event["type"], event["id"]), ("next", "feed"))
            self.assertEqual(event["payload"]["data"]["workFeedUpdates"], [
                {"__typename": "WorkFeedInvalidated"},
            ])
            client.send(json.dumps({"type": "complete", "id": "feed"}))

        self.assertTrue(self.completed.wait(4), "DSS peer did not receive client completion")
        self.assertEqual(len(self.upgrades), 1)
        request = self.upgrades[0]
        self.assertEqual(request.path, PRIVATE)
        self.assertEqual(request.headers["Cookie"], COOKIE)
        self.assertEqual(request.headers["Origin"], ORIGIN)
        for name in SPOOFED:
            self.assertNotIn(name, request.headers)

    def test_dss_denial_never_falls_back(self):
        for origin in (None, "https://other.example.test"):
            with self.assertRaises(InvalidStatus) as response:
                self.upgrade(origin=origin)
            self.assertEqual(response.exception.response.status_code, 401)
        for status in (http.HTTPStatus.SERVICE_UNAVAILABLE, http.HTTPStatus.NOT_FOUND):
            self.storage_status = status
            with self.assertRaises(InvalidStatus) as response:
                self.upgrade()
            self.assertEqual(response.exception.response.status_code, status)
        self.assertEqual([request.path for request in self.upgrades], [PRIVATE] * 4)


if __name__ == "__main__":
    unittest.main()
