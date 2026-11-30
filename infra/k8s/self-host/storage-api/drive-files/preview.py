"""Internal DOCX-to-PDF supervisor. The native parser runs in a fresh sandbox."""

import http.server
import importlib.util
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
import zipfile

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"
ZIP = "application/zip"
BINARY = "application/octet-stream"
TEXT = "text/plain; charset=utf-8"
MAX_UPLOAD = 25 * 1024 * 1024
MAX_PREVIEW = 32 * 1024 * 1024
MAX_TEXT = 512 * 1024
MAX_UNPACKED = 200 * 1024 * 1024
MAX_MANIFEST = 512 * 1024
MAX_ENTRIES = 2048
BODY_SECONDS = 10
CONVERT_SECONDS = 37  # CLI conversion itself has a 30 second deadline.
CONVERTER = "/usr/local/bin/convert_service"


class InvalidDocument(Exception):
    pass


def validate_docx(path):
    """Run even the ZIP/XML checks in the sandbox, before invoking LibreOffice."""
    with zipfile.ZipFile(path) as package:
        entries = package.infolist()
        names = set()
        unpacked = 0
        for entry in entries:
            name = entry.filename
            if (
                not name
                or name in names
                or name.startswith("/")
                or "\\" in name
                or ".." in name.split("/")
                or stat.S_ISLNK(entry.external_attr >> 16)
                or entry.flag_bits & 1  # Encrypted entries cannot be inspected.
                or name.lower().endswith("/vbaproject.bin")
            ):
                raise InvalidDocument
            names.add(name)
            unpacked += entry.file_size
            if len(names) > MAX_ENTRIES or unpacked > MAX_UNPACKED:
                raise InvalidDocument

        if "word/document.xml" not in names or "[Content_Types].xml" not in names:
            raise InvalidDocument
        with package.open("[Content_Types].xml") as raw_manifest:
            manifest = raw_manifest.read(MAX_MANIFEST + 1)
        if len(manifest) > MAX_MANIFEST or b"<!DOCTYPE" in manifest or b"\x00" in manifest:
            raise InvalidDocument
        types = ET.fromstring(manifest)
        namespace = "{http://schemas.openxmlformats.org/package/2006/content-types}"
        main = [
            item.get("ContentType")
            for item in types.findall(f"{namespace}Override")
            if item.get("PartName") == "/word/document.xml"
        ]
        if main != [f"{DOCX}.main+xml"]:
            raise InvalidDocument


