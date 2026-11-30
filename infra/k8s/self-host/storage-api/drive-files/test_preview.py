"""Verify the real isolated converter with a synthetic Word document."""

import http.client
import io
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
import zipfile

import preview

MARKER = "Private Drive preview fixture"


def docx(text=MARKER, *, extra=()):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/word/document.xml" ContentType="{preview.DOCX}.main+xml"/>'
            "</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
            "</Relationships>",
        )
        archive.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body></w:document>",
        )
        for name, data in extra:
            archive.writestr(name, data)
    return out.getvalue()


class PreviewFixture(unittest.TestCase):
    @classmethod
    def start_server(cls, converter, *, processing=False):
        class FixtureServer(preview.PreviewServer):
            finished = threading.Semaphore(0)

            def process_request_thread(self, request, address):
                try:
                    super().process_request_thread(request, address)
                finally:
                    self.finished.release()

        cls.server = FixtureServer(("127.0.0.1", 0), converter, processing=processing)
        cls.addClassCleanup(cls.server.server_close)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.addClassCleanup(cls.server.shutdown)

    def post(self, path, body, **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=45)
        try:
            conn.request("POST", path, body, headers)
            reply = conn.getresponse()
            return reply.status, reply.getheader("Content-Type"), reply.read()
        finally:
            conn.close()
            # A client can finish reading before the handler frees the shared
            # parser slot and scratch. Wait before sending the next request.
            self.assertTrue(self.server.finished.acquire(timeout=5))


class PreviewTest(PreviewFixture):
    @classmethod
    def setUpClass(cls):
        binary = str(Path(os.environ["WORKSPACE_CONVERT_BINARY"]).resolve(strict=True))
        subprocess.run(preview.sandbox_command(binary), check=True, timeout=3, env={})
        cls.start_server(binary)

    def convert(self, body, **headers):
        return self.post("/convert", body, **({"Content-Type": preview.DOCX} | headers))

    def test_converts_word_and_rejects_non_word(self):
        status, kind, pdf = self.convert(docx())
        self.assertEqual((status, kind), (200, preview.PDF))
        text = subprocess.run(
            ["/usr/bin/pdftotext", "-", "-"],
            input=pdf, check=True, capture_output=True, timeout=5,
        )
        self.assertIn(MARKER.encode(), text.stdout)
        self.assertEqual(self.convert(b"not a Word document")[0], 422)
        self.assertEqual(self.convert(docx(extra=[("word/vbaProject.bin", b"marker")]))[0], 422)
        self.assertEqual(self.convert(docx(), **{"Content-Encoding": "gzip"})[0], 400)
        self.assertEqual(self.convert(b"", **{"Content-Length": str(preview.MAX_UPLOAD + 1)})[0], 413)

    def test_processing_routes_are_off_by_default(self):
        self.assertEqual(self.post("/unpack", b"archive", **{"Content-Type": preview.ZIP})[0], 404)
        self.assertEqual(self.post("/text", b"document", **{"Content-Type": preview.PDF})[0], 404)

    def test_namespaces_hide_parent_environment_files_and_network(self):
        with tempfile.TemporaryDirectory() as directory:
            marker = Path(directory, "credential-marker")
            marker.write_text("fixture")
            command = preview.sandbox_command(self.server.converter)[:-3]
            isolated = subprocess.run(
                [
                    *command, "/usr/bin/python3", "-I", "-c",
                    "import os, socket, sys; "
                    "assert not os.path.exists(sys.argv[1]); "
                    "assert 'CREDENTIAL_MARKER' not in os.environ; "
                    "assert os.readlink('/proc/self/ns/net') != sys.argv[2]; "
                    "assert socket.socket().connect_ex(('127.0.0.1', int(sys.argv[3]))) != 0",
                    str(marker), os.readlink("/proc/self/ns/net"), str(self.server.server_port),
                ],
                check=False, timeout=5, env={"CREDENTIAL_MARKER": "fixture"},
            )
            self.assertEqual(isolated.returncode, 0)


if __name__ == "__main__":
    unittest.main()
