"""Post through the disposable gateway and observe two real WebSocket replicas.

Point DSS at the first connection gateway. The two socket ports must route to
different replicas using the same Dragonfly. Pipe fixture cookies on stdin as
for check_channels.py. Never use an employee login or a production database.
"""

import argparse
import asyncio
from contextlib import AsyncExitStack
import json
import sys
from uuid import uuid4

from websockets.asyncio.client import connect

from check_channels import Gateway, MEMBER, ORIGIN

OWNER = "macro|table-owner@example.test"


def socket(port, cookie):
    return connect(
        f"ws://127.0.0.1:{port}/connection-gateway",
        origin=ORIGIN,
        additional_headers={"Cookie": cookie},
        proxy=None,
        open_timeout=8,
    )


async def until_frame(ws, matches, forbidden_id=None):
    async with asyncio.timeout(12):
        async for raw in ws:
            if raw == "pong":
                continue
            frame = json.loads(raw)
            payload = json.loads(frame["data"])
            if forbidden_id is not None:
                assert forbidden_id not in raw, "Revoked message reached an old socket"
            if matches(frame["type"], payload):
                return
        raise AssertionError("Socket closed before the expected update")


async def check(args, cookies):
    f = Gateway(args.gateway_port, cookies)

    def create():
        return f.request("owner", "POST", "/dss/channels", (200,), {
            "name": f"Relay fixture {uuid4().hex[:8]}",
            "channel_type": "private",
            "participants": [MEMBER],
        })["id"]

    def post(channel):
        text = f"Live message {uuid4().hex[:8]}"
        mid = f.request("owner", "POST", f"/dss/messages/channel/{channel}", (200,), {
            "content": text,
        })["id"]
        return mid, text

    def message(sent):
        mid, text = sent
        return lambda kind, data: (
            kind == "message_update"
            and data["change"]["type"] == "posted"
            and data["change"]["message"]["id"] == mid
            and data["change"]["message"]["content"] == text
        )

    private, control = create(), create()
    async with AsyncExitStack() as stack:
        owner = await stack.enter_async_context(socket(args.first_socket_port, cookies["owner"]))
        member = await stack.enter_async_context(socket(args.second_socket_port, cookies["member"]))
        for channel in (private, control):
            frame = json.dumps({"type": "track_entity", "action": "open",
                                "entity_type": "channel", "entity_id": channel})
            await owner.send(frame)
            await member.send(frame)

            def both_present(kind, data):
                return (kind == "user_tracking_change" and data["entity_id"] == channel
                        and {OWNER, MEMBER} <= set(data["user_ids"]))

            await asyncio.gather(until_frame(owner, both_present), until_frame(member, both_present))

        sent = post(private)
        await asyncio.gather(until_frame(owner, message(sent)), until_frame(member, message(sent)))
        item = f"/dss/messages/channel/{private}/items/{sent[0]}"
        assert f.request("member", "GET", item, (200,))["content"] == sent[1]
        f.request("outsider", "GET", item, (403, 404))
        print("Both replicas delivered the posted message; a fresh read returned the stored body.")

        f.request("owner", "DELETE", f"/dss/channels/{private}/participants", (200,), {
            "participants": [MEMBER],
        })
        blocked = post(private)
        await until_frame(owner, message(blocked))
        f.request("member", "GET", f"/dss/messages/channel/{private}/items/{blocked[0]}", (403, 404))
        f.request("member", "POST", f"/dss/messages/channel/{private}", (403, 404), {"content": "denied"})
        allowed = post(control)
        await until_frame(member, message(allowed), forbidden_id=blocked[0])
        print("The original member socket received the control, not the revoked channel message.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gateway_port", type=int)
    parser.add_argument("first_socket_port", type=int)
    parser.add_argument("second_socket_port", type=int)
    args = parser.parse_args()
    if args.first_socket_port == args.second_socket_port:
        parser.error("Route the two ports to different replicas")
    asyncio.run(check(args, json.load(sys.stdin)))
