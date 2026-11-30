"""Render an isolated, one-shot Drive preview probe for one Kubernetes worker."""

import argparse
from pathlib import Path
import re
import sys

import yaml


FILES = Path(__file__).resolve().parents[3] / "self-host/storage-api/drive-files"


def render(node_hostname, image, pull_secret, *, processing=False, runtime_class=None):
    deployment, = (
        obj for obj in yaml.safe_load_all((FILES / "preview.yaml").read_text())
        if obj["kind"] == "Deployment"
    )
    template = deployment["spec"]["template"]["spec"]
    container, = template["containers"]
    container["image"] = image
    # Use the release's seccomp profile, limits and scratch mount. The probe
    # runs *before* the operator labels any worker suitable for the Deployment.
    template["nodeSelector"] = {"kubernetes.io/hostname": node_hostname}
    if runtime_class is not None:
        template["runtimeClassName"] = runtime_class
    template["imagePullSecrets"] = [{"name": pull_secret}]
    template["restartPolicy"] = "Never"
    del container["readinessProbe"], container["ports"]
    name = "workspace-drive-preview-probe"
    template["volumes"].append({"name": "fixture", "configMap": {"name": name}})
    container["volumeMounts"].append({"name": "fixture", "mountPath": "/opt/probe", "readOnly": True})
    # Import the supervisor and archive processor from the image, not the
    # fixtures. Poppler checks the synthetic PDF without exporting it.
    container["command"] = [
        "/usr/bin/python3", "-I", "-B", "-c",
        """
import os
import sys
import unittest
from pathlib import Path

sys.path[:0] = ["/usr/local/lib", "/opt/probe"]
import preview

# A valid pod manifest does not prove the installed handler enforced it.
status = dict(line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines() if ":" in line)
assert status["NoNewPrivs"].strip() == "1" and status["Seccomp"].strip() == "2"
assert all(int(status[key], 16) == 0 for key in ("CapEff", "CapPrm", "CapBnd", "CapAmb"))
assert os.getuid() == os.getgid() == 1000
assert os.statvfs("/").f_flag & os.ST_RDONLY
assert not Path("/var/run/secrets/kubernetes.io/serviceaccount/token").exists()

os.environ["WORKSPACE_CONVERT_BINARY"] = preview.CONVERTER
unittest.main(module=None, verbosity=2)
""",
    ]
    container["args"] = ["test_preview"]
    fixtures = ["test_preview.py"]
    if processing:
        container["args"].append("test_processing")
        fixtures.extend(["test_processing.py", "make_fixtures.py"])

    # One probe at a time per namespace. Use create, not apply, so an old or
    # concurrent Job cannot be mistaken for the image under test.
    labels = {"app": name}
    return [
        {
            "apiVersion": "v1", "kind": "ConfigMap", "metadata": {"name": name},
            "immutable": True, "data": {file: (FILES / file).read_text() for file in fixtures},
        },
        {
            "apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy",
            "metadata": {"name": name},
            "spec": {"podSelector": {"matchLabels": labels}, "policyTypes": ["Ingress", "Egress"]},
        },
        {
            "apiVersion": "batch/v1", "kind": "Job", "metadata": {"name": name},
            "spec": {
                "backoffLimit": 0, "activeDeadlineSeconds": 150, "ttlSecondsAfterFinished": 600,
                "template": {"metadata": {"labels": labels}, "spec": template},
            },
        },
    ]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("node_hostname", help="Value of the worker's kubernetes.io/hostname label")
    parser.add_argument("image", help="Private converter image pinned by manifest digest")
    parser.add_argument("pull_secret", help="Name of the existing registry pull Secret")
    parser.add_argument("--processing", action="store_true", help="Also qualify folder ZIP and PDF text processing")
    parser.add_argument("--runtime-class", help="Installed RuntimeClass selected for the release on this node")
    args = parser.parse_args()
    if not re.fullmatch(r"[^@\s]+@sha256:[a-f0-9]{64}", args.image):
        parser.error("image must use an immutable sha256 manifest digest")
    yaml.safe_dump_all(
        render(args.node_hostname, args.image, args.pull_secret, processing=args.processing,
               runtime_class=args.runtime_class), sys.stdout,
    )
