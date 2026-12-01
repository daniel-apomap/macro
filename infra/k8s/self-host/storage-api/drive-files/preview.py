"""Internal Drive file parser supervisor for a hardened, credential-free pod.

The supervisor never parses a document. For each request it writes the bytes
to a fresh scratch directory, runs one parser process through `jail.py`,
kills the remaining child processes and empties scratch before it returns
the bounded output. The client can immediately submit its next file.
"""

import ctypes
import http.server
import importlib.util
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
import zipfile

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
OFFICE_INPUT_TYPES = {DOCX: "docx", PPTX: "pptx"}
OFFICE_MAIN_PARTS = {
    "docx": ("word/document.xml", f"{DOCX}.main+xml"),
    "pptx": ("ppt/presentation.xml", f"{PPTX}.main+xml"),
}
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
PYTHON_ADDRESS_SPACE = 512 * 1024 * 1024
CONVERTER = "/usr/local/bin/convert_service"
LOK_PATH = "/usr/lib/libreoffice/program"
SCRATCH = Path("/scratch")
HERE = Path(__file__).resolve().parent


class InvalidDocument(Exception):
    pass


def validate_office_package(path, extension):
    """Runs in the jail, before LibreOffice sees the package."""
    main_part, main_type = OFFICE_MAIN_PARTS[extension]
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

        if main_part not in names or "[Content_Types].xml" not in names:
            raise InvalidDocument
        with package.open("[Content_Types].xml") as raw_manifest:
            manifest = raw_manifest.read(MAX_MANIFEST + 1)
        if len(manifest) > MAX_MANIFEST or b"<!DOCTYPE" in manifest or b"\x00" in manifest:
            raise InvalidDocument
        types = ET.fromstring(manifest)
        namespace = "{http://schemas.openxmlformats.org/package/2006/content-types}"
        if types.tag != f"{namespace}Types":
            raise InvalidDocument
        overrides = types.findall(f"{namespace}Override")
        if any(
            "macroenabled" in item.get("ContentType", "").lower()
            or "vbaproject" in item.get("ContentType", "").lower()
            for item in types
        ):
            raise InvalidDocument
        main = [item.get("ContentType") for item in overrides if item.get("PartName") == f"/{main_part}"]
        if main != [main_type]:
            raise InvalidDocument


def render_in_jail(converter, extension):
    """Convert ./input to PDF on stdout. The working directory is the job's scratch."""
    source = Path(f"input.{extension}")
    output = Path("preview.pdf")
    try:
        os.rename("input", source)
        validate_office_package(source, extension)
        subprocess.run(
            [converter, "--convert-file", str(source), str(output)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            check=True,
        )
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


def jail_command(operation, converter, limit, cpu_seconds):
    """The parser for one operation, started in the job directory by jail.py."""
    python = ["/usr/bin/python3", "-I"]
    if operation in OFFICE_MAIN_PARTS:
        program = [*python, str(HERE / "preview.py"), "render", converter, operation]
        address_space = 0
    elif operation == "unpack":
        program, address_space = [*python, str(HERE / "folder_archive.py")], PYTHON_ADDRESS_SPACE
    elif operation == "text":
        # Read only the first 100 pages. Poppler writes UTF-8 output directly
        # to the bounded stdout file, with no shell or user-controlled options.
        program = ["/usr/bin/pdftotext", "-enc", "UTF-8", "-l", "100", "-nopgbrk", "input", "-"]
        address_space = 0
    else:
        raise ValueError(operation)
    return [*python, str(HERE / "jail.py"), str(limit), str(cpu_seconds), str(address_space),
            "--", *program]


def jail_environment(directory):
    return {
        "HOME": str(directory),
        "TMPDIR": str(directory),
        "LANG": "C.UTF-8",
        "PATH": "/usr/bin:/bin",
        "LOK_PATH": LOK_PATH,
    }


def end_jobs(scratch):
    """Leave nothing from the last file: no process, no scratch file."""
    if os.getpid() == 1:
        # PID 1 of the container's PID namespace: kill(-1) reaches every
        # other process in the container, including one that left the job's
        # session. Reap them so the next job starts with no children.
        try:
            os.kill(-1, signal.SIGKILL)
        except ProcessLookupError:
            pass
        while True:
            try:
                os.waitpid(-1, 0)
            except ChildProcessError:
                break
    for entry in scratch.iterdir():
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry)
        else:
            entry.unlink(missing_ok=True)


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
        input_types, output_type, input_limit, output_limit, timeout = job
        lengths = self.headers.get_all("Content-Length", [])
        content_types = self.headers.get_all("Content-Type", [])
        if (
            len(lengths) != 1 or not lengths[0].isascii()
            or not lengths[0].isdecimal() or len(lengths[0]) > 9
            or len(content_types) != 1 or content_types[0] not in input_types
            or "Content-Encoding" in self.headers or "Transfer-Encoding" in self.headers
        ):
            self.reply(400)
            return
        length = int(lengths[0])
        if not 1 <= length <= input_limit:
            self.reply(413)
            return
        # This unlinked file survives cleanup. The non-dumpable supervisor
        # can stream the result after it frees the parser for the next job.
        with tempfile.TemporaryFile(dir=self.server.scratch) as result_file:
            if not self.server.converting.acquire(blocking=False):
                self.reply(503)
                return
            try:
                status = self.run_job(
                    length, input_types[content_types[0]], output_limit, timeout, result_file,
                )
            finally:
                try:
                    end_jobs(self.server.scratch)
                except OSError:
                    # Restart and repeat cleanup before accepting any file.
                    print("drive parser scratch cleanup failed", file=sys.stderr, flush=True)
                    os._exit(1)
                self.server.converting.release()
            if status != 200:
                self.reply(status)
                return

            result_file.seek(0)
            self.connection.settimeout(BODY_SECONDS)
            self.send_response(200)
            self.send_header("Content-Type", output_type)
            self.send_header("Content-Length", str(os.fstat(result_file.fileno()).st_size))
            self.end_headers()
            shutil.copyfileobj(result_file, self.wfile)

    def run_job(self, length, operation, output_limit, timeout, result_file):
        directory = Path(tempfile.mkdtemp(dir=self.server.scratch))
        deadline = time.monotonic() + BODY_SECONDS
        try:
            with Path(directory, "input").open("xb") as output:
                while length:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError
                    self.connection.settimeout(remaining)
                    chunk = self.rfile.read1(min(length, 64 * 1024))
                    if not chunk:
                        return 400
                    output.write(chunk)
                    length -= len(chunk)
        except TimeoutError:
            return 408
        try:
            result = subprocess.run(
                jail_command(operation, self.server.converter, output_limit, timeout),
                stdin=subprocess.DEVNULL,
                stdout=result_file,
                stderr=subprocess.DEVNULL,
                cwd=directory,
                env=jail_environment(directory),
                timeout=timeout,
                start_new_session=True,
            )
        except (OSError, subprocess.TimeoutExpired):
            return 503
        size = os.fstat(result_file.fileno()).st_size
        if result.returncode == 2 or (
            operation == "text" and (result.returncode in (1, 3) or size == output_limit)
        ):
            return 422
        if result.returncode or size > output_limit:
            return 503
        if operation in OFFICE_MAIN_PARTS:
            result_file.seek(0)
            if size < 9 or result_file.read(5) != b"%PDF-":
                return 503
        if operation == "unpack" and size < 6:
            return 503
        return 200


