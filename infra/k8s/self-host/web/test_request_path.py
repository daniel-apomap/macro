"""Run the composed gateway in Nginx, with loopback upstreams only."""

import http.client
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import unittest
from urllib.parse import quote


WEB = Path(__file__).resolve().parent
STORAGE = WEB.parent / "storage-api"
GRAPHQL = STORAGE / "browser-graphql"
ROUTE_ALL = STORAGE / "route-all"
DOCUMENT = "018f0000-0000-7000-8000-000000000001"
APP_HTML = b"<html>workspace app fixture</html>"

# The installation replaces default.conf, but still mounts the two merged
# ConfigMaps. This server does not copy the request gate from the base.
# Both servers use the route-all DSS default.
INSTALLATION_DEFAULT = """
server {
    listen 8080;
    root /usr/share/nginx/html;
    absolute_redirect off;
    access_log off;

    location = / { return 302 /app/; }
    location = /app { return 308 /app/; }
    location /app/ { try_files $uri $uri/ /app/index.html; }
    location /dss/ { include /etc/nginx/workspace-routes/dss-default.inc; }
    include /etc/nginx/workspace-routes/*.conf;
    location / { return 404; }
}
"""


class Upstream(BaseHTTPRequestHandler):
    def respond(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.calls.append((self.server.service, self.command, self.path))
        self.send_response(self.server.status)
        self.end_headers()

    do_GET = do_POST = do_PUT = do_DELETE = do_OPTIONS = respond

    def log_message(self, *_):
        pass


class GatewayRequestPathTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        conf = root / "conf.d"
        routes = root / "workspace-routes"
        app = root / "html" / "app"
        conf.mkdir()
        routes.mkdir()
        app.mkdir(parents=True)
        (app / "index.html").write_bytes(APP_HTML)

        cls.calls = []
        upstreams = {}
        for service in ("auth", "storage", "documents"):
            server = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
            server.service = service
            server.status = 204 if service == "auth" else 200
            server.calls = cls.calls
            cls.addClassCleanup(server.server_close)
            cls.addClassCleanup(server.shutdown)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            upstreams[f"workspace-{service}:8080"] = f"127.0.0.1:{server.server_port}"

        def localize(text):
            text = text.replace("/etc/nginx/workspace-routes/", f"{routes}/")
            for name, address in upstreams.items():
                text = text.replace(name, address)
            return text

        for fragment in (
            WEB / "request-path-map.conf",
            GRAPHQL / "session-token.conf",
            ROUTE_ALL / "dss-default-http.conf",
        ):
            (conf / fragment.name).write_text(localize(fragment.read_text()))
        for fragment in (
            WEB / "00-request-path.conf",
            GRAPHQL / "storage-graphql.conf",
            ROUTE_ALL / "dss-default.inc",
            ROUTE_ALL / "dss-default.conf",
            ROUTE_ALL / "dss-proxy.inc",
            ROUTE_ALL / "dss-documents.inc",
        ):
            (routes / fragment.name).write_text(localize(fragment.read_text()))

        cls.addresses = {}
        for profile, config in (
            ("base", (WEB / "default.conf").read_text()),
            ("installation", INSTALLATION_DEFAULT),
        ):
            address = str(root / f"{profile}.sock")
            cls.addresses[profile] = address
            config = localize(config).replace("listen 8080;", f"listen unix:{address};")
            config = config.replace("/usr/share/nginx/html", str(app.parent))
            (conf / f"{profile}.conf").write_text(config)

        config = root / "nginx.conf"
        temp_paths = "\n".join(
            f"{name}_temp_path {root}/{name};"
            for name in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi")
        )
        config.write_text(f"""
            pid {root}/nginx.pid;
            error_log {root}/nginx.log;
            events {{}}
            http {{
                {temp_paths}
                include {conf}/*.conf;
            }}
        """)
        nginx = [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(config)]
        subprocess.run([*nginx, "-t"], check=True)
        subprocess.run(nginx, check=True)
        cls.addClassCleanup(subprocess.run, [*nginx, "-s", "stop"], check=True)

    def setUp(self):
        self.calls.clear()

    def request(self, profile, method, target, *, session=True):
        client = http.client.HTTPConnection("localhost", timeout=4)
        headers = {"Content-Type": "application/json"}
        if session:
            headers.update({
                "Cookie": "macro-access-token=fixture.session.token",
                "Origin": "https://workspace.example.test",
            })
        with socket.socket(socket.AF_UNIX) as channel:
            channel.settimeout(4)
            channel.connect(self.addresses[profile])
            client.sock = channel
            client.request(
                method,
                target,
                body=b"{}" if method in ("POST", "PUT") else None,
                headers=headers,
            )
            response = client.getresponse()
            return response.status, response.headers, response.read()

    def test_rejects_noncanonical_paths_before_proxy_or_redirect(self):
        for profile in self.addresses:
            for case, method, target in (
                ("passwords", "GET", "/dss//passwords/teams"),
                ("search", "POST", "/dss/%73earch"),
                ("creation", "POST", "/dss/documents//create_markdown"),
                ("legacy", "GET", "/dss/fixture/./leaf"),
                ("escaped separator", "GET", "/dss/fixture%2Fleaf"),
                ("escaped dot segment", "GET", "/app/page/%2e"),
                ("nested escape", "GET", "/app/page%2520name"),
                ("backslash", "GET", "/dss/fixture\\leaf"),
                ("path parameter", "GET", "/dss/fixture;leaf"),
                ("fragment", "GET", "/app#fixture"),
                ("redirect", "GET", "/./app"),
                ("absolute-form", "GET", "http://workspace.example.test/app"),
                ("asterisk-form", "OPTIONS", "*"),
            ):
                with self.subTest(profile=profile, case=case):
                    status, headers, _ = self.request(profile, method, target)
                    self.assertEqual(status, 400)
                    self.assertNotIn("Location", headers)
                    self.assertEqual(self.calls, [])

    def test_canonical_routes_and_encoded_cursors_reach_dss(self):
        for profile in self.addresses:
            for method, target, check in (
                ("GET", "/dss/fixture/leaf", "check-read"),
                ("POST", "/dss/search?page_size=40&cursor=pg-search-v2%3Afixture_-", "check"),
                ("POST", "/dss/search?page_size=50&cursor=pg-company-v1%3Afixture_-", "check"),
                ("POST", "/dss/items/soup/ast?cursor=fixture%2B%2F%3D", "check"),
                ("POST", "/dss/documents/create_markdown", "check"),
            ):
                with self.subTest(profile=profile, target=target):
                    self.assertEqual(self.request(profile, method, target)[0], 200)
                    self.assertEqual(self.calls, [
                        ("auth", "GET", f"/_workspace/session/{check}"),
                        ("storage", method, target),
                    ])
                    self.calls.clear()

    def test_encoded_document_and_project_recipients_reach_dss_verbatim(self):
        for profile in self.addresses:
            for kind in ("document", "project"):
                for recipient in (
                    "macro|recipient@example.com",
                    "macro|recipient%2f!#&'*+/=?^_`{|}~.other@example.com",
                ):
                    encoded = quote(recipient, safe="!'()*")
                    target = f"/dss/entities/{kind}/{DOCUMENT}/direct-access/{encoded}"
                    for method in ("PUT", "DELETE"):
                        with self.subTest(profile=profile, kind=kind, method=method, recipient=recipient):
                            self.assertEqual(self.request(profile, method, target)[0], 200)
                            self.assertEqual(self.calls, [
                                ("auth", "GET", "/_workspace/session/check"),
                                ("storage", method, target),
                            ])
                            self.calls.clear()

                    # The exception is for mutations with a single recipient segment only.
                    self.assertEqual(self.request(profile, "GET", target)[0], 400)
                    self.assertEqual(self.request(profile, "PUT", f"{target}/extra")[0], 400)
                    self.assertEqual(self.calls, [])

    def test_team_member_removal_reaches_auth_verbatim(self):
        # Only the base server routes /auth/ to workspace-auth.
        for member in (
            "macro|member@example.com",
            "macro%7Cmember%40example.com",
            "macro|first.last@sub.example.com",
        ):
            target = f"/auth/team/remove/{member}"
            with self.subTest(member=member):
                self.assertEqual(self.request("base", "DELETE", target)[0], 204)
                self.assertEqual(self.calls, [("auth", "DELETE", target)])
                self.calls.clear()

        for target in (
            "/auth/team/remove/macro|../x@example.com",
            "/auth/team/remove/macro%7C..%2Fx%40example.com",
            "/auth/team/remove/macro|member@example.com/extra",
            "/auth/team/remove/other|member@example.com",
        ):
            with self.subTest(target=target):
                self.assertEqual(self.request("base", "DELETE", target)[0], 400)
                self.assertEqual(self.calls, [])
        # The exception is for removal only.
        self.assertEqual(
            self.request("base", "GET", "/auth/team/remove/macro|member@example.com")[0],
            400,
        )

    def test_spa_redirects_and_deep_links(self):
        for profile in self.addresses:
            for target, expected in (("/", 302), ("/app", 308)):
                with self.subTest(profile=profile, target=target):
                    status, headers, _ = self.request(profile, "GET", target, session=False)
                    self.assertEqual(status, expected)
                    self.assertEqual(headers["Location"], "/app/")

            for target in (
                "/app/",
                "/app/index.html",
                "/app/block/fixture",
                "/app/block/fixture%20%C3%A9?next=%2Fapp&note=a//b",
            ):
                with self.subTest(profile=profile, target=target):
                    status, _, body = self.request(profile, "GET", target, session=False)
                    self.assertEqual(status, 200)
                    self.assertEqual(body, APP_HTML)
            self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
