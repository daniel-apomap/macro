"""Write small PDF, DOCX and PNG files for the browser check."""

from base64 import b64decode
from pathlib import Path
import sys

from test_preview import docx


def pdf():
    stream = b"BT /F1 16 Tf 40 700 Td (Private Drive PDF fixture) Tj ET\n"
    entries = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"endstream",
    ]
    result = bytearray(b"%PDF-1.4\n")
    offsets = []
    for index, entry in enumerate(entries, 1):
        offsets.append(len(result))
        result.extend(f"{index} 0 obj\n".encode() + entry + b"\nendobj\n")
    xref = len(result)
    result.extend(f"xref\n0 {len(offsets) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        result.extend(f"{offset:010d} 00000 n \n".encode())
    result.extend(
        f"trailer\n<< /Size {len(offsets) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return result


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    directory.mkdir(exist_ok=True)
    # Do not replace any existing files in an operator's output directory.
    # 1x1 red RGB PNG, including valid chunk checksums.
    png = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
    for name, data in [("sample.pdf", pdf()), ("sample.docx", docx()), ("sample.png", png)]:
        with (directory / name).open("xb") as output:
            output.write(data)
