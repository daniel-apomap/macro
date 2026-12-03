"""Run the Drive route fragment on loopback Nginx. No cluster or provider."""

from contextlib import ExitStack
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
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
        # Stands in for the storage-api/route-all DSS default.
        default = backend(stack, "default", self.requests)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            self.port = listener.getsockname()[1]

        graphql = DRIVE_FILES.parent / "browser-graphql"
        route_all = DRIVE_FILES.parent / "route-all"
        web = DRIVE_FILES.parents[1] / "web"
        auth_config = (graphql / "storage-graphql.conf").read_text().replace("workspace-auth:8080", auth)
        routes = (ROUTES / "drive-files.conf").read_text()
        routes += (DRIVE_FILES / "processing/drive-processing.conf").read_text().replace(
            "workspace-drive-preview:8090", processor
        )
        for name, source in (
            ("drive-file-headers.inc", ROUTES / "drive-file-headers.inc"),
            ("dss-documents.inc", route_all / "dss-documents.inc"),
        ):
            routes = routes.replace(f"include /etc/nginx/workspace-routes/{name};", source.read_text())
        routes = routes.replace("workspace-documents:8080", legacy)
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
                    location @workspace-dss-read {{ proxy_pass http://{default}; }}
                    location @workspace-dss-write {{ proxy_pass http://{default}; }}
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

    def test_filing_uses_the_room_service_and_other_methods_route_all(self):
        self.assertEqual(self.request("PATCH", DOC, b"{}", Cookie=COOKIE)[0], 200)
        self.assertEqual(self.requests[-1][:3], ("legacy", "PATCH", DOC))
        for method in ("GET", "HEAD", "DELETE"):
            self.assertEqual(self.request(method, DOC, Cookie=COOKIE)[0], 200)
            self.assertEqual(self.requests[-1][:3], ("default", method, DOC))
        self.assertFalse(any(record[0] in ("auth", "dss") for record in self.requests))

    def test_text_reads_use_the_read_verifier_and_only_the_session_cookie(self):
        path = DOC + "/text-content"
        headers = {
            "Cookie": COOKIE + "; other=must-not-leak",
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Dest": "empty",
            "Authorization": "must-not-leak",
        }
        status, reply = self.request("GET", path, **headers)
        self.assertEqual(status, 200)
        auth, dss = self.requests[-2:]
        self.assertEqual(auth[2], "/_workspace/session/check-read")
        self.assertEqual(dss[:3], ("dss", "GET", path))
        self.assertEqual(dss[3].get("cookie"), COOKIE)
        self.assertNotIn("authorization", dss[3])
        self.assertNotIn("Set-Cookie", reply)
        self.assertIn("no-store", reply["Cache-Control"])
        self.assertEqual(self.request("GET", path, Cookie=COOKIE)[0], 401)
        self.assertEqual(self.request("GET", path + "?other=1", **headers)[0], 400)

    def test_writes_check_origin_and_forward_only_upload_headers(self):
        path = DOC + "/private-upload?ticket=signed.fixture.ticket"
        self.assertEqual(self.request("PUT", path, b"private bytes", Cookie=COOKIE)[0], 401)
        self.assertEqual(self.request("PUT", path, b"private bytes", Cookie=COOKIE, Origin="https://other.example.test")[0], 401)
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
        self.assertEqual(self.request("PUT", path + "&other=1", b"", **headers)[0], 400)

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


if __name__ == "__main__":
    unittest.main()
