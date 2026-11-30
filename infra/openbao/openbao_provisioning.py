"""Passwords team provisioning shared by local, hosted and self-hosted OpenBao.

The local entrypoint is `infra/local/openbao/bootstrap.py` (loopback HTTP only);
the hosted one is `provision.py` (one exact HTTPS origin); `provision_selfhost.py`
requires an explicit HTTPS origin and installation CA.
Each entrypoint owns its origin guard; this module never chooses an address.
"""

import argparse
import http.client
import ipaddress
import json
import socket
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request


class OpenBaoRequestError(RuntimeError):
    """Sanitized provider failure, with status available for readiness checks."""
    def __init__(self, method, path, status):
        self.status = status
        super().__init__(f"OpenBao {method} {path}: HTTP {status}")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        raise ValueError("OpenBao redirects are forbidden")


def parse_connect(value):
    """A loopback `host:port` for the operator tunnel; anything else is refused."""
    message = "--connect must be a loopback host:port"
    host, separator, port = value.rpartition(":")
    host = host.strip("[]")
    if not separator or not 1 <= len(port) <= 5 or not port.isascii() or not port.isdecimal():
        raise argparse.ArgumentTypeError(message)
    port = int(port)
    if not 0 < port < 65536:
        raise argparse.ArgumentTypeError(message)
    try:
        loopback = host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = False
    if not loopback:
        raise argparse.ArgumentTypeError(message)
    return host, port


class OriginHTTPSHandler(HTTPSHandler):
    """Keep TLS identity and Host fixed to the caller's origin, even over a tunnel."""

    def __init__(self, context, address, connect=None):
        super().__init__(context=context)
        origin = urlsplit(address)
        self.authority = origin.netloc
        self.server_name = origin.hostname
        self.connect = connect

    def https_open(self, request):
        if request.host != self.authority:
            raise ValueError("OpenBao request does not match the configured HTTPS origin")
        if self.connect is None:
            return super().https_open(request)
        tls, endpoint, server_name = self._context, self.connect, self.server_name

        class Connection(http.client.HTTPSConnection):
            def connect(self):
                sock = socket.create_connection(endpoint, self.timeout)
                self.sock = tls.wrap_socket(sock, server_hostname=server_name)

        return self.do_open(Connection, request, context=tls)


class OpenBaoClient:
    """Minimal OpenBao HTTP client; callers choose and validate the origin."""
    def __init__(self, address, token, opener, audit_id=None):
        self.address = address.rstrip("/")
        self.token = token
        self.audit_id = audit_id
        self.opener = opener

    def request(self, method, path, data=None, namespace=None, missing=False):
        headers = {"X-Vault-Token": self.token, "Content-Type": "application/json"}
        if self.audit_id:
            headers["x-macro-audit-id"] = self.audit_id
        if namespace:
            headers["X-Vault-Namespace"] = namespace
        body = None if data is None else json.dumps(data).encode()
        request = Request(f"{self.address}/v1/{path}", body, headers, method=method)
        try:
            with self.opener.open(request, timeout=10) as response:
                content = response.read(1024 * 1024)
                return json.loads(content) if content else {}
        except HTTPError as error:
            error.close()
            if missing and error.code == 404:
                return None
            # Never print request/response bodies, tokens, JWTs, or secret values.
            raise OpenBaoRequestError(method, path, error.code) from None


def configure_kv(client, namespace, newly_mounted, mount="passwords"):
    # The KV v2 plugin may still be initializing after sys/mounts acknowledges it.
    # Retry only a newly mounted backend's temporary 400, never an existing config.
    for attempt in range(8):
        try:
            client.request("POST", f"{mount}/config", {"max_versions": 100, "cas_required": True}, namespace)
            return
        except OpenBaoRequestError as error:
            if not newly_mounted or error.status != 400 or attempt == 7:
                raise
            time.sleep(min(0.05 * 2 ** attempt, 0.5))


