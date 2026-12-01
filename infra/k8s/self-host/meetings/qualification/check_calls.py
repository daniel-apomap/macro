"""Check calls on a disposable stack with LiveKit RTC clients and fixture sessions.

Run inside the disposable network. Pipe the synthetic session cookies on stdin.
No microphone, camera, external provider, or production login is used.
"""

import argparse
import asyncio
from contextlib import AsyncExitStack
import http.client
import json
import sys
from urllib.parse import urlsplit
from uuid_utils import uuid7

from livekit import rtc
from websockets.asyncio.client import connect

MEMBER = "macro|table-member@example.test"
OUTSIDER = "macro|table-outsider@example.test"


class FixtureGateway:
    def __init__(self, base_url, origin, cookies):
        parsed = urlsplit(base_url)
        if parsed.scheme != "http" or parsed.hostname not in (
            "workspace-gateway", "localhost", "127.0.0.1",
        ) or parsed.username or parsed.path not in ("", "/"):
            raise ValueError("Use a disposable local gateway")
        self.host = parsed.hostname
        self.port = parsed.port or 80
        self.ws = f"ws://{parsed.netloc}"
        self.origin = origin
        self.cookies = cookies

    def request(self, method, path, statuses=(200,), *, actor=None, bearer=None, body=None, extra_headers=None):
        conn = http.client.HTTPConnection(self.host, self.port, timeout=30)
        headers = {"Origin": self.origin}
        if actor is not None:
            headers["Cookie"] = self.cookies[actor]
        if bearer is not None:
            headers["Authorization"] = f"Bearer {bearer}"
        if body is not None or method == "POST":
            headers["Content-Type"] = "application/json"
        headers.update(extra_headers or {})
        try:
            conn.request(method, f"/dss{path}", json.dumps(body) if body is not None else None, headers)
            response = conn.getresponse()
            payload = response.read()
        finally:
            conn.close()
        # Don't print invitation paths, response bodies, or credentials.
        if response.status not in statuses:
            raise AssertionError(f"{method} returned {response.status}, expected {statuses}")
        return json.loads(payload) if payload and response.status == 200 else None

    async def rtc_room(self, stack, admission):
        room = rtc.Room()
        stack.push_async_callback(room.disconnect)
        await room.connect(self.ws, admission["token"], rtc.RoomOptions(connect_timeout=15))
        assert room.local_participant.identity == admission["participantId"]
        return room


async def until_event(ws, kind, meeting_id):
    async with asyncio.timeout(12):
        async for message in ws:
            if message == "pong":
                continue
            frame = json.loads(message)
            if frame["type"] == kind and json.loads(frame["data"])["meeting_id"] == meeting_id:
                return
        raise AssertionError(f"WebSocket closed before {kind}")


async def check_capture(f, call_id, public, enabled):
    control = f"/call/record/{call_id}/capture"
    disclose = f"{public}/capture"
    known_idle = {"off", "unavailable"}
    status = f.request("GET", control, actor="owner")
    assert status["recording"] in known_idle and status["transcription"] in known_idle
    status = f.request("GET", disclose)
    assert not status["canStart"]
    assert status["recording"] in known_idle and status["transcription"] in known_idle
    selection = {"recording": enabled, "transcription": False}
    f.request("POST", control, (401,), body=selection)
    f.request("POST", control, (403,), actor="owner", body=selection, extra_headers={
        "X-Macro-Code-Execution": "1",
    })
    f.request("POST", control, (403,), actor="outsider", body=selection)
    if not enabled:
        return

    before = f.request("GET", control, actor="owner")
    assert before["recording"] == "off" and before["canStart"]
    first, duplicate = await asyncio.gather(*[
        asyncio.to_thread(f.request, "POST", control, actor="owner", body=selection)
        for _ in range(2)
    ])
    assert first["recording"] == duplicate["recording"] == "starting"
    assert not first["canStart"] and not duplicate["canStart"]
    disclosed = f.request("GET", disclose)
    assert disclosed["recording"] == "starting" and not disclosed["canStart"]
    f.request("POST", disclose, (405,), body=selection)
    print("Organizer-only start, concurrent replay and guest capture disclosure passed.")


