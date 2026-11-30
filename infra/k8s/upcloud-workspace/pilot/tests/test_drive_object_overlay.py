"""Render the pilot's Drive profiles and object access without a cluster."""

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import yaml

K8S = Path(__file__).resolve().parents[3]
PILOT = "upcloud-workspace/pilot"
DRIVE = "self-host/storage-api/drive-files"
POLICY = ("CiliumNetworkPolicy", "pilot-dss-drive-object-egress")
HOST = "private-objects.example.test"
OBJECT_ENV = {
    "AWS_ENDPOINT_URL_S3",
    "DOCUMENT_STORAGE_BUCKET",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
}


def render(root, opt_in, drive_components=()):
    overlay = {
        "apiVersion": "kustomize.config.k8s.io/v1beta1",
        "kind": "Kustomization",
        "namespace": "macro-pilot",
        "resources": [f"{PILOT}/cluster", "self-host/storage-deps"],
        "components": [f"{PILOT}/storage-reader", "self-host/storage-api/browser-graphql"],
    }
    if opt_in:
        overlay["components"].append(f"{PILOT}/drive-objects")
        overlay["patches"] = [
            {
                "target": {"kind": POLICY[0], "name": POLICY[1]},
                "patch": yaml.safe_dump(
                    [
                        {
                            "op": "replace",
                            "path": "/spec/egress/0/toFQDNs/0/matchName",
                            "value": HOST,
                        }
                    ]
                ),
            }
        ]
    overlay["components"].extend(drive_components)
    (root / "kustomization.yaml").write_text(yaml.safe_dump(overlay))
    result = subprocess.run(
        [os.environ.get("KUBECTL", "kubectl"), "kustomize", root],
        capture_output=True,
        text=True,
        timeout=20,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return {
        (doc["kind"], doc["metadata"]["name"]): doc
        for doc in yaml.safe_load_all(result.stdout)
        if doc
    }


def pod_spec(manifests, deployment):
    return manifests["Deployment", deployment]["spec"]["template"]["spec"]


def env_refs(manifests, deployment):
    container = pod_spec(manifests, deployment)["containers"][0]
    return {env["name"]: env for env in container["env"] if env["name"] in OBJECT_ENV}


def api_env(manifests):
    api, = pod_spec(manifests, "workspace-storage")["containers"]
    return {env["name"]: env.get("value") for env in api["env"]}


class ObjectOverlayTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.root = Path(directory.name) / "k8s"
        shutil.copytree(
            K8S,
            cls.root,
            ignore=shutil.ignore_patterns(
                ".terraform", "*.tfstate*", "*.tfvars*", "*.tfplan", "*.tfbackend",
            ),
        )

    def test_only_dss_gains_one_fqdn_rule_and_uses_a_separate_secret(self):
        baseline = render(self.root, False)
        enabled = render(self.root, True)
        uploads = render(self.root, True, [f"{DRIVE}/browser"])
        word = render(self.root, True, [DRIVE])

        self.assertEqual(enabled.keys() - baseline.keys(), {POLICY})
        self.assertEqual(baseline.keys() - enabled.keys(), set())
        self.assertEqual(
            {key for key in baseline if baseline[key] != enabled[key]},
            {("Deployment", "workspace-storage")},
        )
        self.assertEqual(enabled[POLICY]["metadata"]["namespace"], "macro-pilot")
        self.assertEqual(
            enabled[POLICY]["spec"],
            {
                "endpointSelector": {"matchLabels": {"app": "workspace-storage"}},
                "egress": [
                    {
                        "toFQDNs": [{"matchName": HOST}],
                        "toPorts": [{"ports": [{"port": "443", "protocol": "TCP"}]}],
                    }
                ],
            },
        )
        self.assertEqual(
            enabled["CiliumNetworkPolicy", "pilot-object-egress"]["spec"][
                "endpointSelector"
            ],
            {
                "matchLabels": {"app": "workspace-documents"},
            },
        )
        db = enabled["CiliumNetworkPolicy", "pilot-database-egress"]["spec"]
        self.assertIn(
            "workspace-storage", db["endpointSelector"]["matchExpressions"][0]["values"]
        )
        self.assertIn("dns", db["egress"][0]["toPorts"][0]["rules"])
        self.assertEqual(
            env_refs(enabled, "workspace-storage"),
            {
                key: {
                    "name": key,
                    "valueFrom": {
                        "secretKeyRef": {
                            "name": "workspace-storage-drive-objects",
                            "key": key,
                        }
                    },
                }
                for key in OBJECT_ENV
            },
        )
        self.assertEqual(set(env_refs(baseline, "workspace-storage")), OBJECT_ENV)

        # Provisioning the bucket alone does not route a single upload.
        self.assertNotIn("DSS_PRIVATE_DRIVE_UPLOADS", api_env(enabled))
        self.assertEqual(api_env(uploads)["DSS_PRIVATE_DRIVE_UPLOADS"], "true")
        self.assertNotIn("DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN", api_env(uploads))
        self.assertNotIn(("Deployment", "workspace-drive-preview"), uploads)
        self.assertIn(("Deployment", "workspace-drive-preview"), word)
        self.assertEqual(api_env(word)["DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN"], "http://workspace-drive-preview:8090")
        for profile in (uploads, word):
            self.assertEqual(env_refs(profile, "workspace-storage"), env_refs(enabled, "workspace-storage"))
            self.assertEqual(profile[POLICY], enabled[POLICY])

    def test_processing_requires_the_full_worker_to_be_rendered_first(self):
        for components in (
            [f"{DRIVE}/browser", f"{DRIVE}/processing"],
            [f"{DRIVE}/processing", DRIVE],
        ):
            with self.subTest(components=components):
                with self.assertRaisesRegex(RuntimeError, "workspace-drive-preview"):
                    render(self.root, True, components)

    def test_pilot_runtime_selects_only_the_dedicated_parser(self):
        runtime = f"{PILOT}/drive-objects/parser-runtime"
        with self.assertRaisesRegex(RuntimeError, "workspace-drive-preview"):
            render(self.root, True, [f"{DRIVE}/browser", runtime])
        base = render(self.root, True, [DRIVE, f"{DRIVE}/processing"])
        installed = render(self.root, True, [DRIVE, f"{DRIVE}/processing", runtime])
        cls = installed.pop(("RuntimeClass", "drive-parser"))
        self.assertNotIn("namespace", cls["metadata"])
        self.assertEqual(cls["scheduling"]["nodeSelector"], {"role": "drive-parser"})
        pod = pod_spec(installed, "workspace-drive-preview")
        self.assertEqual(pod.pop("runtimeClassName"), cls["metadata"]["name"])
        self.assertEqual(installed, base)

    def test_processing_mounts_routes_and_preserves_worker_boundaries(self):
        word = render(self.root, True, [DRIVE])
        processing = render(self.root, True, [DRIVE, f"{DRIVE}/processing"])
        self.assertNotIn("DSS_PRIVATE_DRIVE_TEXT_ENABLED", api_env(word))
        self.assertEqual(
            api_env(processing), api_env(word) | {"DSS_PRIVATE_DRIVE_TEXT_ENABLED": "true"},
        )
        self.assertEqual(processing[POLICY], word[POLICY])
        self.assertEqual(env_refs(processing, "workspace-storage"), env_refs(word, "workspace-storage"))

        preview = pod_spec(processing, "workspace-drive-preview")
        container, = preview["containers"]
        self.assertEqual(
            container.pop("env"), [{"name": "WORKSPACE_DRIVE_PROCESSING", "value": "true"}],
        )
        self.assertEqual(preview, pod_spec(word, "workspace-drive-preview"))
        for profile, has_processing in ((word, False), (processing, True)):
            gateway = pod_spec(profile, "workspace-gateway")
            routes, = (
                volume["configMap"]["name"] for volume in gateway["volumes"]
                if volume["name"] == "rtc-routes"
            )
            self.assertEqual(
                "drive-processing.conf" in profile["ConfigMap", routes]["data"], has_processing,
            )

        self.assertEqual(processing["NetworkPolicy", "workspace-drive-preview"]["spec"]["egress"], [])
        inbound = processing["NetworkPolicy", "workspace-drive-preview-from-gateway"]["spec"]
        outbound = processing["NetworkPolicy", "workspace-gateway-to-drive-preview"]["spec"]
        self.assertEqual(inbound["policyTypes"], ["Ingress"])
        self.assertEqual(outbound["policyTypes"], ["Egress"])
        port = {"ports": [{"protocol": "TCP", "port": 8090}]}
        gateway = {"podSelector": {"matchLabels": {"app": "workspace-gateway"}}}
        worker = {"podSelector": {"matchLabels": {"app": "workspace-drive-preview"}}}
        self.assertEqual(inbound["podSelector"], worker["podSelector"])
        self.assertEqual(outbound["podSelector"], gateway["podSelector"])
        self.assertEqual(inbound["ingress"], [{"from": [gateway], **port}])
        self.assertEqual(outbound["egress"], [{"to": [worker], **port}])


if __name__ == "__main__":
    unittest.main()
