"""Qualify private channels through a disposable gateway, DSS, and MacroDB.

Use the three enrolled synthetic accounts from the data-workflows fixture.
Read their fresh access cookies as JSON on stdin; never use employee cookies.
"""

import argparse
from http.client import HTTPConnection
import json
from pathlib import Path
import subprocess
import sys
from time import monotonic, sleep
from uuid import UUID, uuid4


ORIGIN = "https://workspace.example.test"
MEMBER = "macro|table-member@example.test"
OUTSIDER = "macro|table-outsider@example.test"
NOTIFICATIONS = "/notification/user_notifications"
MARK_DONE = """
mutation MarkWorkFeedItemsDone($input: MarkWorkFeedItemsDoneInput!) {
  markWorkFeedItemsDone(input: $input) { itemIds undoToken }
}
"""
UNDO = """
mutation UndoWorkFeedItemsDone($input: UndoWorkFeedItemsDoneInput!) {
  undoWorkFeedItemsDone(input: $input) { patches { __typename } }
}
"""
FEED = """
query WorkFeed {
  user {
    workFeed { entries { revision item { id stacks { notifications(limit: 10) { id } } } } }
  }
}
"""
UPDATE_NOTIFICATIONS = """
mutation UpdateNotifications($input: UpdateNotificationsInput!) {
  updateNotifications(input: $input) { id }
}
"""


class Gateway:
    def __init__(self, port, cookies):
        self.port = port
        self.cookies = cookies

    def request(self, person, method, path, expected, data=None):
        headers = {"Cookie": self.cookies[person]}
        if method == "GET":
            headers.update({
                "Sec-Fetch-Site": "same-origin",
                "Sec-Fetch-Mode": "cors",
                "Sec-Fetch-Dest": "empty",
            })
        else:
            headers["Origin"] = ORIGIN
        if data is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(data)
        connection = HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            connection.request(method, path, data, headers)
            response = connection.getresponse()
            body = response.read()
            assert response.status in expected, (
                f"{person} {method} {path}: expected {expected}, got {response.status}"
            )
            if body and "json" in response.headers.get("Content-Type", ""):
                return json.loads(body)
            return None
        finally:
            connection.close()