class PreviewServer(http.server.ThreadingHTTPServer):
    request_queue_size = 8

    def __init__(self, address, converter, scratch, *, processing=False):
        super().__init__(address, PreviewRequest)
        self.converter = converter
        self.scratch = Path(scratch)
        self.connections = threading.BoundedSemaphore(4)
        self.converting = threading.Lock()
        self.operations = {
            "/convert": (OFFICE_INPUT_TYPES, PDF, MAX_UPLOAD, MAX_PREVIEW, CONVERT_SECONDS),
        }
        if processing:
            # -I omits the script directory. Resolve this image-owned module
            # there explicitly, rather than taking imports from the environment.
            spec = importlib.util.spec_from_file_location("folder_archive", HERE / "folder_archive.py")
            archive = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(archive)
            self.operations.update({
                "/unpack": ({ZIP: "unpack"}, BINARY, archive.MAX_BYTES, archive.MAX_REPLY_BYTES, 10),
                "/text": ({PDF: "text"}, TEXT, MAX_PREVIEW, MAX_TEXT, 15),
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


def require_hardened_container(scratch):
    """Refuse to serve unless the pod enforces the documented isolation."""
    status = dict(
        line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines() if ":" in line
    )
    failures = [
        name for name, ok in [
            ("container PID 1", os.getpid() == 1),
            ("non-root user", os.getuid() != 0 and os.getgid() != 0),
            ("no privilege escalation", status["NoNewPrivs"].strip() == "1"),
            ("seccomp filter", status["Seccomp"].strip() == "2"),
            ("no capabilities", all(int(status[key], 16) == 0 for key in ("CapEff", "CapPrm", "CapBnd", "CapAmb"))),
            ("read-only root filesystem", bool(os.statvfs("/").f_flag & os.ST_RDONLY)),
            ("no service account token", not Path("/var/run/secrets/kubernetes.io/serviceaccount").exists()),
            ("writable scratch", os.access(scratch, os.W_OK)),
        ] if not ok
    ]
    if failures:
        sys.exit("drive parser refused to start without: " + ", ".join(failures))


def make_non_dumpable():
    # Same-UID parsers cannot ptrace this process or open its /proc entries.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(4, 0, 0, 0, 0) != 0:  # PR_SET_DUMPABLE
        sys.exit("could not protect the parser supervisor")


if __name__ == "__main__":
    if sys.argv[1:2] == ["render"] and len(sys.argv) == 4 and sys.argv[3] in OFFICE_MAIN_PARTS:
        sys.exit(render_in_jail(sys.argv[2], sys.argv[3]))
    if sys.argv[1:]:
        sys.exit("unexpected arguments")
    require_hardened_container(SCRATCH)
    make_non_dumpable()
    # PID 1 ignores SIGTERM without a handler; let the pod stop promptly.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    end_jobs(SCRATCH)  # A previous container in this pod may have left files.
    subprocess.run(["/usr/bin/python3", "-I", str(HERE / "jail.py"), "--check"],
                   check=True, timeout=5, env={})
    with PreviewServer(
        ("0.0.0.0", 8090), CONVERTER, SCRATCH,
        processing=os.environ.get("WORKSPACE_DRIVE_PROCESSING") == "true",
    ) as server:
        server.serve_forever()
