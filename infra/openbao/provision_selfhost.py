#!/usr/bin/env python3
"""Provision a team in an existing, installation-owned OpenBao over verified TLS."""

import argparse
import http.client
import os
from pathlib import Path
import re
import ssl
import sys
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener
from uuid import UUID

from openbao_provisioning import (
    NoRedirect, OpenBaoClient, OpenBaoRequestError, OriginHTTPSHandler, parse_connect, provision_team,
)


def https_origin(value):
    message = "--address must be a bare HTTPS origin, without credentials"
    try:
        origin = urlsplit(value)
        if (
            not value.startswith("https://")
            or any(char.isspace() or ord(char) < 32 for char in value)
            or any(char in value for char in "\\?#")
            or not origin.hostname
            or origin.username is not None
            or origin.port == 0
            or origin.path not in ("", "/")
        ):
            raise ValueError
    except ValueError:
        raise ValueError(message) from None
    return value.rstrip("/")


class SelfHostedOpenBao(OpenBaoClient):
    def __init__(self, address, token, ca_file, connect=None):
        address = https_origin(address)
        tls = ssl.create_default_context(cafile=str(ca_file))
        opener = build_opener(ProxyHandler({}), NoRedirect(), OriginHTTPSHandler(tls, address, connect))
        super().__init__(address, token, opener)


def read_public_key(path):
    key = path.read_text().strip()
    if not re.fullmatch(r"-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----", key):
        raise ValueError("Expected the public PEM from openssl pkey -pubout")
    return key


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--address", required=True, help="the same HTTPS origin DSS uses")
    parser.add_argument("--ca-file", required=True, type=Path)
    parser.add_argument("--team-id", required=True, type=UUID)
    parser.add_argument("--jwt-public-key", required=True, type=Path)
    parser.add_argument("--jwt-issuer", required=True)
    parser.add_argument("--connect", type=parse_connect, help="optional loopback port-forward host:port")
    arguments = parser.parse_args()

    token = os.environ.get("BAO_TOKEN")
    if not token or not token.strip():
        parser.error("BAO_TOKEN is required in the operator environment")
    if not arguments.jwt_issuer.strip():
        parser.error("--jwt-issuer must match the nonempty issuer in DSS")

    namespace = provision_team(
        SelfHostedOpenBao(arguments.address, token, arguments.ca_file, arguments.connect),
        arguments.team_id,
        read_public_key(arguments.jwt_public_key),
        arguments.jwt_issuer,
    )
    print(f"Provisioned self-hosted Passwords namespace {namespace}")


if __name__ == "__main__":
    try:
        main()
    except OpenBaoRequestError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        # Some TLS, file and JSON exceptions can quote data. Do not print them.
        print("Password provisioning failed. Check the HTTPS origin, CA, public key and vault setup.",
              file=sys.stderr)
        sys.exit(1)
