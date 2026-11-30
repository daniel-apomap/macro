"""Test private provisioning transport against a loopback TLS stub, not OpenBao."""

from http.server import BaseHTTPRequestHandler, HTTPServer
import os
from pathlib import Path
import ssl
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import URLError

from provision_selfhost import SelfHostedOpenBao, https_origin, read_public_key
from test_provision import issue


class VaultStub(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.seen.append((self.path, self.headers["Host"]))
        if self.path.endswith("/redirect"):
            self.send_response(307)
            self.send_header("Location", "/v1/sys/audit")
            self.end_headers()
        else:
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"data": {}}')

    def log_message(self, *args):
        pass


class SelfHostedTls(unittest.TestCase):
    def test_only_an_explicit_https_origin(self):
        self.assertEqual(https_origin("https://vault.example.test:8200/"),
                         "https://vault.example.test:8200")
        for origin in (
            "http://vault.example.test:8200", "https:///v1",
            "https://user@vault.example.test", "https://vault.example.test/v1",
            "https://vault.example.test?", "https://vault.example.test#fragment",
            "https://vault.example.test:0", "https://vault.example.test:invalid",
        ):
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                https_origin(origin)

    def test_verified_hostname_no_proxy_or_redirects(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(directory)
        issue(directory, "localhost")
        public_key = subprocess.check_output(["openssl", "pkey", "-in", root / "leaf.key", "-pubout"], text=True)
        (root / "public.pem").write_text(public_key)
        self.assertEqual(read_public_key(root / "public.pem"), public_key.strip())
        with self.assertRaises(ValueError):
            read_public_key(root / "leaf.key")
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(root / "leaf.pem", root / "leaf.key")
        server = HTTPServer(("127.0.0.1", 0), VaultStub)
        self.addCleanup(server.server_close)
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        server.seen = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)

        port = server.server_port
        with patch.dict(os.environ, {"https_proxy": "http://127.0.0.1:1", "no_proxy": ""}):
            client = SelfHostedOpenBao(f"https://localhost:{port}", "fixture", root / "ca.pem")
            self.assertEqual(client.request("GET", "sys/audit"), {"data": {}})
            with self.assertRaisesRegex(ValueError, "redirects are forbidden"):
                client.request("GET", "redirect")

        wrong_host = SelfHostedOpenBao(f"https://127.0.0.1:{port}", "fixture", root / "ca.pem")
        with self.assertRaises(URLError) as raised:
            wrong_host.request("GET", "sys/audit")
        self.assertIsInstance(raised.exception.reason, ssl.SSLCertVerificationError)

        forwarded = SelfHostedOpenBao(
            "https://localhost:8200", "fixture", root / "ca.pem", ("127.0.0.1", port),
        )
        self.assertEqual(forwarded.request("GET", "sys/audit"), {"data": {}})
        wrong_tunnel_name = SelfHostedOpenBao(
            "https://127.0.0.1:8200", "fixture", root / "ca.pem", ("127.0.0.1", port),
        )
        with self.assertRaises(URLError) as raised:
            wrong_tunnel_name.request("GET", "sys/audit")
        self.assertIsInstance(raised.exception.reason, ssl.SSLCertVerificationError)
        self.assertEqual(server.seen, [
            ("/v1/sys/audit", f"localhost:{port}"),
            ("/v1/redirect", f"localhost:{port}"),
            ("/v1/sys/audit", "localhost:8200"),
        ])
