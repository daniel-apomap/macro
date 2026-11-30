"""Prepare a verified, secret-free filesystem overlay for a dedicated parser node."""

import argparse
import hashlib
from pathlib import Path
import tarfile
import tempfile


HERE = Path(__file__).resolve().parent
RELEASE_SHA256 = "476ad90adc3eb66c825fda773a862510d521bbd06e750329c8367776abe29860"


def stage(archive, destination):
    if destination.exists():
        raise ValueError("stage into a new directory, never over a node filesystem")

    with archive.open("rb") as binary:
        if hashlib.file_digest(binary, "sha256").hexdigest() != RELEASE_SHA256:
            raise ValueError("unexpected gVisor release digest")
        binary.seek(0)
        with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
            root = Path(temp) / "root"
            tools = root / "usr/local/bin"
            tools.mkdir(parents=True)
            with tarfile.open(fileobj=binary, mode="r:bz2") as tar:
                tar.extractall(tools, filter="data")
            for name in ("runsc", "containerd-shim-runsc-v1"):
                if not (tools / name).is_file():
                    raise ValueError(f"missing runtime executable: {name}")
            if not (tools / "gvisor-bin").is_dir():
                raise ValueError("missing gVisor sidecars")
            for src, target in [
                ("containerd.toml", "etc/containerd/conf.d/drive-parser.toml"),
                ("workload-seccomp.json", "var/lib/kubelet/seccomp/workspace-drive-preview.json"),
            ]:
                path = root / target
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes((HERE / src).read_bytes())
            # Do not carry the build user's umask onto node directories.
            for path in [root, *root.rglob("*")]:
                if path.is_dir():
                    path.chmod(0o755)
                elif path.is_file():
                    path.chmod(0o755 if path.stat().st_mode & 0o111 else 0o644)
            root.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="official release-20261123.2 amd64 gvisor.tar.bz2")
    parser.add_argument("destination", type=Path, help="new staging directory")
    args = parser.parse_args()
    stage(args.archive, args.destination)
