"""Exercise the optional parser through its real HTTP and jail boundary."""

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
from make_fixtures import docx, pdf, pptx
import preview
from test_preview import PreviewFixture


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
        deck = pptx()
        entries = [
            ("Picked/empty/", b""),
            ("Picked/nested/example.pdf", document),
            ("Picked/nested/slides.pptx", deck),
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
                    ["Picked/nested/slides.pptx", len(deck)],
                    ["Picked/nested/word.docx", len(word)],
                ])
                self.assertEqual(body[4 + length:], document + deck + word)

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

    def test_scratch_is_empty_after_each_file(self):
        accepted = self.unpack([("Picked/f.pdf", b"fixture")])
        rejected = self.unpack([("Picked/../outside.pdf", b"fixture")])
        self.assertEqual([accepted[0], rejected[0]], [200, 422])
        self.assertEqual(list(self.server.scratch.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
