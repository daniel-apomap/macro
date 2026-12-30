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
TOKEN_HEX = "ab" * 32
SERVICES = {
    "workspace-auth": "127.0.0.2",
    "workspace-documents": "127.0.0.3",
    "workspace-storage": "127.0.0.4",
    "workspace-notification": "127.0.0.5",
    "workspace-connection-gateway": "127.0.0.6",
    "workspace-livekit": "127.0.0.7",
    "workspace-sync": "127.0.0.8",
    # Only so that a render with the agents component loads.
    "workspace-agents": "127.0.0.9",
    # Present when the overlay includes static-files or link-previews.
    "workspace-static-files": "127.0.0.10",
    "workspace-unfurl": "127.0.0.11",
    "workspace-image-proxy": "127.0.0.12",
    "workspace-drive-preview": "127.0.0.13",
    # Present when the overlay includes mail or calendar.
    "workspace-email": "127.0.0.14",
    "workspace-calendar": "127.0.0.15",
    "workspace-ai-editing": "127.0.0.17",
    "workspace-sales": "127.0.0.18",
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
            port = {
                "workspace-livekit": 7880,
                "workspace-sync": 8081,
                "workspace-agents": 8101,
                "workspace-drive-preview": 8090,
            }.get(name, 8080)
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

    def test_crm_policy_and_merge_require_exact_component_routes(self):
        conf = Path(os.environ["WORKSPACE_GATEWAY_CONF_D"])
        merge = (conf / "data-workflows-crm-merge.routes").exists()
        policy = (conf / "data-workflows-crm-email-policy.routes").exists()
        workers = (conf / "data-workflows-crm-email-workers.routes").exists()
        for prefix in ("/dss", "/dss/v1"):
            for method, route, installed in (
                ("POST", "/crm/merges/preview", merge),
                ("POST", "/crm/merges", merge),
                ("POST", "/crm/merges?extra=1", False),
                ("GET", "/crm/email-privacy", False),
                ("GET", "/crm/email-privacy/policy", policy),
                ("GET", f"/crm/email-privacy/policy/history?before={UUID}", policy),
                ("PUT", "/crm/email-privacy/policy", policy),
                ("GET", "/crm/email-privacy/policy/revisions/3", policy),
                ("POST", "/crm/email-privacy/policy/validate", workers),
                ("GET", "/crm/email-privacy/policy/preview", workers),
                ("POST", "/crm/email-privacy/policy/preview", workers),
                ("DELETE", f"/crm/email-privacy/policy/preview/{UUID}", workers),
                ("DELETE", "/crm/email-privacy/policy/preview", False),
                ("GET", "/crm/email-privacy/policy/validate", False),
                ("POST", "/crm/email-privacy/policy/preview?extra=1", False),
                ("PUT", f"/crm/companies/{UUID}/email-sync", False),
            ):
                with self.subTest(prefix=prefix, method=method, route=route):
                    self.setUp()
                    admitted = installed and prefix == "/dss"
                    if admitted:
                        self.assertEqual(self.request(prefix + route, method=method, cookie=False).status, 401)
                        self.assertEqual(self.served_by(), [])
                    response = self.request(prefix + route, method=method)
                    self.assertEqual(response.status, 200 if admitted else 404)
                    self.assertEqual(self.served_by(), "workspace-storage" if admitted else [])

    def test_optional_task_writes_keep_the_checked_exact_route(self):
        conf = Path(os.environ["WORKSPACE_GATEWAY_CONF_D"])
        if not (conf / "data-workflows-task-features.routes").exists():
            self.skipTest("overlay does not install Tasks features")
        for method, route in (
            ("GET", f"/task_templates?teamId={UUID}"),
            ("PUT", f"/documents/{UUID}/appearance"),
            ("PUT", f"/initiatives/{UUID}/appearance"),
            ("PUT", f"/forms/{UUID}/appearance"),
            ("PUT", f"/databases/{UUID}/appearance"),
            ("PUT", f"/saved_views/definitions/{UUID}/appearance"),
        ):
            with self.subTest(method=method, route=route):
                self.setUp()
                self.assertEqual(self.request("/dss" + route, method=method, cookie=False).status, 401)
                self.assertEqual(self.request("/dss/v1" + route, method=method).status, 404)
                self.assertEqual(self.served_by(), [])
                self.assertEqual(self.request("/dss" + route, method=method).status, 200)
                self.assertEqual(self.served_by(), "workspace-storage")
        for route in ("/properties/tags/promote", "/properties/tags/merge"):
            self.setUp()
            self.assertEqual(self.request("/dss" + route, method="POST").status, 404)
            self.assertEqual(self.served_by(), [])

    def test_surface_token_only_reaches_room_service_on_canonical_post(self):
        token = f"/dss/collab_surfaces/{UUID}/token"
        for method, path in (
            ("GET", token),
            ("POST", token + "?extra=1"),
            ("POST", token.replace("/dss/", "/dss/v1/")),
            ("POST", f"/dss/collab_surfaces/{UUID}/initialize"),
        ):
            self.assertEqual(self.request(path, method=method).status, 404)
        self.assertEqual(self.served_by(), [])
        self.assertEqual(self.checks(), [])

        if (Path(os.environ["WORKSPACE_GATEWAY_ROUTES"]) / "surface-token.conf").exists():
            self.assertEqual(self.request(token, method="POST", cookie=False).status, 401)
            self.assertEqual(self.request(token, method="POST").status, 200)
            self.assertEqual(self.served_by(), "workspace-documents")
            self.assertEqual(self.checks(), ["/_workspace/session/check"])
            method, path, headers, body = self.last("workspace-documents")
            self.assertEqual((method, path, body), ("POST", token, b""))
            self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        else:
            self.assertEqual(self.request(token, method="POST").status, 404)
            self.assertEqual(self.served_by(), [])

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
        twice = {"Cookie": f"macro-access-token={TOKEN}; macro-access-token={TOKEN}"}
        self.assertEqual(self.request("/dss/crm/settings", headers=twice).status, 401)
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

    def test_api_key_requests_reach_storage_with_only_the_key(self):
        key = "mak_" + "0123456789abcdef" * 4
        for method, path in (
            ("GET", "/dss/companies"),
            ("POST", "/dss/insights/x"),
            ("GET", "/dss/crm/pipelines"),
            ("POST", f"/dss/crm/pipelines/{UUID}/rows"),
            ("GET", "/dss/databases"),
            ("POST", f"/dss/forms/{UUID}/responses"),
            ("DELETE", f"/dss/documents/{UUID}"),
            ("GET", f"/dss/projects/{UUID}"),
            ("DELETE", f"/dss/projects/{UUID}"),
        ):
            with self.subTest(method=method, path=path):
                self.setUp()
                response = self.request(
                    path,
                    method=method,
                    cookie=False,
                    origin=None,
                    headers={
                        "X-Macro-User-Api-Key": key,
                        "Authorization": "Bearer other.token.value",
                        "X-Internal-Auth-Key": "k",
                        "Cookie": f"macro-access-token={TOKEN}",
                    },
                    body=b"{}" if method != "GET" else None,
                )
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertEqual(self.served_by(), "workspace-storage")
                self.assertEqual(self.checks(), [])
                actual_method, actual_path, headers, _ = self.last("workspace-storage")
                self.assertEqual((actual_method, actual_path), (method, path))
                self.assertEqual(headers["x-macro-user-api-key"], key)
                for name in ("cookie", "authorization", "x-internal-auth-key"):
                    self.assertNotIn(name, headers)

    def test_api_key_requests_keep_private_routes_and_query_rules(self):
        key = {"X-Macro-User-Api-Key": "mak_" + "0123456789abcdef" * 4}
        self.assertEqual(self.request("/dss/internal/documents", cookie=False, headers=key).status, 404)
        self.assertEqual(self.request("/dss/companies?macro-api-token=x", cookie=False, headers=key).status, 400)
        self.assertEqual(self.request("/dss/crm/email-privacy", cookie=False, headers=key).status, 404)
        self.assertEqual(self.served_by(), [])
        # Room service routes and project rename stay with the room service,
        # which checks its own session and takes no API key.
        for method, path in (("GET", "/dss/workspace/folders"), ("PATCH", f"/dss/projects/{UUID}")):
            with self.subTest(method=method, path=path):
                self.setUp()
                self.request(path, method=method, cookie=False, headers=key)
                self.assertEqual(self.served_by(), "workspace-documents")
        self.setUp()
        # A malformed key is ignored and the session rules apply.
        malformed = {"X-Macro-User-Api-Key": "mak_short"}
        self.assertEqual(self.request("/dss/companies", cookie=False, headers=malformed).status, 401)
        self.assertEqual(self.served_by(), [])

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
            ("POST", "/dss/call/webhook"),
            ("POST", "/dss/v1/call/webhook"),
            ("GET", f"/dss/call/ring-status/{UUID}"),
            ("POST", f"/dss/call/{UUID}/transcript"),
            ("POST", f"/dss/call/{UUID}/transcript/status"),
            ("POST", f"/dss/v1/call/{UUID}/transcript/status"),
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

    def test_project_metadata_and_soft_trash_use_storage_session_checks(self):
        for project, method, check in (
            (f"/dss/projects/{UUID}", "GET", "/_workspace/session/check-read"),
            (f"/dss/projects/{UUID}", "HEAD", "/_workspace/session/check-read"),
            (f"/dss/projects/{UUID}", "DELETE", "/_workspace/session/check"),
            (f"/dss/projects/{UUID.upper()}", "GET", "/_workspace/session/check-read"),
            (f"/dss/projects/{UUID.upper()}", "DELETE", "/_workspace/session/check"),
        ):
            with self.subTest(project=project, method=method):
                self.setUp()
                response = self.request(project, method=method, cookie=False)
                self.assertEqual(response.status, 401)
                self.assertEqual(self.served_by(), [])
                self.setUp()

                is_read = method in ("GET", "HEAD")
                response = self.request(
                    project, method=method,
                    origin=None if is_read else ORIGIN, site="same-origin",
                    headers={"Authorization": "Bearer ignored",
                             "Cookie": f"macro-access-token={TOKEN}; other=1"},
                )
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertIsNone(response.getheader("Set-Cookie"))
                self.assertEqual(self.served_by(), "workspace-storage")
                self.assertEqual(self.checks(), [check])
                actual_method, path, headers, _ = self.last("workspace-storage")
                self.assertEqual((actual_method, path), (method, project))
                self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
                self.assertNotIn("authorization", headers)

        self.setUp()
        response = self.request(f"/dss/projects/{UUID}", method="DELETE", origin="https://other.test")
        self.assertEqual(response.status, 401)
        self.assertEqual(self.served_by(), [])

    # Room routes and private lifecycle contracts stay in workspace-documents.

    def test_document_service_routes_stay(self):
        cases = [
            ("GET", "/dss/workspace/folders"),
            ("GET", f"/dss/messages/document/{UUID}"),
            ("POST", f"/dss/documents/permissions_token/{UUID}"),
            ("GET", f"/dss/documents/{UUID}/cached_snapshot_url"),
            ("PUT", f"/dss/documents/{UUID}/media/a.png"),
            ("PATCH", f"/dss/documents/{UUID}"),
            ("PATCH", f"/dss/projects/{UUID}"),
            ("PATCH", f"/dss/projects/{UUID.upper()}"),
            ("PUT", f"/dss/projects/{UUID}/revert_delete"),
        ]
        for method, path in cases:
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method, body=b"{}" if method != "GET" else None).status, 200)
                self.assertEqual(self.served_by(), "workspace-documents")
                self.assertEqual(self.last("workspace-documents")[:2], (method, path))

    def test_upstream_document_routes_use_storage(self):
        cases = [
            ("POST", f"/dss/documents/{UUID}/copy", "/_workspace/session/check"),
            ("GET", f"/dss/properties/entities/DOCUMENT/{UUID}", "/_workspace/session/check-read"),
            ("PUT", f"/dss/properties/entities/DOCUMENT/{UUID}/{UUID}", "/_workspace/session/check"),
            ("POST", f"/dss/projects/{UUID}", "/_workspace/session/check"),
            ("POST", f"/dss/messages/initiative/{UUID}", "/_workspace/session/check"),
            ("GET", f"/dss/messages/crm_company/{UUID}/timeline", "/_workspace/session/check-read"),
            ("GET", f"/dss/messages/crm_contact/{UUID}/threads/{UUID}", "/_workspace/session/check-read"),
        ]
        for method, path, check in cases:
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method, body=b"{}" if method != "GET" else None).status, 200)
                self.assertEqual(self.served_by(), "workspace-storage")
                self.assertEqual(self.checks(), [check])

    # Calls run in storage; with the meetings storage component, guests reach
    # only the meeting-link routes without a session.

    def test_member_call_routes_need_a_session(self):
        cases = [
            ("POST", "/dss/call/meetings", "/_workspace/session/check"),
            ("GET", f"/dss/call/record/{UUID}", "/_workspace/session/check-read"),
            ("POST", f"/dss/call/meetings/join/{TOKEN_HEX}", "/_workspace/session/check"),
        ]
        for method, path, check in cases:
            with self.subTest(method=method, path=path):
                self.setUp()
                self.assertEqual(self.request(path, method=method, body=b"{}" if method != "GET" else None).status, 200)
                self.assertEqual(self.served_by(), "workspace-storage")
                self.assertEqual(self.checks(), [check])
        self.setUp()
        self.assertEqual(self.request("/dss/call/meetings", method="POST", cookie=False, body=b"{}").status, 401)
        self.assertEqual(self.served_by(), [])

    def test_only_canonical_recording_reads_accept_video_fetch_metadata(self):
        path = f"/dss/call/record/{UUID}/recording"
        response = self.request(
            path, origin=None, site="same-origin", dest="video", headers={"Range": "bytes=0-63"}
        )
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
        self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
        self.assertEqual(self.last("workspace-storage")[2]["range"], "bytes=0-63")

        self.setUp()
        for url, cookie, site in (
            (path, False, "same-origin"),
            (path, True, "cross-site"),
            (path + "?extra=1", True, "same-origin"),
            (f"/dss/call/record/{UUID}", True, "same-origin"),
        ):
            with self.subTest(url=url, cookie=cookie, site=site):
                self.assertEqual(
                    self.request(url, cookie=cookie, origin=None, site=site, dest="video").status,
                    401,
                )
        self.assertEqual(self.served_by(), [])

    def guest_routes(self):
        if not (self.tmp / "routes" / "meeting-calls.conf").exists():
            self.skipTest("meetings/storage is not installed")

    def test_capture_disclosure_and_control_keep_distinct_admission(self):
        self.guest_routes()
        public = f"/dss/call/join/{TOKEN_HEX}/capture"
        private = f"/dss/call/record/{UUID}/capture"
        self.assertEqual(self.request(public, cookie=False, origin=None).status, 200)
        self.assertEqual(self.served_by(), "workspace-storage")
        self.assertEqual(self.checks(), [])

        self.setUp()
        self.assertEqual(self.request(private, method="POST", cookie=False, body=b"{}").status, 401)
        self.assertEqual(self.request(private, method="POST", headers={"X-Macro-Code-Execution": "1"}, body=b"{}").status, 403)
        self.assertEqual(self.served_by(), [])

    def test_meeting_guests_reach_only_their_public_routes(self):
        self.guest_routes()
        cases = [
            ("GET", f"/dss/call/join/{TOKEN_HEX}"),
            ("POST", f"/dss/call/join/{TOKEN_HEX}"),
            ("GET", f"/dss/call/join/{TOKEN_HEX}/participants"),
            ("POST", f"/dss/call/join/{TOKEN_HEX}/leave"),
            ("GET", f"/dss/call/guest/{UUID}/polls"),
            ("POST", f"/dss/call/guest/{UUID}/polls/{UUID}/vote"),
            ("GET", f"/dss/call/guest-chat/{UUID}"),
            ("GET", f"/dss/call/guest-chat/{UUID}/thread"),
            ("POST", f"/dss/call/guest-chat/{UUID}/messages"),
            ("PATCH", f"/dss/call/guest-chat/{UUID}/messages/{UUID}"),
            ("POST", f"/dss/call/guest-chat/{UUID}/messages/{UUID}/reactions"),
        ]
        for method, path in cases:
            with self.subTest(method=method, path=path):
                self.setUp()
                response = self.request(
                    path,
                    method=method,
                    headers={
                        "Authorization": "Bearer rtc.guest.token",
                        "Cookie": f"macro-access-token={TOKEN}",
                        "X-Forwarded-For": "203.0.113.9",
                        "X-Macro-Code-Execution": "1",
                        "X-Internal-Auth-Key": "k",
                    },
                    body=b"{}" if method != "GET" else None,
                )
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertEqual(self.served_by(), "workspace-storage")
                self.assertEqual(self.checks(), [])
                seen_method, seen_path, headers, _ = self.last("workspace-storage")
                self.assertEqual((seen_method, seen_path), (method, path))
                self.assertEqual(headers["authorization"], "Bearer rtc.guest.token")
                # Storage's per-IP limits key on the gateway's client address.
                self.assertEqual(headers["x-forwarded-for"], "127.0.0.1")
                # Guest join refuses programs by this header, as upstream.
                self.assertEqual(headers["x-macro-code-execution"], "1")
                for name in ("cookie", "origin", "x-internal-auth-key"):
                    self.assertNotIn(name, headers)

    def test_other_call_routes_stay_signed_in(self):
        self.guest_routes()
        for path in (
            "/dss/call/join/not-a-token",
            f"/dss/call/guest-chat/{TOKEN_HEX}",
            f"/dss/call/guest/{UUID}/polls/results",
            f"/dss/call/guest/{UUID}/polls/{UUID}/close",
            f"/dss/call/record/{UUID}/polls",
            f"/dss/call/record/{UUID}/polls/results",
            f"/dss/call/join/{TOKEN_HEX}/other",
            f"/dss/call/guest-chat/{UUID}/messages/{UUID}/other",
            f"/dss/v1/call/join/{TOKEN_HEX}",
        ):
            with self.subTest(path=path):
                self.setUp()
                self.assertEqual(self.request(path, cookie=False).status, 401)
                self.assertEqual(self.served_by(), [])

    def test_call_discussions_use_storage(self):
        self.guest_routes()
        self.request(f"/dss/messages/call/{UUID}", origin=None, site="same-origin")
        self.assertEqual(self.served_by(), "workspace-storage")
        self.assertEqual(self.checks(), ["/_workspace/session/check-read"])
        self.setUp()
        self.assertEqual(self.request(f"/dss/messages/call/{UUID}", cookie=False).status, 401)
        self.assertEqual(self.served_by(), [])

    def test_channel_messages_still_use_storage(self):
        self.request(f"/dss/messages/channel/{UUID}", origin=None, site="same-origin")
        self.assertEqual(self.served_by(), "workspace-storage")


if __name__ == "__main__":
    unittest.main()
