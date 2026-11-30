"""Exercise channel Find through the real gateway and DSS on a disposable stack."""

import argparse
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlencode


CHANNEL = "30000000-0000-4000-8000-000000000001"
ROWS = "30000000-0000-4000-8000-000000000002"
BYTES = "30000000-0000-4000-8000-000000000003"
ROOT = "e0000000-0000-4000-8000-000000000001"
ORIGIN = "https://workspace.example.test"


def check(port, cookies, socket, pg_port, request_body):
    def find(user, status=200, channel=CHANNEL, query=None, cursor=None, **overrides):
        params = {"page_size": 2}
        if cursor is not None:
            params["cursor"] = cursor
        body = {**request_body, "channel_ids": [channel], **overrides}
        if query is not None:
            body["query"] = query
        headers = {"Origin": ORIGIN, "Content-Type": "application/json"}
        if user is not None:
            headers["Cookie"] = cookies[user]
        client = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            client.request("POST", "/dss/search/channel?" + urlencode(params),
                           json.dumps(body), headers)
            response = client.getresponse()
            raw = response.read()
            assert response.status == status, (
                f"{user} in {channel}: expected {status}, got {response.status}"
            )
            if "json" in response.headers.get("Content-Type", ""):
                return json.loads(raw)
        finally:
            client.close()

    def hits(page):
        assert len(page["results"]) == 1
        group = page["results"][0]
        assert group["channel_id"] == CHANNEL
        return group["channel_message_search_results"]

    find(None, 401)
    find("outsider", 403)
    first = find("member")
    assert first["total_count"] == 4
    page = hits(first)
    assert [(hit["message_id"], hit.get("thread_id")) for hit in page] == [
        ("e0000000-0000-4000-8000-000000000003", None),
        ("e0000000-0000-4000-8000-000000000006", ROOT),
    ]
    assert "<macro_em>roadmap</macro_em> in the late reply" in page[1]["highlight"]["content"][0]
    cursor = first["next_cursor"]
    assert cursor.startswith("pg-find-v1:")
    second = find("member", cursor=cursor)
    assert second["total_count"] == 4 and not second.get("next_cursor")
    assert [(hit["message_id"], hit.get("thread_id")) for hit in hits(second)] == [
        ("e0000000-0000-4000-8000-000000000005", ROOT),
        (ROOT, None),
    ]
    exact = find("member", query="Roadmap Plan", match_type="exact")
    assert exact["total_count"] == 1 and hits(exact)[0]["message_id"] == ROOT
    empty = find("member", query="no matching messages")
    assert empty["results"] == [] and empty["total_count"] == 0 and not empty.get("next_cursor")
    print("Find returned thread-ordered root and reply targets, exact counts on both pages, and a true zero.")

    find("owner", 400, channel=ROWS, cursor=cursor)
    for channel in (ROWS, BYTES):
        failure = find("owner", 503, channel=channel)
        assert failure is None or not ({"results", "total_count", "next_cursor"} & failure.keys())
    find("outsider", 403, channel=ROWS)
    print("Find refused both over-budget histories without a partial page and rejected a different channel's cursor.")

    # Replace the membership only for this request pair. The DB owner seeds
    # and revokes; the running services retain their own restricted logins.
    def set_left(value):
        subprocess.run(
            ["psql", "-X", "--no-password", "--quiet", "--host", str(socket),
             "--port", str(pg_port), "--dbname", "feature_macro", "-v", "ON_ERROR_STOP=1"],
            input=f"""
                UPDATE comms_channel_participants SET left_at = {value}
                WHERE channel_id = '{CHANNEL}' AND user_id = 'macro|table-member@example.test';
            """,
            text=True,
            check=True,
            timeout=10,
            env={**os.environ, "PGHOSTADDR": "", "PGCONNECT_TIMEOUT": "5"},
        )

    set_left("now()")
    try:
        find("member", 403)
        find("member", 403, cursor=cursor)
        assert find("owner")["total_count"] == 4
    finally:
        set_left("NULL")
    print("The same member session received 403 on a fresh request and cursor replay after revocation; the owner still had access.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gateway_port", type=int)
    parser.add_argument("pg_socket", type=Path)
    parser.add_argument("pg_port", type=int)
    parser.add_argument("request_fixture", type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error("run with Python assertions enabled")
    if not args.pg_socket.is_absolute() or not args.pg_socket.is_dir():
        parser.error("pass the disposable PostgreSQL cluster's absolute socket directory")
    check(args.gateway_port, json.load(sys.stdin), args.pg_socket, args.pg_port,
          json.loads(args.request_fixture.read_text()))


if __name__ == "__main__":
    main()
