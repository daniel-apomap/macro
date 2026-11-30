"""Check the private DSS reader with a real workspace login and two test folders."""

import argparse
from getpass import getpass
from http.client import HTTPConnection
from http.cookiejar import CookieJar
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit
from urllib.request import (
    HTTPCookieProcessor,
    HTTPRedirectHandler,
    ProxyHandler,
    Request,
    build_opener,
)
from uuid import UUID


QUERY = (
    Path(__file__).resolve().parents[4] / "apps/web/src/lib/service-clients/"
    "service-storage/graphql/folders.graphql"
).read_text()
GRAPH = "/dss/items/soup/graphql"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def folders(port, token, viewer):
    # Only the short-lived access cookie goes through the operator's loopback
    # port-forward. The Better Auth cookies stay scoped to the HTTPS origin.
    conn = HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        conn.request(
            "POST",
            GRAPH,
            json.dumps({"operationName": "DriveFolders", "query": QUERY}),
            {"Content-Type": "application/json", "Cookie": f"macro-access-token={token}"},
        )
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"DriveFolders returned HTTP {response.status}")
        result = json.load(response)
    finally:
        conn.close()
    user = (result.get("data") or {}).get("user")
    if result.get("errors") or not user or user.get("id") != viewer:
        raise ValueError("DriveFolders did not return an error-free result for the signed-in account")
    return {folder["id"] for folder in user["folders"]}


def qualify(origin, port):
    jar = CookieJar()
    auth = build_opener(ProxyHandler({}), NoRedirect(), HTTPCookieProcessor(jar))

    def call(path, body=None):
        request = Request(
            origin + path,
            headers={"Origin": origin, "Content-Type": "application/json"},
            data=json.dumps(body).encode() if body is not None else None,
        )
        with auth.open(request, timeout=15) as response:
            return json.load(response)

    shared = str(UUID(input("ID of the test folder shared with the reader: ").strip()))
    hidden = str(UUID(input("ID of a different, existing unshared test folder: ").strip()))
    if shared == hidden:
        raise ValueError("Use two different test folders")
    email = input("Enrolled test reader's email: ").strip().lower()
    call("/auth/login/passwordless", {"email": email})
    try:
        verified = call("/auth/login/verify-code", {"email": email, "code": getpass("Email code: ")})
        if verified.get("authenticated") is not True:
            raise ValueError("Test login was not verified")
        viewer = call("/auth/user/me")["user_id"]
        tokens = [c.value for c in jar if c.name == "macro-access-token" and c.secure]
        if len(tokens) != 1 or viewer != "macro|" + email:
            raise ValueError("Missing access cookie or unexpected test identity")

        ids = folders(port, tokens[0], viewer)
        if shared not in ids or hidden in ids:
            raise ValueError("Shared and unshared folder check failed")
        print("Shared folder present; unshared folder absent.")
        input("Revoke the reader's grant as the folder owner, then press Enter: ")
        if {shared, hidden} & folders(port, tokens[0], viewer):
            raise ValueError("The reader can still see a folder it must not see")
        print("The same signed-in reader no longer sees the revoked folder.")
    finally:
        if any(c.name != "macro-access-token" for c in jar):
            if call("/auth/logout", {}).get("signedOut") is not True:
                raise ValueError("Test session logout was not confirmed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="Workspace HTTPS origin for the test account's normal login")
    parser.add_argument("port", type=int, help="Local port forwarded to workspace-storage:8080")
    args = parser.parse_args()
    url = urlsplit(args.origin)
    if (
        url.scheme != "https" or not url.hostname or url.username is not None
        or url.path not in ("", "/") or url.query or url.fragment
        or not 0 < args.port < 65536
    ):
        parser.error("Expected an HTTPS origin and a local port number")
    if not sys.stdin.isatty():
        parser.error("Run on the operator's own interactive terminal; do not pipe credentials")
    qualify(args.origin.rstrip("/"), args.port)


if __name__ == "__main__":
    main()
