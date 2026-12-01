"""Verify uploads, previews and indexed text through a disposable gateway.

Feed the qualification session fixture's JSON on stdin. The client never
contacts an object store or follows an HTTP redirect.
"""

import argparse
import base64
import copy
import hashlib
import http.client
import io
import json
from pathlib import Path
import sys
import time
from urllib.parse import quote, urlsplit
from uuid import uuid4
import zipfile

DRIVE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DRIVE))
from make_fixtures import DOCX_TEXT, PDF_TEXT, PPTX_TEXT, docx, pdf, pptx

ORIGIN = "https://workspace.example.test"
READER = quote("macro|table-member@example.test", safe="")
UNPACK = "/_workspace/drive/unpack"
DENIED = (401, 403, 404)


def require(condition, note):
    if not condition:
        raise SystemExit(note)


class Fixture:
    def __init__(self, port, sessions, search_request):
        self.port = port
        self.sessions = sessions
        self.search_request = search_request

    def request(self, method, path, statuses, *, actor="owner", origin=ORIGIN, body=None, headers=None):
        require(path.startswith("/") and not path.startswith("//"), "Expected a same-origin path")
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=100)
        request_headers = {"Host": urlsplit(ORIGIN).netloc, "Origin": origin}
        if actor is not None:
            request_headers["Cookie"] = self.sessions[actor]
        if isinstance(body, dict):
            body = json.dumps(body).encode()
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        try:
            connection.request(method, path, body=body, headers=request_headers)
            response = connection.getresponse()
            # Do not log paths with tickets, response bodies, or headers.
            route = path.split("?", 1)[0]
            require(response.status in statuses, f"{method} {route}: HTTP {response.status}, expected {statuses}")
            return response.read()
        finally:
            connection.close()

    def search(self, folder, marker, actor, mode="name_content"):
        request = copy.deepcopy(self.search_request)
        request["query"] = marker
        request["search_on"] = mode
        for source in ("document_filters", "project_filters", "chat_filters", "email_filters"):
            request["filters"][source]["project_ids"] = [folder]
        body = self.request("POST", "/dss/search?page_size=100", (200,), actor=actor, body=request)
        response = json.loads(body)
        require(not response.get("next_cursor"), "Unexpected continuation in isolated folder")
        return response["results"]

    def upload(self, folder, extension, mime, source):
        sha = hashlib.sha256(source)
        reserved = json.loads(self.request("POST", "/dss/documents", (200,), body={
            "documentName": f"synthetic-{extension}-{uuid4()}.{extension}",
            "sha": sha.hexdigest(),
            "projectId": folder,
        }))["data"]
        require(reserved["contentType"] == mime, "Incorrect advertised upload MIME")
        ticket = urlsplit(reserved["presignedUrl"])
        meta = reserved["documentMetadata"]
        path = f"/dss/documents/{meta['documentId']}"
        require(
            (ticket.scheme, ticket.netloc, ticket.path) ==
            ("https", "workspace.example.test", f"{path}/private-upload"),
            "Reservation did not return a scoped same-origin PUT",
        )
        self.request("PUT", f"{ticket.path}?{ticket.query}", (204,), body=source, headers={
            "Content-Type": mime,
            "X-Amz-Checksum-Sha256": base64.b64encode(sha.digest()).decode(),
        })
        version = meta["documentVersionId"]
        data = json.loads(self.request(
            "GET", f"{path}/location_v3?get_converted_docx_url=true&document_version_id={version}", (200,),
        ))
        converted = extension != "pdf"
        require(data["content"] == {
            "state": "ready", "location": "converted_pdf" if converted else "object_storage",
        }, "Expected ready file at its canonical representation")
        preview = f"{path}/private-pdf/{version}"
        require(data["presignedUrl"] == preview, "Preview left the checked route")
        require(self.request("GET", preview, (206,), headers={"Range": "bytes=0-4"}) == b"%PDF-",
                "Preview did not provide a PDF range")
        original = json.loads(self.request("GET", f"{path}/export", (200,)))["presigned_url"]
        require(original == (f"{path}/private-source/{version}" if converted else preview),
                "Export did not select the original")
        require(self.request("GET", original, (200,)) == source, "Original bytes changed")
        return meta["documentId"], path, preview

    def run(self, include_pptx):
        files = {
            "pdf": ("application/pdf", pdf(), PDF_TEXT),
            "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx(), DOCX_TEXT),
        }
        if include_pptx:
            files["pptx"] = (
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                pptx(), PPTX_TEXT,
            )

        payload = io.BytesIO()
        with zipfile.ZipFile(payload, "w", zipfile.ZIP_STORED) as archive:
            for extension, (_, source, _) in files.items():
                archive.writestr(f"Fixture/sample.{extension}", source)
        zip_headers = {"Content-Type": "application/zip"}
        self.request("POST", UNPACK, (401,), actor=None, body=payload.getvalue(), headers=zip_headers)
        self.request("POST", UNPACK, DENIED, origin="https://unrelated.example.test",
                     body=payload.getvalue(), headers=zip_headers)
        reply = self.request("POST", UNPACK, (200,), body=payload.getvalue(), headers=zip_headers)
        manifest_end = 4 + int.from_bytes(reply[:4], "big")
        nodes = json.loads(reply[4:manifest_end])
        require(nodes[0] == ["Fixture", None], "Missing ZIP root")
        folder = json.loads(self.request("POST", "/dss/projects", (200,), body={
            "name": f"Drive processing fixture {uuid4()}",
        }))["data"]["id"]
        offset = manifest_end
        published = {}
        for name, length in nodes[1:]:
            extension = name.rsplit(".", 1)[1]
            mime, source, marker = files[extension]
            extracted = reply[offset:offset + length]
            require(extracted == source, "ZIP did not return exact source bytes")
            published[extension] = (*self.upload(folder, extension, mime, extracted), marker)
            offset += length
        require(offset == len(reply) and published.keys() == files.keys(), "Incomplete ZIP result")
        print("ZIP admission, exact extraction, publish, range and original export passed")

        # Publication and projection are asynchronous. A live, body-only hit
        # is the completion signal; do not retry an HTTP failure or a write.
        for extension, (document, path, preview, marker) in published.items():
            deadline = time.monotonic() + 60
            while True:
                body = self.search(folder, marker, "owner")
                if body:
                    break
                require(time.monotonic() < deadline, f"{extension} body did not become searchable")
                time.sleep(1)
            require(len(body) == 1 and body[0]["id"] == document and any(
                marker in excerpt.replace("<macro_em>", "").replace("</macro_em>", "")
                for hit in body[0]["document_search_results"]
                for excerpt in hit["highlight"]["content"]
            ),
                    f"{extension} search did not return the expected document and excerpt")
            require(not self.search(folder, marker, "owner", mode="name"), "A title matched the body-only term")
            require(not self.search(folder, marker, "member"), "Private text leaked before sharing")
            self.request("GET", f"{path}/text-content", DENIED, actor="member")
            self.request("GET", preview, DENIED, actor="member")
            self.request("GET", preview, (401,), actor=None)

            grant = f"/dss/entities/document/{document}/direct-access/{READER}"
            self.request("PUT", grant, (200,), body={"accessLevel": "view"})
            granted = self.search(folder, marker, "member")
            require(len(granted) == 1 and granted[0]["id"] == document
                    and granted[0]["document_search_results"] == body[0]["document_search_results"],
                    "Grant did not expose the indexed hit")
            text = json.loads(self.request("GET", f"{path}/text-content", (200,), actor="member"))["text"]
            require(marker in (text or ""), "Granted read did not return extracted text")
            self.request("DELETE", grant, (200,))
            require(not self.search(folder, marker, "member"), "Revocation did not hide the indexed hit")
            self.request("GET", f"{path}/text-content", DENIED, actor="member")
            self.request("GET", preview, DENIED, actor="member")
            retained = self.search(folder, marker, "owner")
            require(len(retained) == 1 and retained[0]["id"] == document,
                    "Revocation removed the owner's projection")
            print(f"{extension}: body-only search and text reads passed before, during and after a direct grant")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, help="Local disposable fixture gateway port")
    parser.add_argument("search_request", type=Path, help="drive_folder_search_request.json from the checkout")
    parser.add_argument("--without-pptx", action="store_true", help="Check an older DOCX/PDF release")
    args = parser.parse_args()
    Fixture(args.port, json.load(sys.stdin), json.loads(args.search_request.read_text())).run(not args.without_pptx)
