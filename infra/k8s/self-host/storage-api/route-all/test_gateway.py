"""End-to-end check of a rendered gateway with route-all.

Render the installation (`kubectl kustomize <overlay>`), write the data of the
`workspace-gateway-nginx` and `workspace-meeting-routes` ConfigMaps to two
directories, then run:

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
SERVICES = {
    "workspace-auth": "127.0.0.2",
    "workspace-documents": "127.0.0.3",
    "workspace-storage": "127.0.0.4",
    "workspace-notification": "127.0.0.5",
    "workspace-connection-gateway": "127.0.0.6",
    "workspace-livekit": "127.0.0.7",
    "workspace-sync": "127.0.0.8",
}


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
            for host, ip in SERVICES.items():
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
        for name, ip in SERVICES.items():
            port = 7880 if name == "workspace-livekit" else (8081 if name == "workspace-sync" else 8080)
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

    # Unclaimed routes now reach upstream DSS.

    def test_unclaimed_read_goes_to_storage_with_read_check(self):
        response = self.request("/dss/saved_views/views", origin=None, site="same-origin")
        self.assertEqual(response.status, 200)
        self.assertEqual(self.served_by(), "workspace-storage")
        self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
        method, path, headers, _ = self.last("workspace-storage")
        self.assertEqual((method, path), ("GET", "/dss/saved_views/views"))
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")

    def test_unclaimed_write_needs_exact_origin(self):
        self.assertEqual(self.request("/dss/insights/x", method="POST", body=b"{}").status, 200)
        self.assertEqual(self.served_by(), "workspace-storage")
        self.assertEqual(self.checks(), ["/_workspace/session/check"])
        self.setUp()
        self.assertEqual(self.request("/dss/insights/x", method="POST", origin="https://other.test", body=b"{}").status, 401)
        self.assertEqual(self.served_by(), [])

    def test_reads_refuse_other_sites_and_navigations(self):
        for kwargs in ({"site": "cross-site"}, {"site": "same-origin", "mode": "navigate", "dest": "document"}):
            with self.subTest(**kwargs):
                self.assertEqual(self.request("/dss/crm/settings", origin=None, **kwargs).status, 401)
        self.assertEqual(self.served_by(), [])

    def test_signed_out_and_program_requests_are_refused(self):
        self.assertEqual(self.request("/dss/crm/settings", cookie=False).status, 401)
        self.assertEqual(self.request("/dss/x", method="POST", headers={"X-Macro-Code-Execution": "1"}).status, 403)
        self.assertEqual(self.served_by(), [])

    def test_only_allowlisted_headers_and_checked_cookie_reach_storage(self):
        self.request(
            "/dss/companies",
            headers={
                "Authorization": "Bearer other.token.value",
                "X-Internal-Auth-Key": "k",
                "X-Macro-User-Api-Key": "k",
                "X-Macro-Bot-Token": "k",
                "Cookie": f"macro-access-token={TOKEN}; other=1",
                "X-Macro-CRM-Access-Signal": "1",
                "traceparent": "00-abc-def-01",
            },
        )
        _, _, headers, _ = self.last("workspace-storage")
        for name in ("authorization", "x-internal-auth-key", "x-macro-user-api-key", "x-macro-bot-token"):
            self.assertNotIn(name, headers)
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        self.assertEqual(headers["x-macro-crm-access-signal"], "1")
        self.assertEqual(headers["traceparent"], "00-abc-def-01")

    def test_query_credentials_are_refused(self):
        for query in ("macro-api-token=x", "a=1&macro-api-token=x", "macro%2Dapi%2Dtoken=x", "%6dacro-api-token=x"):
            with self.subTest(query=query):
                self.assertEqual(self.request(f"/dss/companies?{query}").status, 400)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.request("/dss/companies?filter%5B0%5D=a&limit=5").status, 200)

    def test_private_dss_routes_stay_unreachable(self):
        for method, path in (
            ("GET", "/dss/internal/documents"),
            ("POST", "/dss/v1/internal/notifications/x"),
            ("POST", f"/dss/channels/internal/x"),
            ("GET", "/dss/crm/sync_service/document/x"),
            ("POST", "/dss/sync_service/document/x/initialize"),
            ("GET", "/dss/docs/"),
            ("GET", "/dss/api-doc/openapi.json"),
            ("POST", "/dss/cal/webhook"),
            ("GET", "/dss/passwords/items"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method, body=b"{}" if method != "GET" else None).status, 404)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_responses_are_private_and_drop_upstream_cookies(self):
        response = self.request("/dss/companies")
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
        self.assertIsNone(response.getheader("Set-Cookie"))
        self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")

    # Namespaces owned by components send unlisted pairs to DSS.

    def test_crm_and_channel_namespaces_fall_back_to_storage(self):
        cases = [
            ("GET", "/dss/crm/settings", "/_workspace/session/check-read"),
            ("POST", "/dss/crm/companies/merge", "/_workspace/session/check"),
            ("POST", f"/dss/channels/{UUID}/images", "/_workspace/session/check"),
            ("PUT", f"/dss/projects/{UUID}/permissions", "/_workspace/session/check"),
            ("PUT", f"/dss/documents/{UUID}/permissions", "/_workspace/session/check"),
            ("DELETE", f"/dss/documents/{UUID}", "/_workspace/session/check"),
        ]
        for method, path, check in cases:
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method, body=b"{}" if method != "GET" else None).status, 200)
                self.assertEqual(self.served_by(), "workspace-storage")
                self.assertEqual(self.checks(), [check])
                self.assertEqual(self.last("workspace-storage")[:2], (method, path))

    def test_listed_routes_keep_their_component(self):
        self.assertEqual(self.request("/dss/crm/member-access").status, 200)
        self.assertEqual(self.served_by(), "workspace-storage")
        self.setUp()
        self.request(f"/dss/channels/{UUID}/join-link", origin=None, site="same-origin")
        self.assertEqual(self.served_by(), "workspace-storage")
        self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
        self.setUp()
        self.assertEqual(self.request("/notification/unknown").status, 404)
        self.assertEqual(self.served_by(), [])

    # Routes only workspace-documents implements stay there.

    def test_document_service_routes_stay(self):
        cases = [
            ("GET", "/dss/workspace/folders"),
            ("GET", f"/dss/messages/document/{UUID}"),
            ("POST", f"/dss/documents/permissions_token/{UUID}"),
            ("GET", f"/dss/documents/{UUID}/cached_snapshot_url"),
            ("POST", f"/dss/documents/{UUID}/copy"),
            ("PUT", f"/dss/documents/{UUID}/media/a.png"),
            ("PATCH", f"/dss/documents/{UUID}"),
            ("PATCH", f"/dss/projects/{UUID}"),
            ("PUT", f"/dss/projects/{UUID}/revert_delete"),
            ("GET", f"/dss/properties/entities/DOCUMENT/{UUID}"),
            ("POST", "/dss/call/meetings"),
        ]
        for method, path in cases:
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method, body=b"{}" if method != "GET" else None).status, 200)
                self.assertEqual(self.served_by(), "workspace-documents")
                self.assertEqual(self.last("workspace-documents")[:2], (method, path))

    def test_channel_messages_still_use_storage(self):
        self.request(f"/dss/messages/channel/{UUID}", origin=None, site="same-origin")
        self.assertEqual(self.served_by(), "workspace-storage")


if __name__ == "__main__":
    unittest.main()
