"""Run the Drive route fragment on loopback Nginx. No cluster or provider."""

from contextlib import ExitStack
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import unittest

DRIVE_FILES = Path(__file__).resolve().parent
ROUTES = DRIVE_FILES / "browser"
DOC = "/dss/documents/019a055e-2ba3-7ff1-ab1f-93f8381798b2"
COOKIE = "macro-access-token=fixture.session.token"
ORIGIN = "https://workspace.example.test"


def backend(stack, name, requests):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def handle_request(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            headers = {k.lower(): v for k, v in self.headers.items()}
            requests.append((name, self.command, self.path, headers, body))
            status = 200
            if name == "auth":
                token_ok = headers.get("x-workspace-session-token") == "fixture.session.token"
                same_origin_fetch = (
                    self.path == "/_workspace/session/check-read"
                    and headers.get("sec-fetch-site") == "same-origin"
                    and headers.get("sec-fetch-dest") == "empty"
                    and headers.get("sec-fetch-mode") == "cors"
                    and "origin" not in headers
                )
                status = 204 if token_ok and (headers.get("origin") == ORIGIN or same_origin_fetch) else 401
            if name == "dss" and "range" in headers:
                status = 206

            self.send_response(status)
            self.send_header("Content-Length", "0")
            self.send_header("Set-Cookie", "upstream-cookie=must-not-leak")
            self.end_headers()

        do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = do_PATCH = handle_request

    server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), Handler))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    stack.callback(server.shutdown)
    return f"127.0.0.1:{server.server_port}"


class DriveProxyTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.requests = []
        dss = backend(stack, "dss", self.requests)
        legacy = backend(stack, "legacy", self.requests)
        auth = backend(stack, "auth", self.requests)
        processor = backend(stack, "processor", self.requests)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            self.port = listener.getsockname()[1]

        graphql = Path(os.environ.get("WORKSPACE_BROWSER_GRAPHQL", DRIVE_FILES.parent / "browser-graphql"))
        web = DRIVE_FILES.parents[1] / "web"
        # Use the full session-check config, not a brace-split excerpt of it:
        # an ordinary nested Nginx `if` also has a closing brace.
        for snippet in graphql.glob("*.inc"):
            (root / snippet.name).write_text(
                snippet.read_text().replace("/etc/nginx/workspace-routes/", f"{root}/")
            )
        auth_config = (graphql / "storage-graphql.conf").read_text().replace(
            "workspace-auth:8080", auth
        ).replace("workspace-storage:8080", dss).replace("/etc/nginx/workspace-routes/", f"{root}/")
        routes = (ROUTES / "drive-files.conf").read_text().replace("workspace-documents:8080", legacy)
        routes += (DRIVE_FILES / "processing/drive-processing.conf").read_text().replace(
            "workspace-drive-preview:8090", processor
        )
        for name in ("drive-file-read.inc", "drive-file-headers.inc"):
            routes = routes.replace(f"include /etc/nginx/workspace-routes/{name};", (ROUTES / name).read_text())
        upstreams = (ROUTES / "drive-file-upstreams.conf").read_text().replace("workspace-storage:8080", dss)
        config = root / "nginx.conf"
        config.write_text(f"""
            pid {root}/pid;
            error_log {root}/error;
            events {{}}
            http {{
                access_log off;
                client_body_temp_path {root}/body;
                proxy_temp_path {root}/proxy;
                fastcgi_temp_path {root}/fastcgi;
                uwsgi_temp_path {root}/uwsgi;
                scgi_temp_path {root}/scgi;
                include {graphql / 'session-token.conf'};
                include {web / 'request-path-map.conf'};
                {upstreams}
                server {{
                    listen 127.0.0.1:{self.port};
                    include {web / '00-request-path.conf'};
                    {auth_config}
                    {routes}
                    location = /app/ {{
                        default_type text/html;
                        return 200 '<body><script>
                            document.cookie = "{COOKIE}; Path=/; SameSite=Lax";
                            fetch("{DOC}/private-pdf/42").then(
                                r => document.body.textContent = "preview " + r.status
                            );
                        </script></body>';
                    }}
                    location /dss/ {{ proxy_pass http://{legacy}; }}
                }}
            }}
        """)
        subprocess.run([os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(config)], check=True)
        stack.callback(subprocess.run, [os.environ.get("WORKSPACE_NGINX_BIN", "nginx"), "-p", str(root), "-c", str(config), "-s", "quit"], check=True)

    def request(self, method, path, body=None, **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=4)
        try:
            conn.request(method, path, body=body, headers=headers)
            reply = conn.getresponse()
            reply.read()
            return reply.status, dict(reply.getheaders())
        finally:
            conn.close()

    def test_browser_read_headers_and_legacy_filing(self):
        fetch_headers = {
            "Cookie": COOKIE + "; other=must-not-leak",
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Dest": "empty",
            "Authorization": "must-not-leak",
            "X-Internal-Auth-Key": "must-not-leak",
        }
        for method, path in [
            ("GET", DOC),
            ("HEAD", DOC),
            ("GET", DOC + "/location_v3?get_converted_docx_url=true&document_version_id=42"),
            ("GET", DOC + "/export"),
            ("GET", DOC + "/private-pdf/42"),
            ("GET", DOC + "/private-source/42"),
            ("GET", DOC + "/text-content"),
        ]:
            status, reply = self.request(method, path, **fetch_headers)
            self.assertEqual(status, 200)
            auth, dss = self.requests[-2:]
            self.assertEqual(auth[2], "/_workspace/session/check-read")
            self.assertNotIn("origin", auth[3])
            self.assertEqual(dss[:3], ("dss", method, path))
            self.assertEqual(dss[3].get("cookie"), COOKIE)
            self.assertNotIn("authorization", dss[3])
            self.assertNotIn("x-internal-auth-key", dss[3])
            self.assertNotIn("Set-Cookie", reply)
            self.assertIn("no-store", reply["Cache-Control"])

        status, _ = self.request("GET", DOC + "/private-pdf/42", **(fetch_headers | {"Range": "bytes=0-8", "If-Range": '"etag"'}))
        self.assertEqual(status, 206)
        self.assertEqual(self.requests[-1][3]["range"], "bytes=0-8")
        self.assertEqual(self.requests[-1][3]["if-range"], '"etag"')
        self.assertEqual(self.request("PATCH", DOC, b"{}", Cookie=COOKIE)[0], 200)
        self.assertEqual(self.requests[-1][:3], ("legacy", "PATCH", DOC))
        self.assertEqual(self.request("GET", DOC + "/private-pdf/42", Cookie=COOKIE)[0], 401)
        self.assertEqual(self.request("GET", DOC + "/private-pdf/42", **(fetch_headers | {"Sec-Fetch-Dest": "embed"}))[0], 401)

    @unittest.skipUnless(shutil.which("chromium"), "Chromium is not installed")
    def test_chromium_fetch_has_no_origin_and_is_admitted(self):
        with tempfile.TemporaryDirectory() as browser:
            result = subprocess.run(
                [
                    "chromium", "--headless", "--disable-dev-shm-usage",
                    "--disable-background-networking", "--no-proxy-server",
                    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                    f"--user-data-dir={browser}", "--dump-dom",
                    "--virtual-time-budget=5000", f"http://127.0.0.1:{self.port}/app/",
                ],
                check=True, timeout=20, capture_output=True, text=True,
            )
        self.assertIn("preview 200", result.stdout, f"Chromium exit diagnostics: {result.stderr}")
        auth, dss = self.requests[-2:]
        self.assertNotIn("origin", auth[3])
        self.assertEqual(auth[3]["sec-fetch-dest"], "empty")
        self.assertEqual(dss[:3], ("dss", "GET", DOC + "/private-pdf/42"))

    def test_writes_check_origin_and_forward_only_upload_headers(self):
        path = DOC + "/private-upload?ticket=signed.fixture.ticket"
        self.assertEqual(self.request("PUT", path, b"private bytes", Cookie=COOKIE)[0], 401)
        self.assertEqual(self.request("PUT", path, b"private bytes", Cookie=COOKIE, Origin="https://other.example.test")[0], 401)
        self.assertEqual(self.request("POST", "/dss/documents", b"{}", Cookie=COOKIE, Origin=ORIGIN)[0], 200)
        self.assertEqual(self.requests[-2][2], "/_workspace/session/check")
        self.assertEqual(self.requests[-1][:3], ("dss", "POST", "/dss/documents"))
        headers = {"Cookie": COOKIE, "Origin": ORIGIN, "Content-Type": "application/pdf", "X-Amz-Checksum-Sha256": "fixture", "X-Internal-Auth-Key": "must-not-leak"}
        status, _ = self.request("PUT", path, b"private bytes", **headers)
        self.assertEqual(status, 200)
        dss = self.requests[-1]
        self.assertEqual(dss[:3], ("dss", "PUT", path))
        self.assertEqual(dss[4], b"private bytes")
        self.assertEqual(dss[3]["x-amz-checksum-sha256"], "fixture")
        self.assertNotIn("x-internal-auth-key", dss[3])
        self.assertEqual(self.request("DELETE", path, Cookie=COOKIE, Origin=ORIGIN)[0], 200)
        self.assertEqual(self.request("GET", path, Cookie=COOKIE, Origin=ORIGIN)[0], 405)
        self.assertEqual(self.request("PUT", path, b"", **(headers | {"Content-Length": str(25 * 1024 * 1024 + 1)}))[0], 413)
        self.assertEqual(self.request("GET", "/dss/v1/internal/health", Cookie=COOKIE, Origin=ORIGIN)[0], 200)
        self.assertEqual(self.requests[-1][0], "legacy")

    def test_zip_worker_only_receives_a_checked_raw_body(self):
        path = "/_workspace/drive/unpack"
        zip_headers = {"Cookie": COOKIE, "Origin": ORIGIN, "Content-Type": "application/zip"}
        self.assertEqual(self.request("POST", path, b"zip", **{"Content-Type": "application/zip"})[0], 401)
        self.assertEqual(self.request("POST", path, b"zip", **(zip_headers | {"Origin": "https://other.example.test"}))[0], 401)
        self.assertEqual(self.request("POST", path + "?extra=1", b"zip", **zip_headers)[0], 400)
        self.assertEqual(self.request("POST", path, b"zip", **(zip_headers | {"Content-Encoding": "gzip"}))[0], 415)
        self.assertEqual(self.request("GET", path, **zip_headers)[0], 405)
        self.assertFalse(any(record[0] == "processor" for record in self.requests))

        code, response = self.request("POST", path, b"zip", **(zip_headers | {
            "Authorization": "not forwarded", "X-Internal-Auth-Key": "not forwarded",
            "X-Workspace-Session-Token": "not forwarded",
        }))
        self.assertEqual(code, 200)
        auth, parser = self.requests[-2:]
        self.assertEqual(auth[2], "/_workspace/session/check")
        self.assertEqual(parser[:3], ("processor", "POST", "/unpack"))
        self.assertEqual(parser[4], b"zip")
        self.assertEqual(parser[3]["content-type"], "application/zip")
        for header in ("cookie", "authorization", "origin", "x-internal-auth-key", "x-workspace-session-token"):
            self.assertNotIn(header, parser[3])
        self.assertNotIn("Set-Cookie", response)
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(response["Content-Disposition"], "attachment")

    def test_document_share_uses_checked_dss_routes_and_preserves_recipient(self):
        entity = DOC.replace("/documents/", "/entities/document/")
        listing = entity + "/direct-access"
        state = entity + "/access-requests?offset=0"
        grant = listing + "/macro%7Cfixture%40example.test"
        fetch_headers = {
            "Cookie": COOKIE,
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Dest": "empty",
        }
        for path in (listing, state):
            self.assertEqual(self.request("GET", path, **fetch_headers)[0], 200)
            self.assertEqual(self.requests[-2][2], "/_workspace/session/check-read")
            self.assertEqual(self.requests[-1][:3], ("dss", "GET", path))

        body = b'{"accessLevel":"view"}'
        self.assertEqual(self.request("PUT", grant, body, Cookie=COOKIE)[0], 401)
        self.assertEqual(self.request("PUT", grant, body, Cookie=COOKIE, Origin=ORIGIN)[0], 200)
        self.assertEqual(self.requests[-2][2], "/_workspace/session/check")
        self.assertEqual(self.requests[-1][:3], ("dss", "PUT", grant))
        self.assertEqual(self.requests[-1][4], body)
        self.assertEqual(self.request("DELETE", grant, Cookie=COOKIE, Origin=ORIGIN)[0], 200)
        self.assertEqual(self.requests[-1][:3], ("dss", "DELETE", grant))

        for method, path in (
            ("PUT", grant + "?extra=1"),
            ("PUT", grant.replace("%7C", "%257C")),
            ("GET", state + "&offset=1"),
            ("GET", listing + "?offset=0"),
        ):
            self.assertEqual(self.request(method, path, Cookie=COOKIE, Origin=ORIGIN)[0], 400)
        self.assertEqual(self.request("POST", listing, body, Cookie=COOKIE, Origin=ORIGIN)[0], 405)
        for path in (
            listing.replace("/document/", "/project/"),
            listing.replace("/document/", "/database/"),
            entity + "/access-requests/mine",
        ):
            self.assertEqual(self.request("GET", path, **fetch_headers)[0], 200)
            self.assertEqual(self.requests[-1][:3], ("legacy", "GET", path))

    def test_unrelated_query_fields_never_reach_dss_on_byte_routes(self):
        for method, path in [
            ("GET", DOC + "/export?other=1"),
            ("GET", DOC + "/private-source/42?other=1"),
            ("GET", DOC + "/location_v3?document_version_id=42&other=1"),
            ("GET", DOC + "/location_v3?document_version_id=1&document_version_id=42"),
            ("PUT", DOC + "/private-upload?ticket=signed.fixture.ticket&other=1"),
        ]:
            with self.subTest(path=path):
                self.assertEqual(self.request(method, path, Cookie=COOKIE, Origin=ORIGIN)[0], 400)
        self.assertFalse(self.requests)


if __name__ == "__main__":
    unittest.main()
