"""Exercise the optional parser through its real HTTP and sandbox boundary."""

import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest
import warnings
import zipfile

import folder_archive
from make_fixtures import pdf
import preview
from test_preview import PreviewFixture, docx


def fixture_zip(entries, *, compression=zipfile.ZIP_DEFLATED):
    result = io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)  # Some cases intentionally repeat a name.
        with zipfile.ZipFile(result, "w", compression) as archive:
            for path, data in entries:
                archive.writestr(path, data)
    return result.getvalue()


class ProcessingTest(PreviewFixture):
    @classmethod
    def setUpClass(cls):
        cls.start_server("/usr/bin/false", processing=True)

    def unpack(self, entries):
        return self.post("/unpack", fixture_zip(entries), **{"Content-Type": preview.ZIP})

    def test_unpack_and_preserve_empty_folders(self):
        document = pdf()
        word = docx()
        entries = [
            ("Picked/empty/", b""),
            ("Picked/nested/example.pdf", document),
            ("Picked/nested/word.docx", word),
            ("Picked/.DS_Store", b"ignored metadata"),
        ]
        # The browser stores rather than deflates files. Exercise both methods
        # and verify that unpacking preserves the file bytes without parsing them.
        for compression in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            with self.subTest(compression=compression):
                archive = fixture_zip(entries, compression=compression)
                status, content_type, body = self.post("/unpack", archive, **{"Content-Type": preview.ZIP})
                self.assertEqual((status, content_type), (200, preview.BINARY))
                length = int.from_bytes(body[:4], "big")
                self.assertEqual(json.loads(body[4:4 + length]), [
                    ["Picked", None],
                    ["Picked/empty", None],
                    ["Picked/nested", None],
                    ["Picked/nested/example.pdf", len(document)],
                    ["Picked/nested/word.docx", len(word)],
                ])
                self.assertEqual(body[4 + length:], document + word)

    def test_reject_unsafe_unsupported_and_oversized_archives(self):
        link = zipfile.ZipInfo("Picked/link.pdf")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for entries in [
            [("Picked/../outside.pdf", b"fixture")],
            [("/absolute/example.pdf", b"fixture")],
            [("Picked\\invalid.pdf", b"fixture")],
            [("Picked/invalid.txt", b"fixture")],
            [("Picked/x.pdf", b"a"), ("Picked/x.pdf", b"b")],
            [("Picked/x.pdf", b"a"), ("Picked/X.pdf", b"b")],
            [("Picked/x.pdf", b"a"), ("Picked/x.pdf/child.pdf", b"b")],
            [("Picked/" + "nested/" * 12 + "x.pdf", b"fixture")],
            [(link, b"not read")],
            [(f"Picked/{n}.pdf", b"a") for n in range(folder_archive.MAX_ENTRIES)],
            [("Picked/large.pdf", b"a" * (folder_archive.MAX_BYTES + 1))],
        ]:
            with self.subTest(entries=len(entries)):
                self.assertEqual(self.unpack(entries), (422, None, b""))
        self.assertEqual(self.post("/unpack", b"not a ZIP", **{
            "Content-Type": preview.ZIP,
        }), (422, None, b""))
        self.assertEqual(self.post("/unpack", b"", **{
            "Content-Type": preview.ZIP,
            "Content-Length": str(folder_archive.MAX_BYTES + 1),
        }), (413, None, b""))

    def test_pdf_text_and_corrupt_input(self):
        status, content_type, text = self.post("/text", pdf(), **{"Content-Type": preview.PDF})
        self.assertEqual((status, content_type), (200, preview.TEXT))
        self.assertIn(b"Private Drive PDF fixture", text)
        self.assertEqual(self.post("/text", b"not a PDF", **{"Content-Type": preview.PDF})[0], 422)

    def test_sandbox_exposes_no_parent_files_or_credentials(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "archive"
            source.write_bytes(fixture_zip([("Picked/f.pdf", b"fixture")]))
            cmd = preview.sandbox_command("/unused", source, operation="unpack",
                                          limit=folder_archive.MAX_REPLY_BYTES)
            result = subprocess.run([
                *cmd[:-1], "-c",
                "import os, socket, sys; "
                "assert not os.path.exists(sys.argv[1]); "
                "assert 'WORKSPACE_FIXTURE_MARKER' not in os.environ; "
                "assert os.readlink('/proc/self/ns/net') != sys.argv[2]; "
                "assert socket.socket().connect_ex(('127.0.0.1', int(sys.argv[3]))) != 0",
                str(source), os.readlink("/proc/self/ns/net"), str(self.server.server_port),
            ], timeout=5, env={"WORKSPACE_FIXTURE_MARKER": "fixture"})
            self.assertEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
