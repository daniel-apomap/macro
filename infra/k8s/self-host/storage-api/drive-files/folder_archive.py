"""Decode one Drive folder ZIP inside the preview sandbox, never to paths."""

import json
import shutil
import stat
import struct
import sys
import tempfile
import unicodedata
import zipfile

MAX_BYTES = 25 * 1024 * 1024
MAX_ENTRIES = 64  # Includes implicit directories.
MAX_DEPTH = 12
MAX_PATH_BYTES = 1024
MAX_MANIFEST_BYTES = 64 * 1024
MAX_REPLY_BYTES = 4 + MAX_MANIFEST_BYTES + MAX_BYTES
FORMATS = {"docx", "gif", "jpeg", "jpg", "pdf", "png", "webp"}


class InvalidArchive(Exception):
    pass


def components(path):
    parts = path.split("/")
    if len(path.encode()) > MAX_PATH_BYTES or len(parts) > MAX_DEPTH:
        raise InvalidArchive
    for part in parts:
        if (
            not part
            or part != part.strip()
            or part in {".", ".."}
            or len(part.encode()) > 255
            or any(c in "\\:%" or ord(c) < 32 or ord(c) == 127 for c in part)
        ):
            raise InvalidArchive
    return parts


def ignored(part):
    return part.startswith((".", "~$")) or part.lower() in {
        "__macosx", "thumbs.db", "ehthumbs.db", "desktop.ini",
    }


def read_tree(archive):
    entries = archive.infolist()
    if not 1 <= len(entries) <= MAX_ENTRIES:
        raise InvalidArchive

    nodes = {}
    names = {}
    explicit = set()
    total = 0
    for entry in entries:
        directory = entry.is_dir()
        # orig_filename retains NULs, which ZipInfo strips from filename.
        path = entry.orig_filename[:-1] if directory else entry.orig_filename
        parts = components(path)
        mode = stat.S_IFMT(entry.external_attr >> 16)
        if (
            mode not in (0, stat.S_IFDIR if directory else stat.S_IFREG)
            or entry.flag_bits & 1
            or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
            or (directory and entry.file_size != 0)
            or path in explicit
        ):
            raise InvalidArchive
        explicit.add(path)
        total += entry.file_size
        if total > MAX_BYTES or (not directory and len(parts) == 1):
            raise InvalidArchive

        # Materialize the tree as names only. Reject path aliases, including
        # files used as parents, even when the conflict is with an ignored item.
        for length in range(1, len(parts) + 1):
            key = "/".join(parts[:length])
            alias = unicodedata.normalize("NFC", key).casefold()
            if names.setdefault(alias, key) != key:
                raise InvalidArchive
            info = entry if length == len(parts) and not directory else None
            if key in nodes and (nodes[key] is not None or info is not None):
                raise InvalidArchive
            nodes[key] = info
            if len(nodes) > MAX_ENTRIES:
                raise InvalidArchive

    if sum("/" not in path for path in nodes) != 1:
        raise InvalidArchive

    retained = {}
    for path, entry in sorted(nodes.items()):
        if any(ignored(part) for part in path.split("/")[1:]):
            continue
        if entry is not None:
            stem, dot, extension = path.rsplit("/", 1)[1].rpartition(".")
            if not stem or not dot or extension.lower() not in FORMATS or not entry.file_size:
                raise InvalidArchive
        retained[path] = entry
    return retained


def unpack(source, output):
    """Write 4-byte big-endian manifest length, JSON [path, size or null] rows, then file bytes."""
    with zipfile.ZipFile(source) as archive, tempfile.TemporaryFile() as payload:
        tree = read_tree(archive)
        manifest = []
        for path, entry in tree.items():
            if entry is None:
                manifest.append([path, None])
                continue

            # No extract() or path interpolation. ZipFile checks CRC at EOF;
            # count the actual output as well as the declared sizes.
            with archive.open(entry) as file:
                remaining = entry.file_size
                while chunk := file.read(min(64 * 1024, remaining + 1)):
                    remaining -= len(chunk)
                    if remaining < 0 or payload.tell() + len(chunk) > MAX_BYTES:
                        raise InvalidArchive
                    payload.write(chunk)
                if remaining:
                    raise InvalidArchive
            manifest.append([path, entry.file_size])

        data = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode()
        if len(data) > MAX_MANIFEST_BYTES:
            raise InvalidArchive
        output.write(struct.pack(">I", len(data)))
        output.write(data)
        payload.seek(0)
        shutil.copyfileobj(payload, output)


if __name__ == "__main__":
    try:
        unpack("/input", sys.stdout.buffer)
    except (InvalidArchive, OSError, ValueError, RuntimeError, EOFError, zipfile.BadZipFile):
        sys.exit(2)
