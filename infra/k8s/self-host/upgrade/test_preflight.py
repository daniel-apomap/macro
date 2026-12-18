import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

from check_network import missing_paths, permits
from pilot import check_media_relay, crm_authoring, pilot_flags

CHECK = Path(__file__).with_name("preflight.py").resolve()
SYNC = CHECK.with_name("sync-upstream.sh")


class UpgradeCheck(unittest.TestCase):
    def test_agent_directory_is_not_the_browser_auth_listener(self):
        root = CHECK.parents[1]
        policies = [doc for path in ("mail/network.yaml", "agents/network.yaml", "agents/directory.yaml")
                    for doc in yaml.safe_load_all((root / path).read_text())]
        self.assertEqual(list(missing_paths(policies, agent_directory=True)), [])
        specs = [doc["spec"] for doc in policies if doc["kind"] == "NetworkPolicy"]
        self.assertFalse(permits(specs, "egress", "workspace-agents", "workspace-auth", 8080))
        self.assertFalse(permits(specs, "ingress", "workspace-auth", "workspace-gateway", 8082))

    def test_chat_images_require_the_private_file_service_in_both_directions(self):
        root = CHECK.parents[1]
        policies = [doc for component in ("mail", "agents", "static-files")
                    for doc in yaml.safe_load_all((root / component / "network.yaml").read_text())]
        self.assertEqual(list(missing_paths(policies, chat_images=True)), [])
        for direction, app in [("ingress", "workspace-static-files"), ("egress", "workspace-agents")]:
            remaining = [doc for doc in policies
                         if not (direction in doc["spec"] and
                                 doc["spec"]["podSelector"].get("matchLabels", {}).get("app") == app)]
            self.assertIn(f"workspace-agents to workspace-static-files TCP/8080: missing explicit {direction}",
                          list(missing_paths(remaining, chat_images=True)))

    def test_transcription_without_video_still_needs_the_advertised_media_ports(self):
        direct = CHECK.parents[2] / "upcloud-workspace/pilot/direct-media"
        component = yaml.safe_load((direct / "kustomization.yaml").read_text())
        objects = [yaml.safe_load((direct / path).read_text()) for path in component["resources"]]
        relay = next(doc for doc in objects if doc["metadata"]["name"] == "pilot-call-processing-relay")
        network = {"kind": "ConfigMap", "metadata": {"name": "workspace-meeting-network"},
                   "data": {"media-address": "1.1.1.1"}}
        workers = {"workspace-call-transcriber": {"replicas": 1}}
        with self.assertRaisesRegex(SystemExit, "pilot-call-processing-relay"):
            check_media_relay([network], workers)
        rule = relay["spec"]["egress"][0]
        rule["to"][0]["ipBlock"]["cidr"] = "1.1.1.1/32"
        check_media_relay([network, relay], workers)
        workers["workspace-livekit-egress"] = {"replicas": 1}
        check_media_relay([network, relay], workers)
        rule["ports"][1]["protocol"] = "TCP"
        with self.assertRaisesRegex(SystemExit, "UDP 3478"):
            check_media_relay([network, relay], workers)

    def test_enrichment_reaches_only_the_preview_service_from_workers(self):
        root = CHECK.parents[1] / "mail"
        objects = [doc for path in (root / "network.yaml", root / "crm-enrichment/network.yaml")
                   for doc in yaml.safe_load_all(path.read_text())]
        self.assertEqual(list(missing_paths(objects, enrichment=True)), [])
        policies = [doc["spec"] for doc in objects]
        self.assertFalse(permits(policies, "egress", "workspace-email", "workspace-unfurl", 8080))
        self.assertFalse(permits(policies, "egress", "workspace-email-workers",
                                 "workspace-image-proxy", 8080))
        policies[-1]["ingress"][0]["ports"][0]["port"] = 80
        self.assertIn("workspace-email-workers to workspace-unfurl TCP/8080: missing explicit ingress",
                      list(missing_paths(objects, enrichment=True)))

    def test_worker_profile_needs_both_session_route_files(self):
        setting = {"name": "DSS_WORKSPACE_EMAIL_POLICY", "value": "true"}
        storage = {"template": {"spec": {"containers": [{"name": "api", "env": [setting]}]}}}
        routes = {"data-workflows-crm-email-policy.routes": "policy"}
        objects = [{"kind": "ConfigMap", "metadata": {"name": "workspace-gateway-nginx-test"},
                    "data": routes}]
        self.assertFalse(crm_authoring(objects, storage))
        routes["data-workflows-crm-email-workers.routes"] = "preview"
        with self.assertRaises(SystemExit):
            crm_authoring(objects, storage)
        setting["value"] = "workers"
        self.assertTrue(crm_authoring(objects, storage))
        routes.clear()
        with self.assertRaises(SystemExit):
            crm_authoring(objects, storage)

    def test_operator_network_requires_both_sides(self):
        components = CHECK.parents[1]
        policies = [doc for component in ("mail", "meetings")
                    for doc in yaml.safe_load_all((components / component / "network.yaml").read_text())]
        self.assertEqual(list(missing_paths(policies, offboard=True)), [])
        policies = [p for p in policies if p["metadata"]["name"] != "workspace-auth-email-egress"]
        self.assertIn("workspace-offboard to workspace-email TCP/8080: missing explicit egress",
                      list(missing_paths(policies, offboard=True)))

    def test_render_rejects_disabled_workers_and_wrong_pod_labels(self):
        names = ("auth", "storage", "agents", "email", "email-workers", "static-files",
                 "calendar", "notification", "documents", "gateway", "livekit", "dragonfly",
                 "kafka", "connection-gateway")
        objects = [{"kind": "Deployment", "metadata": {"name": "workspace-" + name},
                    "spec": {"replicas": 0 if name == "email-workers" else 1,
                             "template": {"metadata": {"labels": {"app": "workspace-" + name}},
                                          "spec": {"containers": []}}}} for name in names]
        objects[0]["spec"]["template"]["metadata"]["labels"]["app"] = "other"
        with self.assertRaises(SystemExit) as failure:
            pilot_flags(objects)
        self.assertIn("workspace-email-workers is scaled to zero", str(failure.exception))
        self.assertIn("workspace-auth has the wrong pod app label", str(failure.exception))
        self.assertIn("pilot-database-egress must select workspace-offboard", str(failure.exception))

    def test_network_checks_both_peers_and_the_transport(self):
        rule = {"to": [{"podSelector": {"matchLabels": {"app": "storage"}}}],
                "ports": [{"port": 8080}]}
        policies = [{"podSelector": {"matchExpressions": [
            {"key": "app", "operator": "In", "values": ["email", "workers"]},
        ]}, "egress": [rule]}]
        self.assertTrue(permits(policies, "egress", "workers", "storage", 8080))
        self.assertFalse(permits(policies, "egress", "gateway", "storage", 8080))
        self.assertFalse(permits(policies, "egress", "workers", "static-files", 8080))
        self.assertFalse(permits(policies, "ingress", "storage", "workers", 8080))
        rule["ports"][0]["protocol"] = "UDP"
        self.assertFalse(permits(policies, "egress", "workers", "storage", 8080))

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo, text=True).strip()

    def commit(self, name, contents):
        (self.migrations / name).write_text(contents)
        self.git("add", ".")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.test")
        self.migrations = self.repo / "crates/macro_db/macro_db_client/migrations"
        self.migrations.mkdir(parents=True)
        self.base = self.commit("0001_base.sql", "SELECT 1;")
        self.git("switch", "-qc", "fork")
        self.release = self.commit("0003_private.sql", "SELECT 3;")
        self.git("switch", "-q", "main")

    def check(self, *options):
        return subprocess.run([sys.executable, CHECK, "main", "--release", self.release, *options],
                              cwd=self.repo, text=True, capture_output=True)

    def test_interleaved_forward_and_reverse(self):
        self.commit("0002_added.up.sql", "SELECT 2;")
        tip = self.commit("0002_added.down.sql", "SELECT -2;")
        report = self.check()
        self.assertEqual(report.returncode, 0, report.stderr)
        self.assertIn("high-water mark: 2", report.stdout)
        self.assertEqual(self.git("rev-parse", "HEAD"), tip)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_collision_with_distinct_filenames(self):
        self.commit("0003_added.sql", "SELECT 4;")
        self.assertIn("duplicate SQLx version 3", self.check().stderr)

    def test_release_summary_includes_fork_changes_when_upstream_is_current(self):
        self.git("switch", "-q", "fork")
        for name in ("services/mail/src/config.rs", "infra/k8s/mail/network.yaml",
                     "crates/search/grants.sql", "Cargo.lock"):
            path = self.repo / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("fixture")
        self.git("add", ".")
        self.git("commit", "-qm", "candidate")
        report = self.check("--candidate", "HEAD")
        self.assertEqual(report.returncode, 0, report.stderr)
        self.assertIn("Incoming paths: 0", report.stdout)
        self.assertIn("Release to candidate: 4 changed paths", report.stdout)
        self.assertIn("Service directories: mail", report.stdout)
        self.assertIn("review runtime settings: services/mail/src/config.rs", report.stdout)
        self.assertIn("review deployment or routing: infra/k8s/mail/network.yaml", report.stdout)
        self.assertIn("review database grants: crates/search/grants.sql", report.stdout)
        self.assertIn("review build inputs: Cargo.lock", report.stdout)

    def test_sync_stops_before_creating_a_branch_on_migration_collision(self):
        self.commit("0003_added.sql", "SELECT 4;")
        self.git("switch", "-q", "fork")
        self.git("remote", "add", "upstream", self.repo.as_uri())
        checks = self.repo / "infra/k8s/self-host/upgrade"
        checks.mkdir(parents=True)
        shutil.copy(CHECK, checks)
        result = subprocess.run([shutil.which("bash"), SYNC.as_posix(), "fork"],
                                cwd=self.repo, text=True, capture_output=True, timeout=30)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("duplicate SQLx version 3", result.stderr)
        self.assertEqual(self.git("branch", "--show-current"), "fork")
        self.assertEqual(self.git("rev-parse", "HEAD"), self.release)
        self.assertEqual(self.git("branch", "--list", "sync/*"), "")

    def test_rewritten_applied_file(self):
        self.commit("0001_base.sql", "SELECT 1; -- different checksum")
        self.assertIn("modified released fork migrations", self.check().stderr)

    def test_shallow_fork_requires_the_real_history(self):
        shallow = self.repo / "shallow"
        self.git("clone", "-q", "--depth=1", "--no-local", "--branch=fork", str(self.repo), str(shallow))
        subprocess.run(["git", "fetch", "-q", "--depth=1", "origin", "main"],
                       cwd=shallow, check=True)
        result = subprocess.run([sys.executable, CHECK, "FETCH_HEAD"], cwd=shallow,
                                text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("full-history clone", result.stderr)

    def test_sync_keeps_the_fetched_target_if_upstream_moves_while_deepening(self):
        selected = self.commit("0002_selected.sql", "SELECT 2;")
        self.git("switch", "-qc", "next-upstream")
        newer = self.commit("0004_newer.sql", "SELECT 4;")
        self.git("switch", "-q", "main")
        shallow = self.repo / "shallow"
        self.git("clone", "-q", "--depth=1", "--no-local", "--branch=fork", str(self.repo), str(shallow))
        checks = shallow / "infra/k8s/self-host/upgrade"
        checks.mkdir(parents=True)
        shutil.copy(CHECK, checks)
        for args in (
            ("remote", "add", "upstream", self.repo.as_uri()),
            ("config", "user.name", "Test"),
            ("config", "user.email", "test@example.test"),
        ):
            subprocess.run(["git", *args], cwd=shallow, check=True)
        bin_path = self.repo / "bin"
        bin_path.mkdir()
        git = bin_path / "git"
        git.write_text(
            """#!/bin/sh
set -eu
case "$*" in
    "fetch --no-tags --deepen=200 upstream "*)
        "$REAL_GIT" -C "$UPSTREAM" update-ref refs/heads/main "$NEWER" "$SELECTED"
        ;;
esac
exec "$REAL_GIT" "$@"
"""
        )
        git.chmod(0o700)
        env = {
            **os.environ,
            "PATH": os.pathsep.join((str(bin_path), os.environ["PATH"])),
            "REAL_GIT": Path(shutil.which("git")).as_posix(),
            "UPSTREAM": self.repo.as_posix(),
            "SELECTED": selected,
            "NEWER": newer,
        }
        result = subprocess.run([shutil.which("bash"), SYNC.as_posix(), "fork"], cwd=shallow, env=env,
                                text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.git("rev-parse", "main"), newer)
        parent = subprocess.check_output(["git", "rev-parse", "HEAD^2"], cwd=shallow, text=True)
        self.assertEqual(parent.strip(), selected)

    def test_resolution_cannot_drop_upstream_or_published_fork_sql(self):
        self.commit("0002_added.sql", "SELECT 2;")
        self.assertNotEqual(self.check("--candidate", "main").returncode, 0)
        self.git("merge", "--no-edit", "fork")
        self.git("tag", "merged")
        self.assertEqual(self.check("--candidate", "merged").returncode, 0)
        self.git("rm", "-q", str(self.migrations / "0002_added.sql"))
        self.git("commit", "-qm", "bad resolution")
        result = subprocess.run([sys.executable, CHECK, "merged^1", "--release", self.release,
                                 "--candidate", "HEAD"], cwd=self.repo, text=True, capture_output=True)
        self.assertIn("modified upstream migrations", result.stderr)
