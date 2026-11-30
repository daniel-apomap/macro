"""Exercise the self-hosted OpenBao profile with a new local vault and synthetic data."""

import base64
from contextlib import contextmanager
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from uuid import uuid4

from provision_selfhost import SelfHostedOpenBao
from test_provision import issue


HERE = Path(__file__).resolve().parent
PROFILE = HERE.parent / "k8s/self-host/storage-api/passwords/openbao/openbao.hcl"
HOST = "workspace-openbao"
ADDRESS = f"https://{HOST}:8200"
ISSUER = "synthetic-passwords-issuer"


@unittest.skipUnless(os.environ.get("PASSWORDS_TEST_BAO_BIN"), "set PASSWORDS_TEST_BAO_BIN to OpenBao 2.7.2")
class SelfHostedRaft(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.bao = Path(os.environ["PASSWORDS_TEST_BAO_BIN"]).resolve(strict=True)
        issue(self.root, HOST)
        with socket.socket() as listener, socket.socket() as cluster:
            listener.bind(("127.0.0.1", 0))
            cluster.bind(("127.0.0.1", 0))
            self.port = listener.getsockname()[1]
            self.cluster_port = cluster.getsockname()[1]
        self.env = {
            "HOME": str(self.root),
            "BAO_ADDR": f"https://127.0.0.1:{self.port}",
            "BAO_TLS_SERVER_NAME": HOST,
            "BAO_CACERT": str(self.root / "ca.pem"),
            "BAO_CLIENT_TIMEOUT": "30s",
            "BAO_MAX_RETRIES": "0",
            "BAO_DISABLE_REDIRECTS": "true",
        }

    @contextmanager
    def server(self, storage, restore_applied=None):
        # Keep the profile's Raft, seal, request limit and audit settings. Change
        # only listener bindings and paths so no existing vault can be reached.
        storage.mkdir(exist_ok=True)
        config = (PROFILE.read_text()
                  .replace("0.0.0.0:8200", f"127.0.0.1:{self.port}")
                  .replace("127.0.0.1:8201", f"127.0.0.1:{self.cluster_port}")
                  .replace("/run/openbao/tls/tls.crt", str(self.root / "leaf.pem"))
                  .replace("/run/openbao/tls/tls.key", str(self.root / "leaf.key"))
                  .replace("/openbao/file/", f"{storage}/"))
        path = self.root / "server.hcl"
        path.write_text(config)
        started = threading.Event()
        lines = []
        process = subprocess.Popen(
            [self.bao, "server", f"-config={path}"],
            env={**self.env, "TMPDIR": str(storage)},
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )

        def collect():
            for line in process.stdout:
                lines.append(line)
                if b"==> OpenBao server started!" in line:
                    started.set()
                elif restore_applied is not None and b"running post snapshot restore invalidations" in line:
                    restore_applied.set()
            started.set()

        output = threading.Thread(target=collect, daemon=True)
        output.start()
        try:
            self.assertTrue(started.wait(10) and process.poll() is None, "disposable OpenBao did not start")
            yield lines
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            output.join(timeout=5)
            process.stdout.close()

    def client(self, token=""):
        return SelfHostedOpenBao(ADDRESS, token, self.root / "ca.pem", ("127.0.0.1", self.port))

    def cli(self, *args, env=None):
        return subprocess.run([self.bao, *args], env={**self.env, **(env or {})},
                              capture_output=True, timeout=35)

    def status(self, *, initialized, sealed):
        result = self.cli("status", "-format=json")
        self.assertEqual(result.returncode, 2 if sealed else 0, "unexpected probe exit code")
        state = json.loads(result.stdout)
        self.assertEqual((state["type"], state["initialized"], state["sealed"]), ("shamir", initialized, sealed))

    def initialize(self):
        self.status(initialized=False, sealed=True)
        # Initialization can take longer than the provisioner's 10-second API timeout.
        result = self.cli("operator", "init", "-key-shares=3", "-key-threshold=2", "-format=json")
        self.assertEqual(result.returncode, 0, "disposable vault initialization failed")
        return json.loads(result.stdout)

    def unseal(self, init):
        for index, share in enumerate(init["unseal_keys_b64"][:2]):
            state = self.client().request("PUT", "sys/unseal", {"key": share})
            self.assertEqual(state["sealed"], index == 0)
        self.status(initialized=True, sealed=False)

    def login(self, team, signing_key):
        def encode(value):
            return base64.urlsafe_b64encode(value).rstrip(b"=")

        now = int(time.time())
        claims = json.dumps({
            "iss": ISSUER, "sub": "macro-passwords-service", "aud": "macro-passwords",
            "team_id": str(team), "iat": now, "exp": now + 60, "audit_id": uuid4().hex,
        }).encode()
        payload = encode(b'{"alg":"RS256","typ":"JWT"}') + b"." + encode(claims)
        signature = subprocess.check_output(
            ["openssl", "dgst", "-sha256", "-sign", signing_key], input=payload, timeout=5,
        )
        jwt = (payload + b"." + encode(signature)).decode()
        login = self.client().request("POST", "auth/macro/login", {
            "role": "passwords-service", "jwt": jwt,
        }, f"team-{team}")
        self.assertEqual(login["auth"]["policies"], ["passwords-service"])
        return self.client(login["auth"]["client_token"])

    def test_manual_unseal_restart_and_snapshot_restore(self):
        data = self.root / "raft"
        snapshot = self.root / "synthetic.snap"
        signing_key = self.root / "signing.pem"
        public_key = self.root / "signing-public.pem"
        subprocess.run(
            ["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", signing_key],
            check=True, capture_output=True, timeout=5,
        )
        public_key.write_bytes(subprocess.check_output(["openssl", "pkey", "-in", signing_key, "-pubout"], timeout=5))
        team = uuid4()
        namespace = f"team-{team}"
        seed = "JBSWY3DPEHPK3PXP"

        with self.server(data) as logs:
            init = self.initialize()
            self.status(initialized=True, sealed=True)
            self.unseal(init)
            bad_tls = self.cli("status", env={"BAO_TLS_SERVER_NAME": "other.example.test"})
            self.assertEqual(bad_tls.returncode, 1, "probe must reject a certificate for another name")
            operator = {"BAO_TOKEN": init["root_token"]}
            provision = [
                sys.executable, "-B", HERE / "provision_selfhost.py", "--address", ADDRESS,
                "--ca-file", self.env["BAO_CACERT"], "--connect", f"127.0.0.1:{self.port}",
                "--team-id", str(team), "--jwt-public-key", public_key, "--jwt-issuer", ISSUER,
            ]
            result = subprocess.run(provision, env={**self.env, **operator}, capture_output=True, timeout=15)
            self.assertEqual(result.returncode, 0, "team provisioning over verified TLS failed")
            value_role = self.login(team, signing_key)
            for cas in (0, 1):
                value_role.request("POST", "passwords/data/item", {
                    "options": {"cas": cas}, "data": {"password": f"synthetic-value-{cas}"},
                }, namespace)
            value_role.request("POST", "totp/keys/item", {"key": seed}, namespace)
            self.assertEqual(self.cli("operator", "raft", "snapshot", "save", snapshot, env=operator).returncode, 0)

        audit = b"".join(logs)
        self.assertIn(b"hmac-sha256:", audit)
        for value in (init["root_token"], *init["unseal_keys_b64"], seed, "synthetic-value-"):
            self.assertFalse(value.encode() in audit, "fixture credential appeared in OpenBao output")

        with self.server(data):
            self.status(initialized=True, sealed=True)
            self.unseal(init)
            # Provisioning after an ordinary restart must leave values and versions intact.
            result = subprocess.run(provision, env={**self.env, **operator}, capture_output=True, timeout=15)
            self.assertEqual(result.returncode, 0, "team reprovisioning failed")
            value_role = self.login(team, signing_key)
            current = value_role.request("GET", "passwords/data/item", namespace=namespace)
            self.assertEqual(current["data"]["data"]["password"], "synthetic-value-1")

        restore = self.root / "replacement"
        restore_applied = threading.Event()
        with self.server(restore, restore_applied):
            temporary = self.initialize()
            self.unseal(temporary)
            replacement_operator = {"BAO_TOKEN": temporary["root_token"]}
            command = ("operator", "raft", "snapshot", "restore")
            result = self.cli(*command, snapshot, env=replacement_operator)
            self.assertNotEqual(result.returncode, 0, "different seal must not restore without approving force")
            # Force is only for this new, disposable data directory and temporary seal.
            result = self.cli(*command, "-force", snapshot, env=replacement_operator)
            self.assertEqual(result.returncode, 0, "snapshot restore request failed")
            # The HTTP response arrives before OpenBao commits the restore.
            self.assertTrue(restore_applied.wait(15), "snapshot did not reach post-restore invalidation")

        with self.server(restore):
            self.status(initialized=True, sealed=True)
            self.unseal(init)
            value_role = self.login(team, signing_key)
            for version in (1, 2):
                restored = value_role.request("GET", f"passwords/data/item?version={version}", namespace=namespace)
                self.assertEqual(restored["data"]["data"]["password"], f"synthetic-value-{version - 1}")
            code = value_role.request("GET", "totp/code/item", namespace=namespace)["data"]["code"]
            self.assertRegex(code, r"^\d{6}$")
