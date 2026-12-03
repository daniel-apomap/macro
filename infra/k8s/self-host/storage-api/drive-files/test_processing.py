"""Exercise the optional parser through its real HTTP and jail boundary."""

import unittest

from make_fixtures import pdf
import preview
from test_preview import PreviewFixture


class ProcessingTest(PreviewFixture):
    @classmethod
    def setUpClass(cls):
        cls.start_server("/usr/bin/false", processing=True)

    def test_pdf_text_and_corrupt_input(self):
        status, content_type, text = self.post("/text", pdf(), **{"Content-Type": preview.PDF})
        self.assertEqual((status, content_type), (200, preview.TEXT))
        self.assertIn(b"Private Drive PDF fixture", text)
        self.assertEqual(self.post("/text", b"not a PDF", **{"Content-Type": preview.PDF})[0], 422)

    def test_scratch_is_empty_after_each_file(self):
        accepted = self.post("/text", pdf(), **{"Content-Type": preview.PDF})
        rejected = self.post("/text", b"not a PDF", **{"Content-Type": preview.PDF})
        self.assertEqual([accepted[0], rejected[0]], [200, 422])
        self.assertEqual(list(self.server.scratch.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
