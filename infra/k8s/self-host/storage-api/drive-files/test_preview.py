"""Verify the real isolated converter with synthetic Word and PowerPoint files."""

import http.client
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest

from make_fixtures import DOCX_TEXT, PPTX_TEXT, docx, pptx
import preview


class PreviewFixture(unittest.TestCase):
    @classmethod
    def start_server(cls, converter, *, processing=False):
        scratch = tempfile.TemporaryDirectory()
        cls.addClassCleanup(scratch.cleanup)
        cls.server = preview.PreviewServer(("127.0.0.1", 0), converter, scratch.name, processing=processing)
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


class PreviewTest(PreviewFixture):
    @classmethod
    def setUpClass(cls):
        binary = str(Path(os.environ["WORKSPACE_CONVERT_BINARY"]).resolve(strict=True))
        subprocess.run(["/usr/bin/python3", "-I", str(preview.HERE / "jail.py"), "--check"],
                       check=True, timeout=5, env={})
        cls.start_server(binary)

    def convert(self, body, content_type=preview.DOCX, **headers):
        return self.post("/convert", body, **({"Content-Type": content_type} | headers))

    def test_converts_word_and_powerpoint(self):
        for content_type, file, marker in [
            (preview.DOCX, docx(), DOCX_TEXT),
            (preview.PPTX, pptx(), PPTX_TEXT),
        ]:
            with self.subTest(content_type=content_type):
                status, kind, pdf = self.convert(file, content_type)
                self.assertEqual((status, kind), (200, preview.PDF))
                text = subprocess.run(
                    ["/usr/bin/pdftotext", "-", "-"],
                    input=pdf, check=True, capture_output=True, timeout=5,
                )
                self.assertIn(marker.encode(), text.stdout)
                self.assertEqual(list(self.server.scratch.iterdir()), [])

    def test_rejects_wrong_or_macro_enabled_package(self):
        self.assertEqual(self.convert(b"not an Office document")[0], 422)
        self.assertEqual(self.convert(docx(), preview.PPTX)[0], 422)
        self.assertEqual(self.convert(pptx(), preview.DOCX)[0], 422)
        self.assertEqual(self.convert(docx(extra=[("word/vbaProject.bin", b"marker")]))[0], 422)
        macro = pptx(main_type="application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml")
        self.assertEqual(self.convert(macro, preview.PPTX)[0], 422)
        self.assertEqual(self.convert(pptx(), "application/vnd.ms-powerpoint")[0], 400)
        self.assertEqual(self.convert(docx(), **{"Content-Encoding": "gzip"})[0], 400)
        self.assertEqual(self.convert(b"", **{"Content-Length": str(preview.MAX_UPLOAD + 1)})[0], 413)

    def test_processing_routes_are_off_by_default(self):
        self.assertEqual(self.post("/unpack", b"archive", **{"Content-Type": preview.ZIP})[0], 404)
        self.assertEqual(self.post("/text", b"document", **{"Content-Type": preview.PDF})[0], 404)

    def test_jail_has_no_network_environment_or_debugger(self):
        # The supervisor's environment never reaches a parser.
        self.assertEqual(preview.jail_environment("/scratch/job").keys(), {
            "HOME", "TMPDIR", "LANG", "PATH", "LOK_PATH",
        })
        probe = "\n".join([
            "import ctypes, os, socket, sys",
            "socket.socket(socket.AF_UNIX).close()",
            "try:",
            "    socket.create_connection(('127.0.0.1', int(sys.argv[1])))",
            "except PermissionError:",
            "    pass",
            "else:",
            "    sys.exit('loopback reachable')",
            "libc = ctypes.CDLL(None, use_errno=True)",
            "assert libc.ptrace(16, os.getppid(), 0, 0) == -1 and ctypes.get_errno() == 1",
            "assert libc.unshare(0x10000000) == -1",
        ])
        with tempfile.TemporaryDirectory() as directory:
            command = preview.jail_command("text", self.server.converter, 1024, 5)
            separator = command.index("--")
            isolated = subprocess.run(
                [*command[:separator + 1], "/usr/bin/python3", "-I", "-c", probe,
                 str(self.server.server_port)],
                check=False, timeout=10, cwd=directory, env=preview.jail_environment(directory),
            )
            self.assertEqual(isolated.returncode, 0)

    def test_nothing_survives_a_finished_file(self):
        with tempfile.TemporaryDirectory() as scratch:
            job = Path(scratch, "job")
            job.mkdir()
            Path(job, "planted").write_bytes(b"left for the next file")
            Path(scratch, "planted").write_bytes(b"left for the next file")
            lingering = subprocess.Popen(["/usr/bin/sleep", "60"], start_new_session=True)
            try:
                preview.end_jobs(Path(scratch))
                self.assertEqual(list(Path(scratch).iterdir()), [])
                if os.getpid() == 1:
                    # Only container PID 1 can reach a process that left the job's session.
                    self.assertIsNotNone(lingering.poll())
            finally:
                if lingering.poll() is None:
                    lingering.kill()
                    lingering.wait()


if __name__ == "__main__":
    unittest.main()