class Fixture(Gateway):
    def __init__(self, args, cookies):
        super().__init__(args.gateway_port, cookies)
        self.check_rest = args.with_notification_rest
        self.psql = [
            "psql", "-XqAt", "--no-password", "--set", "ON_ERROR_STOP=1",
            "--host", str(args.pg_socket), "--port", str(args.pg_port),
            "--dbname", args.database,
        ]

    def notification(self, message_id, expected):
        # Measure the committed row, not just HTTP success or an optimistic
        # toast. IDs are validated and passed as psql parameters.
        return subprocess.run(
            [*self.psql, "-v", f"message={UUID(message_id)}", "-v", f"viewer={MEMBER}",
             "-v", f"state={expected}"],
            input="""
                SELECT n.id FROM notification n
                JOIN user_notification un ON un.notification_id = n.id
                WHERE un.user_id = :'viewer' AND un.state::text = :'state'
                  AND un.deleted_at IS NULL
                  AND n.notification_event_type = 'channel_mention'
                  AND n.metadata->>'messageId' = :'message';
            """,
            text=True, capture_output=True, check=True,
        ).stdout.strip()

    def graph(self, person, query, variables=None):
        result = self.request(person, "POST", "/dss/items/soup/graphql", (200,), {
            "query": query,
            "variables": variables or {},
        })
        assert not result.get("errors"), f"GraphQL failed: {result.get('errors')}"
        return result["data"]

    def entry_for(self, notification_id):
        entries = self.graph("member", FEED)["user"]["workFeed"]["entries"]
        return next((entry for entry in entries if any(
            notice["id"] == notification_id
            for stack in entry["item"]["stacks"] for notice in stack["notifications"]
        )), None)

    def run(self):
        channel = self.request("owner", "POST", "/dss/channels", (200,), {
            "name": f"Private channel fixture {uuid4().hex[:8]}",
            "channel_type": "private",
            "participants": [MEMBER],
        })["id"]
        channel_path = f"/dss/channels/{channel}"
        messages = f"/dss/messages/channel/{channel}"
        self.request("member", "GET", channel_path, (200,))
        for person, is_member in (("member", True), ("outsider", False)):
            channel_list = self.request(person, "GET", "/dss/comms/channels", (200,))
            assert (channel in json.dumps(channel_list)) == is_member
        self.request("outsider", "GET", messages, (403, 404))
        print("DSS created a private channel and denied an unrelated account.", flush=True)

        content = f"Private mention fixture {uuid4().hex[:8]}"
        message_id = self.request("owner", "POST", messages, (200,), {
            "content": content,
            "mentions": [{"entity_type": "user", "entity_id": MEMBER}],
        })["id"]
        message_path = f"{messages}/items/{message_id}"
        assert self.request("member", "GET", message_path, (200,))["content"] == content

        # The message write commits first; DSS then schedules the notification
        # effect. Wait on its stored result with a bounded deadline.
        deadline = monotonic() + 15
        while not (notification_id := self.notification(message_id, "unseen")):
            assert monotonic() < deadline, "DSS never persisted the viewer's mention"
            sleep(0.1)
        detail_path = f"{NOTIFICATIONS}/{notification_id}"
        item_path = f"{NOTIFICATIONS}/item/{channel}"
        if self.check_rest:
            detail = self.request("member", "GET", detail_path, (200,))
            assert detail["state"] == "unseen" and content in json.dumps(detail)
            assert notification_id in json.dumps(self.request("member", "GET", item_path, (200,)))
            self.request("outsider", "GET", detail_path, (404,))
        print("DSS committed the message and an unseen notification for the joined member.", flush=True)

        item = self.entry_for(notification_id)
        assert item and item["revision"], "the observed feed entry has no notification or revision"
        done = self.graph("member", MARK_DONE, {"input": {"items": [{
            "id": item["item"]["id"], "revision": item["revision"],
        }]}})["markWorkFeedItemsDone"]
        assert done["itemIds"] == [item["item"]["id"]]
        assert self.notification(message_id, "done") == notification_id
        self.graph("member", UNDO, {"input": {"undoToken": done["undoToken"]}})
        assert self.notification(message_id, "unseen") == notification_id
        print("The notification-caused Home entry was marked done and reopened.", flush=True)

        self.request("owner", "DELETE", f"{channel_path}/participants", (200,), {
            "participants": [MEMBER],
        })
        self.request("member", "GET", message_path, (403, 404))
        self.request("member", "POST", messages, (403, 404), {"content": "refused"})
        assert self.notification(message_id, "unseen") == notification_id
        if self.check_rest:
            detail = self.request("member", "GET", detail_path, (200,))
            assert content in json.dumps(detail)
            self.request("outsider", "GET", detail_path, (404,))
        updates = self.graph("member", UPDATE_NOTIFICATIONS, {
            "input": {"notificationIds": [notification_id], "operation": "MARK_SEEN"},
        })
        assert updates["updateNotifications"] == [{"id": notification_id}]
        assert self.notification(message_id, "seen") == notification_id
        print("Former member lost channel access and could still mark their own notification seen.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gateway_port", type=int)
    parser.add_argument("pg_socket", type=Path)
    parser.add_argument("pg_port", type=int)
    parser.add_argument("--database", choices=("feature_macro", "collaboration_test"),
                        default="collaboration_test")
    parser.add_argument("--with-notification-rest", action="store_true")
    args = parser.parse_args()
    if not args.pg_socket.is_dir():
        parser.error("Use the Unix socket directory of a disposable PostgreSQL fixture")
    Fixture(args, json.load(sys.stdin)).run()