def provision_team(client, team_id, public_key, issuer):
    """Idempotently provision one team namespace; never deletes or replaces values."""
    namespace = f"team-{team_id}"
    audits = client.request("GET", "sys/audit")["data"]
    if "passwords/" not in audits:
        raise ValueError("OpenBao must declare the passwords audit device in its server config")
    if audits["passwords/"]["options"].get("log_raw") != "false":
        raise ValueError("Password audit device must redact sensitive values")
    client.request("POST", "sys/config/auditing/request-headers/x-macro-audit-id", {"hmac": False})
    if client.request("GET", f"sys/namespaces/{namespace}", missing=True) is None:
        client.request("POST", f"sys/namespaces/{namespace}", {})

    mounts = client.request("GET", "sys/mounts", namespace=namespace)["data"]
    for path, kind, options in (
        ("passwords", "kv", {"version": "2"}),
        ("totp", "totp", {}),
    ):
        existing = mounts.get(path + "/")
        if existing:
            if existing["type"] != kind or (kind == "kv" and existing["options"].get("version") != "2"):
                raise ValueError(f"incompatible existing mount: {namespace}/{path}")
        else:
            client.request("POST", f"sys/mounts/{path}", {"type": kind, "options": options}, namespace)

    configure_kv(client, namespace, "passwords/" not in mounts)
    authentication = client.request("GET", "sys/auth", namespace=namespace)["data"]
    existing = authentication.get("macro/")
    if existing and existing["type"] != "jwt":
        raise ValueError(f"incompatible existing auth mount: {namespace}/macro")
    if not existing:
        client.request("POST", "sys/auth/macro", {"type": "jwt"}, namespace)
    client.request("POST", "auth/macro/config", {
        "jwt_validation_pubkeys": [public_key],
        "bound_issuer": issuer,
        "jwt_supported_algs": ["RS256"],
    }, namespace)
    policy = '\n'.join((
        'path "passwords/data/*" { capabilities = ["create", "read", "update"] }',
        'path "passwords/metadata/*" { capabilities = ["read"] }',
        'path "passwords/destroy/*" { capabilities = ["update"] }',
        'path "totp/keys/*" { capabilities = ["create", "update", "delete"] }',
        'path "totp/code/*" { capabilities = ["read"] }',
    ))
    client.request("PUT", "sys/policies/acl/passwords-service", {"policy": policy}, namespace)
    client.request("POST", "auth/macro/role/passwords-service", {
        "role_type": "jwt",
        "user_claim": "sub",
        "bound_subject": "macro-passwords-service",
        "bound_audiences": ["macro-passwords"],
        "bound_claims": {"team_id": str(team_id)},
        "claim_mappings": {"audit_id": "audit_id"},
        "clock_skew_leeway": -1,
        "expiration_leeway": -1,
        "not_before_leeway": -1,
        "token_policies": ["passwords-service"],
        "token_no_default_policy": True,
        "token_ttl": "60s",
        "token_max_ttl": "60s",
        "token_explicit_max_ttl": "60s",
    }, namespace)
    # Parent-scoped lifecycle JWTs may delete exactly one bound team namespace.
    root_auth = client.request("GET", "sys/auth")["data"]
    lifecycle_mount = root_auth.get("macro-lifecycle/")
    if lifecycle_mount and lifecycle_mount["type"] != "jwt":
        raise ValueError("incompatible lifecycle authentication mount")
    if not lifecycle_mount:
        client.request("POST", "sys/auth/macro-lifecycle", {"type": "jwt"})
    client.request("POST", "auth/macro-lifecycle/config", {
        "jwt_validation_pubkeys": [public_key],
        "bound_issuer": issuer,
        "jwt_supported_algs": ["RS256"],
    })
    lifecycle_policy = f"passwords-lifecycle-{team_id}"
    client.request("PUT", f"sys/policies/acl/{lifecycle_policy}", {
        "policy": f'path "sys/namespaces/{namespace}" {{ capabilities = ["read", "delete"] }}',
    })
    client.request("POST", f"auth/macro-lifecycle/role/{namespace}", {
        "role_type": "jwt",
        "user_claim": "sub",
        "bound_subject": "macro-passwords-lifecycle",
        "bound_audiences": ["macro-passwords-lifecycle"],
        "bound_claims": {"team_id": str(team_id)},
        "claim_mappings": {"audit_id": "audit_id"},
        "clock_skew_leeway": -1,
        "expiration_leeway": -1,
        "not_before_leeway": -1,
        "token_policies": [lifecycle_policy],
        "token_no_default_policy": True,
        "token_ttl": "60s", "token_max_ttl": "60s", "token_explicit_max_ttl": "60s",
    })
    return namespace
