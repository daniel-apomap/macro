"""End-to-end check of the agent harness routes in a rendered gateway.

Render an installation with this component, route-all and browser-graphql
(`kubectl kustomize <overlay>`), write the data of the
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
    # Present when the overlay includes mail or calendar.
    "workspace-email": ("127.0.0.15", 8080),
    "workspace-calendar": ("127.0.0.16", 8080),
    "workspace-ai-editing": ("127.0.0.17", 8080),
    "workspace-sales": ("127.0.0.18", 8080),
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
            f"/agent-harness/agent-sessions/{UUID}",
            "/agent-harness/agent-work-registrations",
            f"/agent-harness/agent-conversations/{UUID}",
            "/agent-harness/coding-agents",
            f"/cognition/chats/{UUID}",
            f"/cognition/citations/{UUID}",
            "/cognition/memory",
            "/scheduled-action/scheduled-actions",
            f"/scheduled-action/scheduled-actions/{UUID}/history",
        ):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(path, origin=None, site="same-origin")
                self.assertEqual(response.status, 200)
                self.assertEqual(self.served_by(), "workspace-agents")
                self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
                method, forwarded, headers, _ = self.last("workspace-agents")
                self.assertEqual((method, forwarded), ("GET", path))
                self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")

    def test_writes_need_the_exact_origin(self):
        for method, path in (
            ("POST", "/agent-harness/agent-sessions"),
            ("POST", f"/agent-harness/agent-sessions/{UUID}/control"),
            ("PUT", f"/agent-harness/agent-sessions/{UUID}/name"),
            ("DELETE", f"/agent-harness/agent-sessions/{UUID}"),
            ("POST", "/agent-harness/agent-models/load"),
            ("POST", "/agent-harness/universal_input/classify"),
            ("POST", "/cognition/database-query"),
            ("POST", "/cognition/decisions"),
            ("DELETE", f"/cognition/chats/{UUID}"),
            ("POST", "/scheduled-action/scheduled-actions"),
            ("PUT", f"/scheduled-action/scheduled-actions/{UUID}"),
            ("POST", f"/scheduled-action/scheduled-actions/{UUID}/execute"),
            ("POST", "/scheduled-action/scheduled-actions/draft-jobs"),
        ):
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method).status, 200)
                self.assertEqual(self.served_by(), "workspace-agents")
                self.assertEqual(self.checks(), ["/_workspace/session/check"])
                self.assertEqual(self.last("workspace-agents")[:2], (method, path))
                self.setUp()
                self.assertEqual(self.request(path, method=method, origin="https://other.test").status, 401)
                self.assertEqual(self.served_by(), [])

    def test_reads_refuse_other_sites_and_navigations(self):
        for kwargs in ({"site": "cross-site"}, {"site": "same-origin", "mode": "navigate", "dest": "document"}):
            with self.subTest(**kwargs):
                self.assertEqual(self.request("/cognition/memory", origin=None, **kwargs).status, 401)
        self.assertEqual(self.served_by(), [])

    def test_signed_out_and_program_requests_are_refused(self):
        self.assertEqual(self.request("/agent-harness/agent-sessions", cookie=False).status, 401)
        self.assertEqual(
            self.request("/cognition/chats", method="POST", headers={"X-Macro-Code-Execution": "1"}).status, 403
        )
        self.assertEqual(self.served_by(), [])

    def test_only_allowlisted_headers_and_checked_cookie_reach_the_harness(self):
        self.request(
            "/cognition/chats",
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer other.token.value",
                "X-Internal-Auth-Key": "k",
                "X-Internal-Macro-User-Id": "macro|someone@example.test",
                "X-Document-Storage-Service-Auth-Key": "k",
                "X-Macro-User-Api-Key": "k",
                "X-Macro-Bot-Token": "k",
                "X-Macro-Harness-Token": "k",
                "Cookie": f"macro-access-token={TOKEN}; other=1",
                "traceparent": "00-abc-def-01",
            },
        )
        _, _, headers, body = self.last("workspace-agents")
        for name in (
            "authorization",
            "x-internal-auth-key",
            "x-internal-macro-user-id",
            "x-document-storage-service-auth-key",
            "x-macro-user-api-key",
            "x-macro-bot-token",
            "x-macro-harness-token",
        ):
            self.assertNotIn(name, headers)
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        self.assertEqual(headers["content-type"], "application/json")
        self.assertEqual(headers["traceparent"], "00-abc-def-01")
        self.assertEqual(body, b"{}")

    def test_query_credentials_are_refused(self):
        for query in ("macro-api-token=x", "a=1&macro-api-token=x", "macro%2Dapi%2Dtoken=x", "%6dacro-api-token=x"):
            with self.subTest(query=query):
                self.assertEqual(self.request(f"/agent-harness/agent-sessions?{query}").status, 400)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.request("/agent-harness/agent-sessions/updates?since=2026-01-01").status, 200)

    def test_private_and_unlisted_routes_answer_404_before_any_check(self):
        for method, path in (
            # Service-key routes.
            ("DELETE", f"/agent-harness/internal/agent-sessions/{UUID}"),
            ("POST", "/agent-harness/internal/routine-sessions/prompt"),
            ("POST", "/agent-harness/internal/coding-agents/dispatch"),
            ("POST", "/agent-harness/internal/computers/x/move"),
            ("POST", "/agent-harness/agent-sessions/internal/notifications"),
            ("DELETE", f"/agent-harness/agent-sessions/internal/{UUID}"),
            ("DELETE", "/agent-harness/agent-sessions/user/someone"),
            ("POST", "/agent-harness/universal_input/thread-due-date"),
            ("POST", "/cognition/internal/x"),
            ("DELETE", f"/scheduled-action/scheduled-actions/internal/{UUID}"),
            ("DELETE", "/scheduled-action/scheduled-actions/user/someone"),
            # Model calls the workspace model policy does not gate.
            ("POST", "/cognition/stream/chat/message"),
            ("POST", "/cognition/chat/completions"),
            ("POST", "/cognition/structured-completion"),
            ("POST", "/cognition/decisions/batch"),
            # Runtime, computers and screens, teammates' voices, Claude sign-in.
            ("GET", "/agent-harness/runtime/ws"),
            ("POST", "/agent-harness/runtime/telemetry-assertion"),
            ("POST", f"/agent-harness/computers/{UUID}/screen/tickets"),
            ("GET", f"/agent-harness/computers/{UUID}/screen/ws?ticket=t"),
            ("POST", f"/agent-harness/harnesses/{UUID}/claude-sign-in"),
            ("GET", "/agent-harness/voices"),
            # Swagger and health.
            ("GET", "/agent-harness/docs/"),
            ("GET", "/agent-harness/api-doc/openapi.json"),
            ("GET", "/agent-harness/health"),
            ("GET", "/cognition/docs/"),
            ("GET", "/cognition/api-doc/openapi.json"),
            ("GET", "/cognition/health"),
            ("GET", "/scheduled-action/docs/"),
            ("GET", "/scheduled-action/api-doc/openapi.json"),
            # Provider callbacks and webhooks.
            ("GET", "/cognition/mcp/servers/auth/callback?code=x&state=y"),
            ("GET", "/cognition/mcp/servers/auth/client-metadata"),
            ("GET", "/cognition/pipedream/mcp/connect/callback?status=ok"),
            ("POST", "/cognition/pipedream/mcp/webhook"),
            ("POST", f"/cognition/integrations/granola/webhooks/{UUID}"),
            # Features that stay off.
            ("GET", "/cognition/connectors"),
            ("POST", "/cognition/web/fetch"),
            ("POST", "/cognition/images/generate"),
            ("POST", "/cognition/email/send-confirmed"),
            ("POST", "/cognition/calendar/events/create-confirmed"),
            ("GET", "/cognition/import/state"),
            # The versioned cognition alias and the bare prefixes.
            ("GET", f"/cognition/v1/chats/{UUID}"),
            ("GET", "/agent-harness"),
            ("GET", "/cognition"),
            # Other harness listeners and gateways.
            ("POST", "/agent-harness-egress/anthropic/v1/messages"),
            ("POST", "/agent-harness/brain/anthropic/v1/messages"),
            # Home suggestions and the bare routines prefix.
            ("GET", "/scheduled-action/suggestions/topics"),
            ("POST", "/scheduled-action/suggestions/generate"),
            ("GET", "/scheduled-action"),
            # MCP's OAuth broker and anything beside the exact /mcp route.
            ("POST", "/mcp/x"),
            ("GET", "/.well-known/oauth-protected-resource"),
            ("GET", "/.well-known/oauth-authorization-server"),
            ("POST", "/token"),
            ("GET", "/preview/agent-sessions/x"),
            ("GET", "/agent-git/x/info/refs"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(path, method=method).status, 404)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_mcp_forwards_only_a_well_formed_api_key(self):
        key = "mak_" + "0123456789abcdef" * 4
        response = self.request(
            "/mcp",
            method="POST",
            origin=None,
            headers={
                "X-Macro-User-Api-Key": key,
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
                "Mcp-Protocol-Version": "2025-06-18",
                "Authorization": "Bearer other.token.value",
                "X-Internal-Auth-Key": "k",
                "X-Macro-Bot-Token": "k",
            },
        )
        self.assertEqual(response.status, 200)
        self.assertEqual(self.served_by(), "workspace-agents")
        self.assertEqual(self.checks(), [])
        method, path, headers, body = self.last("workspace-agents")
        self.assertEqual((method, path, body), ("POST", "/mcp", b"{}"))
        self.assertEqual(headers["x-macro-user-api-key"], key)
        self.assertEqual(headers["mcp-protocol-version"], "2025-06-18")
        for name in ("cookie", "authorization", "x-internal-auth-key", "x-macro-bot-token"):
            self.assertNotIn(name, headers)
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")

    def test_mcp_without_a_well_formed_key_is_refused(self):
        for headers in ({}, {"X-Macro-User-Api-Key": "k"}, {"X-Macro-User-Api-Key": "mak_" + "G" * 64}):
            with self.subTest(headers=headers):
                self.assertEqual(self.request("/mcp", method="POST", headers=headers).status, 401)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

    def test_responses_are_private_and_drop_upstream_cookies(self):
        response = self.request("/agent-harness/agent-sessions")
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
        self.assertIsNone(response.getheader("Set-Cookie"))
        self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")

    def test_storage_routes_keep_their_upstream(self):
        self.assertEqual(self.request("/dss/saved_views/views", origin=None, site="same-origin").status, 200)
        self.assertEqual(self.served_by(), "workspace-storage")


if __name__ == "__main__":
    unittest.main()