def render_in_sandbox():
    source = Path("/input.docx")
    output = Path("/tmp/preview.pdf")
    try:
        validate_docx(source)
        subprocess.run(
            ["/converter", "--convert-file", str(source), str(output)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            check=True,
        )
        # Open only a regular output in this sandbox. Never make the
        # supervisor traverse paths from an untrusted process.
        fd = os.open(output, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as preview:
            info = os.fstat(preview.fileno())
            if not stat.S_ISREG(info.st_mode) or not 9 <= info.st_size <= MAX_PREVIEW:
                raise InvalidDocument
            shutil.copyfileobj(preview, sys.stdout.buffer)
    except (InvalidDocument, OSError, ValueError, RuntimeError, ET.ParseError,
            zipfile.BadZipFile, subprocess.CalledProcessError):
        return 2
    return 0


def sandbox_command(converter, source=None, *, operation="convert", limit=MAX_PREVIEW):
    # Do not bind /, /etc, /run, service sockets, or the supervisor's scratch.
    # These paths are immutable libraries and data in the converter image.
    cmd = [
        "/usr/bin/prlimit", f"--fsize={limit}:{limit}", "--",
        "/usr/bin/bwrap", "--unshare-all", "--unshare-user", "--disable-userns",
        "--uid", "1000", "--gid", "1000",
        "--cap-drop", "ALL", "--die-with-parent", "--new-session", "--clearenv",
        "--ro-bind", "/usr", "/usr",
        "--symlink", "usr/bin", "/bin",
        "--symlink", "usr/lib", "/lib",
        "--symlink", "usr/lib64", "/lib64",
        "--dev", "/dev", "--proc", "/proc",
        "--size", str(160 * 1024 * 1024), "--tmpfs", "/tmp",
        "--chdir", "/tmp",
        "--setenv", "HOME", "/tmp",
        "--setenv", "TMPDIR", "/tmp",
        "--setenv", "LANG", "C.UTF-8",
    ]
    if operation == "unpack":
        return [
            *cmd,
            "--ro-bind", str(source), "/input",
            "--ro-bind", str(Path(__file__).with_name("folder_archive.py").resolve()), "/unpack.py",
            "/usr/bin/prlimit", "--as=268435456:268435456", "--",
            "/usr/bin/python3", "-I", "/unpack.py",
        ]
    cmd += ["--ro-bind", "/etc/fonts", "/etc/fonts"]
    if operation == "text":
        # Read only the first 100 pages. Poppler writes UTF-8 output directly
        # to the bounded stdout file, with no shell or user-controlled options.
        return [
            *cmd, "--ro-bind", str(source), "/input.pdf",
            "/usr/bin/pdftotext", "-enc", "UTF-8", "-l", "100", "-nopgbrk", "/input.pdf", "-",
        ]
    cmd += [
        "--ro-bind", "/etc/libreoffice", "/etc/libreoffice",
        # Writer needs a passwd entry, not the host's user database.
        "--ro-bind", str(Path(__file__).with_name("sandbox-passwd").resolve()), "/etc/passwd",
        "--setenv", "LOK_PATH", "/usr/lib/libreoffice/program",
        "--ro-bind", converter, "/converter",
    ]
    if source is None:
        return [*cmd, "/usr/bin/test", "-x", "/converter"]
    return [
        *cmd,
        "--ro-bind", str(source), "/input.docx",
        "--ro-bind", str(Path(__file__).resolve()), "/preview.py",
        "/usr/bin/python3", "-I", "/preview.py", "render",
    ]


class PreviewRequest(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        # No headers, document bytes, input names or request paths in logs.
        pass

    def reply(self, status):
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.reply(200 if self.path == "/health" else 404)

    def do_POST(self):
        job = self.server.operations.get(self.path)
        if job is None:
            self.reply(404)
            return
        operation, input_type, output_type, input_limit, output_limit, timeout = job
        lengths = self.headers.get_all("Content-Length", [])
        if (
            len(lengths) != 1 or not lengths[0].isascii()
            or not lengths[0].isdecimal() or len(lengths[0]) > 9
            or self.headers.get_all("Content-Type") != [input_type]
            or "Content-Encoding" in self.headers or "Transfer-Encoding" in self.headers
        ):
            self.reply(400)
            return
        length = int(lengths[0])
        if not 1 <= length <= input_limit:
            self.reply(413)
            return
        if not self.server.converting.acquire(blocking=False):
            self.reply(503)
            return
        try:
            self.run_job(length, operation, output_type, output_limit, timeout)
        finally:
            self.server.converting.release()

    def run_job(self, length, operation, output_type, output_limit, timeout):
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryFile() as result_file:
            source = Path(directory, "input")
            deadline = time.monotonic() + BODY_SECONDS
            try:
                with source.open("xb") as output:
                    while length:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            raise TimeoutError
                        self.connection.settimeout(remaining)
                        chunk = self.rfile.read1(min(length, 64 * 1024))
                        if not chunk:
                            self.reply(400)
                            return
                        output.write(chunk)
                        length -= len(chunk)
            except TimeoutError:
                self.reply(408)
                return
            try:
                result = subprocess.run(
                    sandbox_command(self.server.converter, source, operation=operation, limit=output_limit),
                    stdin=subprocess.DEVNULL,
                    stdout=result_file,
                    stderr=subprocess.DEVNULL,
                    timeout=timeout,
                    env={},
                )
            except (OSError, subprocess.TimeoutExpired):
                self.reply(503)
                return
            size = result_file.tell()
            result_file.seek(0)
            if result.returncode == 2 or (
                operation == "text" and (result.returncode in (1, 3) or size == output_limit)
            ):
                self.reply(422)
                return
            if result.returncode or size > output_limit:
                self.reply(503)
                return
            if operation == "convert" and (size < 9 or result_file.read(5) != b"%PDF-"):
                self.reply(503)
                return
            if operation == "unpack" and size < 6:
                self.reply(503)
                return

            result_file.seek(0)
            self.connection.settimeout(BODY_SECONDS)
            self.send_response(200)
            self.send_header("Content-Type", output_type)
            self.send_header("Content-Length", str(size))
            self.end_headers()
            shutil.copyfileobj(result_file, self.wfile)


class PreviewServer(http.server.ThreadingHTTPServer):
    request_queue_size = 8

    def __init__(self, address, converter, *, processing=False):
        super().__init__(address, PreviewRequest)
        self.converter = converter
        self.connections = threading.BoundedSemaphore(4)
        self.converting = threading.Lock()
        self.operations = {
            "/convert": ("convert", DOCX, PDF, MAX_UPLOAD, MAX_PREVIEW, CONVERT_SECONDS),
        }
        if processing:
            # -I omits the script directory. Resolve this image-owned module
            # there explicitly, rather than taking imports from the environment.
            spec = importlib.util.spec_from_file_location(
                "folder_archive", Path(__file__).with_name("folder_archive.py")
            )
            archive = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(archive)
            self.operations.update({
                "/unpack": ("unpack", ZIP, BINARY, archive.MAX_BYTES, archive.MAX_REPLY_BYTES, 10),
                "/text": ("text", PDF, TEXT, MAX_PREVIEW, MAX_TEXT, 15),
            })

    def process_request(self, request, address):
        if not self.connections.acquire(blocking=False):
            self.shutdown_request(request)
            return
        request.settimeout(BODY_SECONDS)
        try:
            super().process_request(request, address)
        except BaseException:
            self.connections.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.connections.release()

    def handle_error(self, *_):
        # Includes a disconnected reader; request cleanup still runs.
        print("private preview connection ended", file=sys.stderr)


if __name__ == "__main__":
    if sys.argv[1:] == ["render"]:
        sys.exit(render_in_sandbox())
    if sys.argv[1:]:
        sys.exit("unexpected arguments")
    # No unsandboxed mode or fallback.
    subprocess.run(sandbox_command(CONVERTER), check=True, timeout=3, env={})
    with PreviewServer(
        ("0.0.0.0", 8090), CONVERTER, processing=os.environ.get("WORKSPACE_DRIVE_PROCESSING") == "true"
    ) as server:
        server.serve_forever()
