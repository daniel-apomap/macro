import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECK = Path(__file__).with_name("preflight.py").resolve()


class UpgradeCheck(unittest.TestCase):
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
        self.migrations = self.repo / "crates/macro_db_client/migrations"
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
