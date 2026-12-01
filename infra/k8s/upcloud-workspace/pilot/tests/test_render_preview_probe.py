"""Verify that the per-node fixture retains the release worker's isolation."""

from pathlib import Path
import subprocess
import sys
import unittest

import yaml

from render_preview_probe import FILES, render


class PreviewProbeTest(unittest.TestCase):
    def test_probe_uses_release_isolation_and_no_service(self):
        deployment = next(
            obj for obj in yaml.safe_load_all((FILES / "preview.yaml").read_text())
            if obj["kind"] == "Deployment"
        )
        release = deployment["spec"]["template"]["spec"]
        release_container, = release["containers"]
        image = "registry.example.test/preview@sha256:" + "a" * 64

        for processing in (False, True):
            with self.subTest(processing=processing):
                files, deny, job = render("worker-1", image, "fixture-pull", processing=processing)
                self.assertEqual([files["kind"], deny["kind"], job["kind"]], [
                    "ConfigMap", "NetworkPolicy", "Job",
                ])
                self.assertTrue(files["immutable"])
                template = job["spec"]["template"]
                pod = template["spec"]
                container, = pod["containers"]
                self.assertEqual(pod["securityContext"], release["securityContext"])
                self.assertEqual(container["securityContext"], release_container["securityContext"])
                self.assertEqual(container["resources"], release_container["resources"])
                self.assertFalse(pod["automountServiceAccountToken"])
                self.assertFalse(pod["enableServiceLinks"])
                self.assertEqual(pod["nodeSelector"], {"kubernetes.io/hostname": "worker-1"})
                self.assertNotIn("runtimeClassName", pod)
                self.assertEqual(pod["tolerations"], [
                    {"key": "dedicated", "operator": "Equal", "value": "drive-parser", "effect": "NoSchedule"},
                ])
                self.assertEqual(pod["imagePullSecrets"], [{"name": "fixture-pull"}])
                self.assertEqual(container["imagePullPolicy"], "Always")
                self.assertEqual(container["image"], image)
                self.assertIn('"/usr/local/lib/drive-parser"', container["command"][-1])
                self.assertIn("preview.require_hardened_container(preview.SCRATCH)", container["command"][-1])
                self.assertNotIn("env", container)
                self.assertNotIn("envFrom", container)
                self.assertEqual(pod["volumes"], [
                    *release["volumes"],
                    {"name": "fixture", "configMap": {"name": files["metadata"]["name"]}},
                ])
                self.assertEqual(container["volumeMounts"], [
                    *release_container["volumeMounts"],
                    {"name": "fixture", "mountPath": "/opt/probe", "readOnly": True},
                ])
                labels = template["metadata"]["labels"]
                self.assertNotEqual(labels, deployment["spec"]["selector"]["matchLabels"])
                self.assertEqual(deny["spec"], {
                    "podSelector": {"matchLabels": labels},
                    "policyTypes": ["Ingress", "Egress"],
                })
                self.assertEqual(pod["restartPolicy"], "Never")
                self.assertEqual(job["spec"]["backoffLimit"], 0)
                self.assertGreater(job["spec"]["activeDeadlineSeconds"], 0)

                if processing:
                    self.assertEqual(container["args"], ["test_preview", "test_processing"])
                    self.assertEqual(files["data"].keys(), {
                        "test_preview.py", "test_processing.py", "make_fixtures.py",
                    })
                else:
                    self.assertEqual(container["args"], ["test_preview"])
                    self.assertEqual(files["data"].keys(), {"test_preview.py", "make_fixtures.py"})

    def test_runtime_override_preserves_release_isolation(self):
        args = ("worker-1", "registry.example.test/preview@sha256:" + "b" * 64, "fixture-pull")
        expected = render(*args, processing=True)
        expected[-1]["spec"]["template"]["spec"]["runtimeClassName"] = "parser-runtime"
        self.assertEqual(render(*args, processing=True, runtime_class="parser-runtime"), expected)

    def test_cli_rejects_mutable_image(self):
        result = subprocess.run(
            [sys.executable, str(Path(__file__).with_name("render_preview_probe.py")),
             "worker-1", "registry.example.test/preview:latest", "fixture-pull"],
            capture_output=True, text=True, timeout=5,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("immutable sha256 manifest digest", result.stderr)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
