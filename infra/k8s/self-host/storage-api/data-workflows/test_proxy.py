"""Exercise the feature locations in Nginx with observable upstreams."""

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
ID = "00000000-0000-4000-8000-000000000001"
TOKEN = "fixture.session.jwt"
COOKIE = f"macro-access-token={TOKEN}"
ORIGIN = "https://workspace.example.test"
TRACE = "00-11111111111111111111111111111111-1111111111111111-01"


class Upstream(BaseHTTPRequestHandler):
    def handle_request(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.server.seen.append((self.command, self.path, self.headers, body))
        self.send_response(self.server.status)
        if self.server.status == 200:
            self.send_header("Set-Cookie", "upstream=not-for-the-browser")
        self.end_headers()

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = handle_request

    def log_message(self, *_):
        pass


class DataWorkflowsGateway(unittest.TestCase):
    route_extensions = ()
    include_path_guard = False

    def upstream(self, status):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        server.seen = []
        server.status = status
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def setUp(self):
        self.auth = self.upstream(204)
        self.storage = self.upstream(200)
        self.legacy = self.upstream(404)
        # Stands in for the storage-api/route-all DSS default.
        self.default = self.upstream(404)

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        for extension in self.route_extensions:
            (root / extension.name).write_bytes(extension.read_bytes())
        path_map = ""
        path_guard = ""
        if self.include_path_guard:
            web = ROOT.parent.parent / "web"
            (root / "request-path-map.conf").write_text(
                (web / "request-path-map.conf").read_text().replace("/etc/nginx/conf.d/", f"{root}/")
            )
            path_map = f"include {root}/request-path-map.conf;"
            path_guard = f"include {web}/00-request-path.conf;"
        (root / "data-map.conf").write_text(
            (ROOT / "data-workflows-map.conf").read_text().replace(
                "/etc/nginx/conf.d/data-workflows-*.routes",
                str(root / "data-workflows-*.routes"),
            ).replace(
                "/etc/nginx/conf.d/data-workflows-*.anonymous",
                str(root / "data-workflows-*.anonymous"),
            )
        )
        (root / "upstream.inc").write_text(
            (ROOT / "data-workflows-upstream.inc").read_text().replace(
                "workspace-storage:8080", f"127.0.0.1:{self.storage.server_port}"
            )
        )
        routes = (ROOT / "data-workflows.conf").read_text().replace(
            "/etc/nginx/workspace-routes/data-workflows-upstream.inc",
            str(root / "upstream.inc"),
        ).replace("workspace-storage:8080", f"127.0.0.1:{self.storage.server_port}")
        # These locations stand in for the two shared auth subrequests. This
        # test observes which verifier is chosen, not how Better Auth works.
        auth_locations = "\n".join(
            f"""
                location = /_workspace/authorize-storage{suffix} {{
                    internal;
                    proxy_method GET;
                    proxy_pass_request_body off;
                    proxy_pass_request_headers off;
                    proxy_set_header Content-Length "";
                    proxy_set_header Origin $http_origin;
                    proxy_set_header X-Workspace-Session-Token $workspace_session_token;
                    proxy_pass http://127.0.0.1:{self.auth.server_port}/check{suffix};
                }}
            """
            for suffix in ("", "-read")
        )
        self.socket = str(root / "gateway.sock")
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
                {path_map}
                scgi_temp_path {root}/scgi;
                include {ROOT.parent / 'browser-graphql' / 'session-token.conf'};
                include {root / 'data-map.conf'};
                include {ROOT.parent / 'route-all' / 'dss-default-http.conf'};
                server {{
                    listen unix:{self.socket};
                    {path_guard}
                    {auth_locations}
                    {routes}
                    location @workspace-dss-read {{ proxy_pass http://127.0.0.1:{self.default.server_port}; }}
                    location @workspace-dss-write {{ proxy_pass http://127.0.0.1:{self.default.server_port}; }}
                    location /dss/ {{ proxy_pass http://127.0.0.1:{self.legacy.server_port}; }}
                    location / {{ return 404; }}
                }}
            }}
        """)
        command = [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(cfg)]
        subprocess.run(command, check=True)
        self.addCleanup(subprocess.run, [*command, "-s", "stop"], check=True)

    def request(self, method, path, cookies=(f"other=1; {COOKIE}",), origin=ORIGIN, body=None):
        client = http.client.HTTPConnection("localhost", timeout=5)
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(5)
            sock.connect(self.socket)
            client.sock = sock
            client.putrequest(method, path)
            for cookie in cookies:
                client.putheader("Cookie", cookie)
            if origin is not None:
                client.putheader("Origin", origin)
            client.putheader("Authorization", "Bearer unrelated")
            client.putheader("X-Internal-Auth-Key", "unrelated")
            client.putheader("X-Document-Storage-Service-Auth-Key", "unrelated")
            client.putheader("X-Macro-Internal-Call", "unrelated")
            client.putheader("X-Workspace-Session-Token", "unrelated")
            client.putheader("X-Macro-Crm-Access-Signal", "1")
            client.putheader("Traceparent", TRACE)
            if body is None:
                body = b"{}" if method in ("POST", "PUT", "PATCH") else b""
            if body:
                client.putheader("Content-Type", "application/json")
                client.putheader("Content-Length", str(len(body)))
            client.endheaders(body)
            response = client.getresponse()
            response.read()
            self.assertIsNone(response.headers.get("Set-Cookie"))
            if path.startswith(("/dss/databases", "/dss/entities/database", "/dss/forms", "/dss/crm")):
                self.assertIn("no-store", response.headers.get("Cache-Control", ""))
            return response.status

    def assert_checked_proxy(self, method, path, verifier):
        origin = None if method == "GET" else ORIGIN
        self.assertEqual(self.request(method, path, origin=origin), 200)
        auth_method, auth_path, headers, body = self.auth.seen.pop()
        self.assertEqual((auth_method, auth_path, body), ("GET", verifier, b""))
        self.assertEqual(headers.get("Origin"), origin)
        self.assertEqual(headers["X-Workspace-Session-Token"], TOKEN)
        self.assertIsNone(headers.get("Cookie"))

        actual_method, actual_path, headers, body = self.storage.seen.pop()
        self.assertEqual((actual_method, actual_path), (method, path))
        self.assertEqual(body, b"{}" if method in ("POST", "PUT", "PATCH") else b"")
        self.assertEqual(headers["Cookie"], COOKIE)
        self.assertEqual(headers["Traceparent"], TRACE)
        self.assertEqual(headers["X-Macro-CRM-Access-Signal"], "1")
        for name in (
            "Authorization",
            "X-Internal-Auth-Key",
            "X-Document-Storage-Service-Auth-Key",
            "X-Macro-Internal-Call",
            "X-Workspace-Session-Token",
        ):
            self.assertIsNone(headers.get(name))
        self.assertFalse(self.legacy.seen)


class ProxyTest(DataWorkflowsGateway):
    def test_reads_and_writes_choose_the_right_shared_verifier(self):
        for method, path, verifier in (
            ("GET", "/dss/databases", "/check-read"),
            ("GET", f"/dss/databases/{ID}/tables/{ID}/changes?since=0", "/check-read"),
            ("GET", f"/dss/forms?databaseId={ID}", "/check-read"),
            ("GET", f"/dss/forms/{ID}/responses/mine", "/check-read"),
            ("GET", "/dss/crm/member-access", "/check-read"),
            ("POST", f"/dss/databases/{ID}/ops", "/check"),
            ("PATCH", f"/dss/forms/{ID}", "/check"),
            ("PUT", f"/dss/forms/{ID}/responses/mine", "/check"),
            ("POST", f"/dss/crm/pipelines/{ID}/rows", "/check"),
        ):
            with self.subTest(method=method, path=path):
                self.assert_checked_proxy(method, path, verifier)

    def test_no_anonymous_or_alternate_auth_and_no_fallback(self):
        path = f"/dss/forms/{ID}/responses"
        for cookies in ((), ("macro-access-token=",), (COOKIE, COOKIE)):
            self.assertEqual(self.request("POST", path, cookies=cookies), 401)
        self.assertFalse(self.auth.seen)

        for upstream_status, expected in ((401, 401), (503, 500)):
            self.auth.status = upstream_status
            self.assertEqual(self.request("POST", path), expected)
            self.assertEqual(self.request("GET", f"/dss/forms/{ID}"), expected)
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.legacy.seen)

    def test_unlisted_pairs_use_the_route_all_default(self):
        cases = (
            ("HEAD", "/dss/databases"),
            ("GET", "/dss/databases/"),
            ("POST", "/dss/databases/query"),
            ("POST", "/dss/databases/webhooks/fixture"),
            ("GET", f"/dss/databases/{ID}/webhooks"),
            ("GET", f"/dss/databases/{ID}/permissions"),
            ("PATCH", f"/dss/databases/{ID}/permissions"),
            ("GET", f"/dss/entities/database/{ID}/access-requests?offset=0"),
            ("GET", f"/dss/entities/database/{ID}/direct-access"),
            ("GET", f"/dss/forms?databaseId={ID}&wildcard=1"),
            ("GET", f"/dss/forms/{ID}?"),
            ("POST", f"/dss/forms/{ID}/collaboration"),
            ("PATCH", f"/dss/forms/{ID}/permissions"),
            ("GET", "/dss/%66orms/accessible"),
            ("GET", "/dss/forms//accessible"),
            ("GET", "/dss/crm/companies"),
            ("POST", "/dss/crm/companies"),
            ("PUT", f"/dss/crm/companies/{ID}/hidden"),
            ("POST", "/dss/crm/merges/preview"),
            ("POST", "/dss/crm/merges"),
            ("PUT", f"/dss/crm/pipelines/{ID}/stage-requirements"),
            ("PUT", f"/dss/crm/companies/{ID}/email-sync"),
            ("GET", "/dss/crm/email-policy"),
            ("DELETE", f"/dss/crm/pipelines/{ID}"),
            ("GET", "/dss/v1/crm/member-access"),
            ("GET", "/forms/accessible"),
            ("GET", "/dss/internal/health"),
        )
        for method, path in cases:
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path), 404)
        # The listed DSS proxy and its verifiers see none of them. The gateway's
        # shared path guard refuses the encoded and doubled-slash forms first.
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)
        self.assertEqual(
            [path for _, path, _, _ in self.legacy.seen],
            ["/dss/v1/crm/member-access", "/dss/internal/health"],
        )
        namespace = [
            (method, path)
            for method, path in cases
            if path.startswith(("/dss/databases", "/dss/entities/database", "/dss/forms", "/dss/%66orms", "/dss/crm"))
        ]
        self.assertEqual([(method, path) for method, path, _, _ in self.default.seen], namespace)


class DatabaseSharingProxyTest(DataWorkflowsGateway):
    route_extensions = (
        ROOT / "database-sharing" / "data-workflows-database-sharing.routes",
    )
    permissions = f"/dss/databases/{ID}/permissions"
    requests = f"/dss/entities/database/{ID}/access-requests"
    direct_access = f"/dss/entities/database/{ID}/direct-access"

    def test_share_settings_use_read_and_strict_verifiers(self):
        self.assert_checked_proxy("GET", self.permissions, "/check-read")
        self.assert_checked_proxy("PATCH", self.permissions, "/check")

    def test_request_and_direct_rosters_use_the_read_verifier(self):
        self.assert_checked_proxy("GET", f"{self.requests}?offset=20", "/check-read")
        self.assert_checked_proxy("GET", self.direct_access, "/check-read")

    def test_auth_failure_does_not_reach_either_backend(self):
        routes = (
            ("GET", self.permissions),
            ("PATCH", self.permissions),
            ("GET", f"{self.requests}?offset=0"),
            ("GET", self.direct_access),
        )
        for method, path in routes:
            for cookies in ((), (COOKIE, COOKIE)):
                self.assertEqual(self.request(method, path, cookies=cookies), 401)
        self.assertFalse(self.auth.seen)

        self.auth.status = 403
        for method, path in routes:
            self.assertEqual(self.request(method, path), 403)
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.legacy.seen)

    def test_only_canonical_share_routes_reach_dss(self):
        for method, path in (
            ("HEAD", self.permissions),
            ("POST", self.permissions),
            ("PUT", self.permissions),
            ("DELETE", self.permissions),
            ("GET", f"{self.permissions}/"),
            ("PATCH", f"{self.permissions}?"),
            ("GET", f"{self.permissions}?unexpected=1"),
            ("PATCH", self.permissions.replace("/permissions", "/%70ermissions")),
            ("GET", f"/dss/databases/{'0' * 36}/permissions"),
            ("PATCH", f"/dss/databases/{ID}/webhooks"),
            ("GET", f"/databases/{ID}/permissions"),
            ("PATCH", f"/dss/v1/databases/{ID}/permissions"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path), 404)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)
        self.assertEqual(
            [path for _, path, _, _ in self.legacy.seen],
            [f"/dss/v1/databases/{ID}/permissions"],
        )

    def test_no_request_or_direct_access_writes(self):
        for method, path in (
            ("GET", self.requests),
            ("GET", f"{self.requests}?offset=-1"),
            ("GET", f"{self.requests}?offset=0&other=1"),
            ("GET", f"{self.requests}?off%73et=0"),
            ("GET", f"{self.direct_access}?"),
            ("PUT", f"{self.requests}/mine"),
            ("DELETE", f"{self.requests}/mine?revision=1"),
            ("POST", f"{self.requests}/{ID}/resolve"),
            ("PUT", f"{self.direct_access}/macro%7Cuser%40example.test"),
            ("DELETE", f"{self.direct_access}/macro%7Cuser%40example.test"),
            ("GET", self.requests.replace("/database/", "/document/") + "?offset=0"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path), 404)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)
        self.assertEqual(
            [path for _, path, _, _ in self.legacy.seen],
            [f"/dss/entities/document/{ID}/access-requests?offset=0"],
        )


class CrmArchiveProxyTest(DataWorkflowsGateway):
    include_path_guard = True
    route_extensions = (
        ROOT / "crm-records" / "data-workflows-crm-records.routes",
        ROOT / "crm-archive" / "data-workflows-crm-archive.routes",
    )
    archive = f"/dss/crm/companies/{ID}/hidden"

    def test_archive_requires_the_write_verifier(self):
        self.assert_checked_proxy("PUT", self.archive, "/check")
        self.assertEqual(self.request("PUT", self.archive, cookies=()), 401)
        self.assertFalse(self.auth.seen)
        self.auth.status = 403
        self.assertEqual(self.request("PUT", self.archive, origin=None), 403)
        _, verifier, headers, _ = self.auth.seen.pop()
        self.assertEqual(verifier, "/check")
        self.assertIsNone(headers.get("Origin"))
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.legacy.seen)

    def test_archive_does_not_admit_other_crm_writes(self):
        self.assertEqual(self.request("PUT", self.archive.replace("/hidden", "/%68idden")), 400)
        for method, path in (
            ("GET", self.archive),
            ("PATCH", self.archive),
            ("PUT", f"{self.archive}/"),
            ("PUT", f"{self.archive}?hidden=true"),
            ("PUT", self.archive.replace(ID, "-" * 36)),
            ("PUT", f"/dss/crm/contacts/{ID}/hidden"),
            ("PUT", f"/dss/crm/companies/{ID}/email-sync"),
            ("PUT", self.archive.removeprefix("/dss")),
            ("PUT", self.archive.replace("/dss/", "/dss/v1/")),
            ("POST", "/dss/crm/merges/preview"),
            ("POST", "/dss/crm/merges"),
            ("PATCH", "/dss/crm/email-policy"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path), 404)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)


class AccessRequestsProxyTest(DataWorkflowsGateway):
    include_path_guard = True
    route_extensions = (
        ROOT / "database-sharing" / "data-workflows-database-sharing.routes",
        ROOT / "access-requests" / "data-workflows-access-requests.routes",
        ROOT / "access-requests" / "direct-recipient-database.types",
    )

    def test_writes_require_the_write_verifier(self):
        base = f"/dss/entities/database/{ID}"
        for method, path in (
            ("PUT", f"{base}/access-requests/mine"),
            ("DELETE", f"{base}/access-requests/mine?revision=1"),
            ("POST", f"{base}/access-requests/{ID}/resolve"),
            ("PUT", f"{base}/direct-access/macro%7Cuser%40example.test"),
            ("DELETE", f"{base}/direct-access/macro%7Cuser%40example.test"),
        ):
            self.assert_checked_proxy(method, path, "/check")
            self.assertEqual(self.request(method, path, cookies=()), 401)
            self.assertFalse(self.storage.seen)

    def test_other_methods_and_subpaths_stay_closed(self):
        base = f"/dss/entities/database/{ID}"
        for method, path in (
            ("POST", f"{base}/access-requests"),
            ("POST", f"{base}/access-requests/mine"),
            ("DELETE", f"{base}/access-requests/mine"),
            ("PUT", f"{base}/access-requests/mine?revision=1"),
            ("PATCH", f"{base}/direct-access"),
            ("POST", f"{base}/access-requests/{ID}/resolve/"),
        ):
            self.assertEqual(self.request(method, path), 404)
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.storage.seen)


class PublicFormsProxyTest(DataWorkflowsGateway):
    include_path_guard = True
    route_extensions = (ROOT / "public-forms" / "data-workflows-public-forms.anonymous",)
    form = f"/dss/forms/{ID}"
    responses = f"/dss/forms/{ID}/responses"

    def assert_anonymous_proxy(self, method, path, cookies=()):
        self.assertEqual(self.request(method, path, cookies=cookies), 200)
        actual_method, actual_path, headers, body = self.storage.seen.pop()
        self.assertEqual((actual_method, actual_path), (method, path))
        self.assertEqual(body, b"{}" if method == "POST" else b"")
        if method == "POST":
            self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(headers["Traceparent"], TRACE)
        for name in (
            "Cookie",
            "Origin",
            "Authorization",
            "X-Internal-Auth-Key",
            "X-Document-Storage-Service-Auth-Key",
            "X-Macro-Internal-Call",
            "X-Workspace-Session-Token",
            "X-Macro-CRM-Access-Signal",
        ):
            self.assertIsNone(headers.get(name))
        self.assertFalse(self.auth.seen)
        self.assertFalse(self.legacy.seen)
        self.assertFalse(self.default.seen)

    def test_signed_out_visitors_read_and_answer_without_a_session(self):
        for cookies in ((), ("other=1",)):
            with self.subTest(cookies=cookies):
                self.assert_anonymous_proxy("GET", self.form, cookies)
                self.assert_anonymous_proxy("POST", self.responses, cookies)

    def test_a_session_keeps_the_checked_path(self):
        for cookies in (
            ("macro-access-token=",),
            ("macro-access-token=not-a-jwt",),
            ("other=1; macro-access-token; other=2",),
            ("macro-access-token =broken",),
            (COOKIE, COOKIE),
        ):
            with self.subTest(cookies=cookies):
                self.assertEqual(self.request("POST", self.responses, cookies=cookies), 401)
                self.assertEqual(self.request("GET", self.form, cookies=cookies), 401)
                self.assertFalse(self.storage.seen)
        self.assert_checked_proxy("GET", self.form, "/check-read")
        self.assert_checked_proxy("POST", self.responses, "/check")
        # An expired or revoked session is refused, not treated as anonymous.
        self.auth.status = 401
        self.assertEqual(self.request("POST", self.responses), 401)
        self.assertEqual(self.request("GET", self.form), 401)
        self.assertFalse(self.storage.seen)

    def test_no_other_signed_out_route_opens(self):
        for method, path in (
            ("GET", f"{self.form}/responses/mine"),
            ("PUT", f"{self.form}/responses/mine"),
            ("GET", f"{self.form}/responses/summary"),
            ("PATCH", self.form),
            ("POST", "/dss/forms"),
            ("GET", "/dss/forms/accessible"),
            ("GET", f"/dss/forms?databaseId={ID}"),
            ("GET", f"/dss/databases/{ID}"),
            ("POST", f"/dss/databases/{ID}/ops"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path, cookies=()), 401)
        # Unlisted pairs, query strings, other spellings and aliases use the
        # session-gated DSS default or are refused, never the anonymous path.
        for method, path in (
            ("GET", f"{self.form}?audience=public"),
            ("POST", f"{self.responses}?x=1"),
            ("GET", f"{self.form}/tally"),
            ("PUT", self.responses),
            ("DELETE", self.form),
            ("GET", f"{self.form}/"),
            ("HEAD", self.form),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path, cookies=()), 404)
        for method, path in (
            ("GET", f"/dss/v1/forms/{ID}"),
            ("POST", f"/forms/{ID}/responses"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path, cookies=()), 404)
        self.assertEqual(self.request("GET", self.form.replace("/forms/", "/%66orms/"), cookies=()), 400)
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.auth.seen)

    def test_signed_out_requests_are_bounded_and_rate_limited(self):
        self.assertEqual(
            self.request("POST", self.responses, cookies=(), body=b"x" * (3 * 1024 * 1024)),
            413,
        )
        self.assertFalse(self.storage.seen)
        statuses = [self.request("GET", self.form, cookies=()) for _ in range(30)]
        self.assertIn(429, statuses)
        self.assertLessEqual(len(self.storage.seen), 21)


class PilotFeatureProfilesProxyTest(DataWorkflowsGateway):
    route_extensions = (
        ROOT / "crm-merge" / "data-workflows-crm-merge.routes",
        ROOT / "crm-email-policy" / "data-workflows-crm-email-policy.routes",
        ROOT.parent / "tasks-projects" / "features" / "data-workflows-task-features.routes",
    )

    def test_exact_profile_pairs_use_live_session_verifiers(self):
        for method, path in (
            ("POST", "/dss/crm/merges/preview"),
            ("POST", "/dss/crm/merges"),
            ("GET", "/dss/crm/email-privacy/policy"),
            ("PUT", "/dss/crm/email-privacy/policy"),
            ("GET", f"/dss/crm/email-privacy/policy/history?before={ID}"),
            ("GET", "/dss/crm/email-privacy/policy/revisions/3"),
            ("GET", f"/dss/task_templates?teamId={ID}"),
            ("POST", "/dss/task_templates"),
            ("PUT", f"/dss/task_templates/{ID}"),
            ("DELETE", f"/dss/task_templates/{ID}?revision=2"),
            ("PUT", f"/dss/documents/{ID}/appearance"),
            ("PUT", f"/dss/forms/{ID}/appearance"),
            ("PUT", f"/dss/databases/{ID}/appearance"),
            ("PUT", f"/dss/saved_views/definitions/{ID}/appearance"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path, cookies=()), 401)
                self.assertFalse(self.storage.seen)
                self.assert_checked_proxy(method, path, "/check-read" if method == "GET" else "/check")

    def test_mail_previews_legacy_writes_and_wrong_pairs_are_not_admitted(self):
        for method, path in (
            ("PUT", "/dss/crm/email-privacy"),
            ("POST", "/dss/crm/email-privacy/policy/preview"),
            ("GET", "/dss/crm/email-privacy/policy/preview"),
            ("POST", "/dss/crm/email-privacy/policy/validate"),
            ("POST", "/dss/crm/merges?extra=1"),
            ("GET", "/dss/crm/merges/preview"),
            ("PUT", f"/dss/initiatives/{ID}/appearance?extra=1"),
            ("DELETE", f"/dss/task_templates/{ID}"),
        ):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path), 404)
        self.assertFalse(self.storage.seen)
        self.assertFalse(self.auth.seen)


if __name__ == "__main__":
    unittest.main()