async def check(f, check_ringing, capture):
    meeting = f.request("POST", "/call/meetings", actor="owner", body={"title": "Disposable call"})
    link = f"/call/join/{meeting['shareToken']}"
    f.request("GET", link)
    f.request("POST", link, (400,), body={"displayName": " "})
    member_join = f"/call/meetings/join/{meeting['shareToken']}"
    owner = f.request("POST", member_join, actor="owner")
    guest = f.request("POST", link, body={"displayName": "Guest fixture"})
    assert guest["callId"] == owner["callId"]
    call_id = owner["callId"]
    chat = f"/call/guest-chat/{call_id}"
    f.request("GET", chat, (403,))
    f.request("GET", chat, (403, 404), bearer=owner["token"])
    f.request("GET", f"/call/record/{call_id}", (401,))
    f.request("GET", f"/call/record/{call_id}", (401, 403, 404), actor="outsider")

    async with AsyncExitStack() as stack:
        await f.rtc_room(stack, owner)
        guest_room = await f.rtc_room(stack, guest)
        assert owner["participantId"] in guest_room.remote_participants
        member_chat = f"/messages/call/{call_id}"
        f.request("POST", f"{chat}/messages", bearer=guest["token"], body={
            "id": str(uuid7()), "content": "Synthetic guest chat",
        })
        assert "Synthetic guest chat" in json.dumps(f.request("GET", member_chat, actor="owner"))
        f.request("POST", member_chat, actor="owner", body={"content": "Synthetic member chat"})
        page = f.request("GET", chat, bearer=guest["token"])
        assert "Synthetic member chat" in json.dumps(page)
        assert "table-owner@example.test" not in json.dumps(page)
        print("Guest RTC and bidirectional shared chat passed; account identity stayed private.")

        invite = f"/call/meetings/invite/{meeting['shareToken']}/users"
        f.request("POST", invite, (403,), actor="owner", body={"userIds": [OUTSIDER]})
        f.request("POST", invite, (403,), actor="member", body={"userIds": [OUTSIDER]})
        await check_capture(f, call_id, link, capture)
        if check_ringing:
            ws = await stack.enter_async_context(connect(
                f.ws + "/connection-gateway",
                origin=f.origin,
                additional_headers={"Cookie": f.cookies["member"]},
                proxy=None,
                open_timeout=10,
            ))
            await ws.send("ping")
            async with asyncio.timeout(10):
                async for frame in ws:
                    if frame == "pong":
                        break
                else:
                    raise AssertionError("Member socket closed before ready")
            f.request("POST", invite, (204,), actor="owner", body={"userIds": [MEMBER]})
            await until_event(ws, "meeting_invited", meeting["id"])
            member = f.request("POST", member_join, actor="member")
            await f.rtc_room(stack, member)
            await until_event(ws, "meeting_answered", meeting["id"])
            assert f.request("POST", f"{link}/leave", bearer=member["token"]) == {"callEnded": False}
            print("Real member WebSocket received the invite and stopped ringing on answer.")
        else:
            print("Skipped member ring delivery; connection gateway not requested.")

        assert f.request("POST", f"{link}/leave", bearer=guest["token"]) == {"callEnded": False}
        f.request("GET", chat, (403, 404), bearer=guest["token"])
        assert f.request("POST", f"{link}/leave", bearer=owner["token"]) == {"callEnded": True}
        archived = f.request("GET", f"/call/record/{call_id}", actor="owner")
        assert archived["isActive"] is False
        assert any(person["displayName"] == "Guest fixture" for person in archived["guests"])
        print("Guest left without ending the call; the last member's exit archived the guest roster.")

    channel = f.request("POST", "/channels", actor="owner", body={
        "name": "Disposable call channel", "channel_type": "private", "participants": [MEMBER],
    })["id"]
    call = f"/call/{channel}"
    f.request("GET", call, (401,))
    f.request("GET", "/call/active", actor="outsider")
    f.request("GET", call, (401, 403, 404), actor="outsider")
    channel_call = f.request("GET", call, actor="owner")
    record = f"/call/record/{channel_call['callId']}"

    async with AsyncExitStack() as stack:
        await f.rtc_room(stack, channel_call)
        channel_link = f.request("POST", f"{record}/link", actor="owner")
        public = f"/call/join/{channel_link['shareToken']}"
        private = f"/call/meetings/join/{channel_link['shareToken']}"
        f.request("GET", f"{public}/participants", (403,))
        f.request("POST", public, (403,), body={"displayName": "Denied guest"})
        f.request("GET", f"{private}/participants", (403,), actor="outsider")
        f.request("POST", private, (403,), actor="outsider")
        f.request("GET", f"{public}/capture", (403,))
        f.request("GET", f"{private}/capture", (403,), actor="outsider")
        f.request("GET", record, (401, 403, 404), actor="outsider")

        assert f.request("GET", f"{private}/participants", actor="member")["participants"]
        member = f.request("POST", private, actor="member")
        assert member["callId"] == channel_call["callId"]
        await f.rtc_room(stack, member)
        f.request("POST", f"{record}/capture", (403,), actor="member", body={
            "recording": True, "transcription": False,
        })
        assert f.request("POST", f"{public}/leave", bearer=member["token"]) == {"callEnded": False}
        f.request("DELETE", f"/channels/{channel}/participants", actor="owner", body={
            "participants": [MEMBER],
        })
        f.request("GET", f"{private}/participants", (403,), actor="member")
        f.request("POST", private, (403,), actor="member")
        f.request("GET", f"{private}/capture", (403,), actor="member")
        f.request("DELETE", call, actor="owner")

    print("Channel link admitted a current member and denied guests, nonmembers and an ex-member.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gateway_url")
    parser.add_argument("origin")
    parser.add_argument("--ringing", action="store_true")
    parser.add_argument("--capture", action="store_true",
                        help="Exercise explicit recording in a disposable call; never sends to Mistral.")
    args = parser.parse_args()
    gateway = FixtureGateway(args.gateway_url, args.origin, json.load(sys.stdin))
    asyncio.run(check(gateway, args.ringing, args.capture))
