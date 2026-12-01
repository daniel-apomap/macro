"""Synthetic Drive files. No office application or sample data is needed."""

from base64 import b64decode
import io
from pathlib import Path
import sys
from xml.sax.saxutils import escape
import zipfile

DOCX_TEXT = "Private Drive preview fixture"
PPTX_TEXT = "Private Drive presentation fixture"
PDF_TEXT = "Private Drive PDF fixture"
TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
RELS = "http://schemas.openxmlformats.org/package/2006/relationships"
OFFICE_RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
OFFICE_MIME = "application/vnd.openxmlformats-officedocument"


def office_package(main_part, main_type, parts, *, overrides=""):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            f'<Types xmlns="{TYPES}">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/{main_part}" ContentType="{main_type}"/>'
            f"{overrides}</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            f'<Relationships xmlns="{RELS}">'
            f'<Relationship Id="rId1" Type="{OFFICE_RELS}/officeDocument" Target="{main_part}"/>'
            "</Relationships>",
        )
        for name, data in parts:
            archive.writestr(name, data)
    return out.getvalue()


def docx(text=DOCX_TEXT, *, extra=()):
    return office_package(
        "word/document.xml",
        f"{OFFICE_MIME}.wordprocessingml.document.main+xml",
        [("word/document.xml",
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
          f"<w:body><w:p><w:r><w:t>{escape(text)}</w:t></w:r></w:p></w:body></w:document>"),
         *extra],
    )


def pptx(text=PPTX_TEXT, *, main_type=f"{OFFICE_MIME}.presentationml.presentation.main+xml"):
    p = "http://schemas.openxmlformats.org/presentationml/2006/main"
    a = "http://schemas.openxmlformats.org/drawingml/2006/main"
    group = (
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        "<p:grpSpPr/>"
    )
    return office_package(
        "ppt/presentation.xml",
        main_type,
        [
            ("ppt/presentation.xml",
             f'<p:presentation xmlns:p="{p}" xmlns:r="{OFFICE_RELS}">'
             '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>'
             '<p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>'
             "</p:presentation>"),
            ("ppt/_rels/presentation.xml.rels",
             f'<Relationships xmlns="{RELS}">'
             f'<Relationship Id="rId1" Type="{OFFICE_RELS}/slide" Target="slides/slide1.xml"/>'
             "</Relationships>"),
            ("ppt/slides/slide1.xml",
             f'<p:sld xmlns:p="{p}" xmlns:a="{a}"><p:cSld><p:spTree>{group}'
             '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Fixture text"/>'
             '<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
             '<p:spPr><a:xfrm><a:off x="360000" y="360000"/>'
             '<a:ext cx="7200000" cy="720000"/></a:xfrm>'
             '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
             '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="2400"/>'
             f"<a:t>{escape(text)}</a:t></a:r></a:p></p:txBody>"
             "</p:sp></p:spTree></p:cSld></p:sld>"),
        ],
        overrides=(
            '<Override PartName="/ppt/slides/slide1.xml" '
            f'ContentType="{OFFICE_MIME}.presentationml.slide+xml"/>'
        ),
    )


def pdf():
    stream = f"BT /F1 16 Tf 40 700 Td ({PDF_TEXT}) Tj ET\n".encode()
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
    for name, data in [
        ("sample.pdf", pdf()),
        ("sample.docx", docx()),
        ("sample.pptx", pptx()),
        ("sample.png", png),
    ]:
        with (directory / name).open("xb") as output:
            output.write(data)
