"""Check the static-files and link-previews gateway routes with a real Nginx.

Run from any directory on Linux with Nginx installed (`WORKSPACE_NGINX_BIN`
overrides the binary): `python3 -B test_proxy.py`. The base gateway
(web/default.conf), the browser-graphql session layer and both components are
loaded from this checkout. Every service is a recording mock on its own
loopback address.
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

SELF_HOST = Path(__file__).resolve().parent.parent
ORIGIN = "https://workspace.example.test"
TOKEN = "aaa.bbb.ccc"
MEDIA = "0190a3b4-1c2d-4e8f-9a0b-1c2d3e4f5a6b"
FILE = "0190a3b4-1c2d-7e8f-9a0b-000000000001"
SERVICES = {
    "workspace-auth": "127.0.0.2",
    "workspace-documents": "127.0.0.3",
    "workspace-static-files": "127.0.0.4",
    "workspace-unfurl": "127.0.0.5",
    "workspace-image-proxy": "127.0.0.6",
    "workspace-storage": "127.0.0.7",
}
# Gateway files, as the ConfigMaps would hold them.
CONF_D = [
    "web/default.conf",
    "web/request-path-map.conf",
    "storage-api/browser-graphql/session-token.conf",
    "media-session/media-session-http.conf",
]
ROUTES = [
    "web/00-request-path.conf",
    "web/dss-default.inc",
    "storage-api/browser-graphql/storage-graphql.conf",
    "storage-api/browser-graphql/storage-post.inc",
    "storage-api/browser-graphql/storage-checked-post.inc",
    "media-session/media-session.conf",
    "static-files/static-files.conf",
    "static-files/static-file-proxy.inc",
    "link-previews/link-previews.conf",
    "link-previews/link-preview-proxy.inc",
]
IMAGE = {"site": "same-origin", "mode": "no-cors", "dest": "image"}
FETCH = {"site": "same-origin", "mode": "cors", "dest": "empty"}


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
        self.send_header("Content-Length", str(0 if status == 204 else len(payload)))
        self.send_header("Set-Cookie", "upstream=1")
        self.send_header("Cache-Control", "public, max-age=86400")
        self.send_header("Expires", "Wed, 01 Jan 2042 00:00:00 GMT")
        self.end_headers()
        if status != 204 and self.command != "HEAD":
            self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_DELETE = do_HEAD = handle_any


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


def documents_answer(method, path, headers):
    # Only the Markdown media id is a workspace-documents file.
    if path == f"/static-file/file/{MEDIA}?denied":
        return 403
    return 200 if path == f"/static-file/file/{MEDIA}" else 404


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Gateway(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.port = free_port()
        conf_d, routes = cls.tmp / "conf.d", cls.tmp / "routes"
        conf_d.mkdir()
        routes.mkdir()

        def rewrite(text):
            text = text.replace("/etc/nginx/conf.d/", f"{conf_d}/")
            text = text.replace("/etc/nginx/workspace-routes/", f"{routes}/")
            for host, ip in SERVICES.items():
                text = re.sub(rf"\b{re.escape(host)}:", f"{ip}:", text)
            text = text.replace("root /usr/share/nginx/html;", f"root {cls.tmp / 'html'};")
            return text.replace("listen 8080;", f"listen 127.0.0.1:{cls.port};")

        for files, target in ((CONF_D, conf_d), (ROUTES, routes)):
            for name in files:
                source = SELF_HOST / name
                (target / source.name).write_text(rewrite(source.read_text()))
        (cls.tmp / "html" / "app").mkdir(parents=True)
        (cls.tmp / "html" / "app" / "index.html").write_text("app")
        (cls.tmp / "nginx.conf").write_text(
            f"""
            pid {cls.tmp}/nginx.pid;
            error_log {cls.tmp}/error.log;
            events {{}}
            http {{
                access_log off;
                client_body_temp_path {cls.tmp}/body;
                proxy_temp_path {cls.tmp}/proxy;
                include {conf_d}/*.conf;
            }}
            """
        )

        cls.mocks = {}
        for name, ip in SERVICES.items():
            server = http.server.ThreadingHTTPServer((ip, 8080), Recorder)
            server.name, server.seen = name, []
            server.answer = {
                "workspace-auth": auth_answer,
                "workspace-documents": documents_answer,
            }.get(name, lambda *_: 200)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            cls.mocks[name] = server

        nginx = os.environ.get("WORKSPACE_NGINX_BIN", "nginx")
        args = [nginx, "-p", str(cls.tmp), "-c", str(cls.tmp / "nginx.conf")]
        check = subprocess.run([*args, "-t"], capture_output=True, text=True)
        assert check.returncode == 0, check.stderr
        cls.proc = subprocess.Popen([*args, "-g", "daemon off;"])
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

    def request(self, path, method="GET", cookie=True, origin=ORIGIN, fetch=None, headers=None, body=None):
        h = {}
        if cookie:
            h["Cookie"] = f"other=1; macro-access-token={TOKEN}"
        if origin:
            h["Origin"] = origin
        for name, value in (fetch or {}).items():
            h[f"Sec-Fetch-{name.title()}"] = value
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
        return [(path, headers.get("sec-fetch-dest")) for _, path, headers, _ in self.mocks["workspace-auth"].seen]

    # Static files.

    def test_reservations_need_the_exact_origin_and_reach_the_service_api(self):
        response = self.request("/static-file/api/file", "PUT", body=b'{"file_name":"a.png"}',
                                headers={"Content-Type": "application/json", "X-Internal-Auth-Key": "k",
                                         "Authorization": "Bearer x.y.z"})
        self.assertEqual(response.status, 200)
        self.assertEqual(self.served_by(), "workspace-static-files")
        self.assertEqual(self.checks(), [("/_workspace/session/check", None)])
        method, path, headers, body = self.last("workspace-static-files")
        self.assertEqual((method, path, body), ("PUT", "/api/file", b'{"file_name":"a.png"}'))
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        self.assertNotIn("x-internal-auth-key", headers)
        self.assertNotIn("authorization", headers)
        self.assertIsNone(response.getheader("Set-Cookie"))

        self.setUp()
        self.assertEqual(self.request("/static-file/api/file", "PUT", origin="https://other.test", body=b"{}").status, 401)
        self.assertEqual(self.request("/static-file/api/file", "PUT", body=b"x" * 5000).status, 413)
        self.assertEqual(self.request("/static-file/api/file", "PUT", cookie=False, body=b"{}").status, 401)
        self.assertEqual(self.served_by(), [])

    def test_metadata_reads_use_the_read_verifier(self):
        response = self.request(f"/static-file/api/file/metadata/{FILE}", origin=None, fetch=FETCH)
        self.assertEqual(response.status, 200)
        self.assertEqual(self.last("workspace-static-files")[:2], ("GET", f"/api/file/metadata/{FILE}"))
        self.assertEqual(self.checks(), [("/_workspace/session/check-read", "empty")])

    def test_uploads_are_owner_puts_with_the_exact_origin(self):
        path = f"/static-file/upload/{FILE}"
        response = self.request(path, "PUT", body=b"\x89PNG", headers={"Content-Type": "image/png"})
        self.assertEqual(response.status, 200)
        method, upstream, headers, body = self.last("workspace-static-files")
        self.assertEqual((method, upstream, body), ("PUT", f"/upload/{FILE}", b"\x89PNG"))
        self.assertEqual(headers["content-type"], "image/png")
        self.assertEqual(self.checks(), [("/_workspace/session/check", None)])

        self.setUp()
        self.assertEqual(self.request(path, "PUT", origin=None, body=b"x").status, 401)
        self.assertEqual(self.request(path, "POST", body=b"x").status, 403)
        self.assertEqual(self.request("/static-file/upload/not-a-file", "PUT", body=b"x").status, 404)
        self.assertEqual(self.request(path, "PUT", body=b"x" * (26 * 1024 * 1024)).status, 413)
        self.assertEqual(self.served_by(), [])

    def test_markdown_media_stays_with_workspace_documents(self):
        response = self.request(f"/static-file/file/{MEDIA}", origin=None, fetch=IMAGE,
                                headers={"Authorization": "Bearer x.y.z", "X-Internal-Auth-Key": "k"})
        self.assertEqual(response.status, 200)
        self.assertEqual(self.served_by(), "workspace-documents")
        self.assertEqual(self.checks(), [("/_workspace/session/check-read", "empty")])
        _, _, headers, _ = self.last("workspace-documents")
        self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
        self.assertNotIn("authorization", headers)
        self.assertNotIn("x-internal-auth-key", headers)
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")

        self.setUp()
        response = self.request(f"/static-file/file/{MEDIA}?denied", method="HEAD", origin=None, fetch=IMAGE)
        self.assertEqual(response.status, 403)
        self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
        self.assertEqual(self.served_by(), "workspace-documents")

    def test_other_files_are_served_by_the_service_after_a_live_session_check(self):
        for fetch in (IMAGE, FETCH, {"site": "same-origin", "mode": "no-cors", "dest": "video"},
                      {"site": "none", "mode": "navigate", "dest": "document"}):
            with self.subTest(**fetch):
                self.setUp()
                response = self.request(f"/static-file/file/{FILE}?size=320", origin=None, fetch=fetch,
                                        headers={"Range": "bytes=0-1"})
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertIsNone(response.getheader("Expires"))
                method, path, headers, _ = self.last("workspace-static-files")
                self.assertEqual((method, path), ("GET", f"/file/{FILE}?size=320"))
                self.assertEqual(headers["range"], "bytes=0-1")
                self.assertEqual(headers["cookie"], f"macro-access-token={TOKEN}")
                self.assertEqual(self.served_by(), "workspace-static-files")
                self.assertEqual(self.checks(), [("/_workspace/session/check-read", "empty")])

    def test_cross_site_and_signed_out_file_reads_are_refused(self):
        for fetch, cookie, status in (
            ({"site": "cross-site", "mode": "no-cors", "dest": "image"}, True, 403),
            ({"site": "same-site", "mode": "no-cors", "dest": "image"}, True, 403),
            ({"site": "cross-site", "mode": "navigate", "dest": "document"}, True, 403),
            ({}, True, 403),
            (IMAGE, False, 401),
        ):
            with self.subTest(fetch=fetch, cookie=cookie):
                self.setUp()
                self.assertEqual(self.request(f"/static-file/file/{FILE}", origin=None, fetch=fetch,
                                              cookie=cookie).status, status)
                self.assertEqual(self.mocks["workspace-static-files"].seen, [])
                self.assertEqual(self.mocks["workspace-documents"].seen, [])
                self.assertEqual(self.checks(), [])
        self.assertEqual(self.request(f"/static-file/file/{FILE}", "DELETE").status, 403)

    def test_service_internals_stay_unreachable(self):
        for method, path in (
            ("PUT", "/static-file/internal/file"),
            ("GET", "/static-file/api/docs/"),
            ("GET", "/static-file/api/health"),
            ("GET", f"/static-file/file/{FILE}/format=webp"),
        ):
            with self.subTest(path=path):
                self.setUp()
                self.assertEqual(self.request(path, method, fetch=FETCH).status, 404)
                self.assertEqual(self.mocks["workspace-static-files"].seen, [])

    # Link previews and the image proxy.

    def test_unfurl_reads_carry_no_credential(self):
        response = self.request("/unfurl/unfurl?url=https://example.com/", origin=None, fetch=FETCH)
        self.assertEqual(response.status, 200)
        method, path, headers, _ = self.last("workspace-unfurl")
        self.assertEqual((method, path), ("GET", "/unfurl/unfurl?url=https://example.com/"))
        self.assertNotIn("cookie", headers)
        self.assertEqual(self.checks(), [("/_workspace/session/check-read", "empty")])

        self.setUp()
        self.assertEqual(self.request("/unfurl/unfurl?url=x", cookie=False).status, 401)
        self.assertEqual(self.request("/unfurl/unfurl?url=x", origin=None,
                                      fetch={"site": "cross-site", "mode": "cors", "dest": "empty"}).status, 401)
        self.assertEqual(self.mocks["workspace-unfurl"].seen, [])

    def test_bulk_unfurl_needs_the_exact_origin(self):
        body = b'{"url_list":["https://example.com/"]}'
        response = self.request("/unfurl/unfurl/bulk", "POST", body=body,
                                headers={"Content-Type": "application/json"})
        self.assertEqual(response.status, 200)
        self.assertEqual(self.last("workspace-unfurl")[3], body)
        self.assertEqual(self.checks(), [("/_workspace/session/check", None)])
        self.setUp()
        self.assertEqual(self.request("/unfurl/unfurl/bulk", "POST", origin="https://other.test", body=body).status, 401)
        self.assertEqual(self.mocks["workspace-unfurl"].seen, [])

    def test_favicons_and_proxied_images_load_from_page_elements(self):
        for path, service, cookie in (
            ("/unfurl/proxy?url=https://example.com/favicon.ico", "workspace-unfurl", None),
            ("/image-proxy/proxy?url=https%3A%2F%2Fexample.com%2Fa.png", "workspace-image-proxy", f"macro-access-token={TOKEN}"),
            ("/image-proxy/logos?domain=example.com", "workspace-image-proxy", f"macro-access-token={TOKEN}"),
        ):
            with self.subTest(path=path):
                self.setUp()
                response = self.request(
                    path, origin=None, fetch=IMAGE,
                    headers={"X-Forwarded-For": "203.0.113.42"}
                )
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Cache-Control"), "private, no-store")
                self.assertEqual(response.getheader("Cross-Origin-Resource-Policy"), "same-origin")
                self.assertIsNone(response.getheader("Expires"))
                _, upstream, headers, _ = self.last(service)
                self.assertEqual(upstream, path)
                self.assertEqual(headers.get("cookie"), cookie)
                self.assertEqual(
                    headers.get("x-forwarded-for"),
                    "127.0.0.1" if service == "workspace-image-proxy" else None,
                )
                self.assertEqual(self.checks(), [("/_workspace/session/check-read", "empty")])

                self.setUp()
                cross_site = {"site": "cross-site", "mode": "no-cors", "dest": "image"}
                self.assertEqual(self.request(path, origin=None, fetch=cross_site).status, 403)
                self.assertEqual(self.request(path, "POST", body=b"x").status, 403)
                self.assertEqual(self.served_by(), [])

    def test_other_preview_paths_are_not_routed(self):
        for path in ("/unfurl/docs/", "/unfurl/health", "/image-proxy/docs/", "/image-proxy/health", "/proxy?url=x"):
            with self.subTest(path=path):
                self.setUp()
                self.assertEqual(self.request(path, fetch=FETCH).status, 404)
                self.assertEqual(self.served_by(), [])


if __name__ == "__main__":
    unittest.main()
