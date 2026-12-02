"""Run filtered Home search and both live feeds against a disposable gateway."""

import argparse
import asyncio
from contextlib import AsyncExitStack, closing
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlencode
from uuid import uuid4

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus


ORIGIN = "https://workspace.example.test"
MEMBER = "macro|table-member@example.test"
TEAM = "20000000-0000-4000-8000-000000000001"
CHANNEL = "30000000-0000-4000-8000-000000000001"
WS_PATH = "/dss/items/soup/graphql/ws"
GRAPHQL = "/dss/items/soup/graphql"
DRIVE = """query DriveFolders {
  user { id folders { __typename id name ownerId parentId createdAt updatedAt viewedAt deletedAt } }
}"""
HOME = """query WorkFeed {
  user { workFeed(input: {scope: {mode: WORK, types: [PROJECT]}}) {
    entries { item { id entity { id ... on GraphqlSoupProject { name } } } }
  } }
}"""
RENAME = """mutation RenameFolders($inputs: [RenameEntityInput!]!) {
  renameEntities(inputs: $inputs) { results { __typename ... on GraphqlMutationError { errorCode } } }
}"""
SUBSCRIPTIONS = {
    "drive": """subscription SoupUpdates {
      soupUpdates { __typename
        ... on SoupUpdated { item { id ... on GraphqlSoupProject { name } } }
        ... on GraphqlCacheDeletion { entityId }
      }
    }""",
    "home": """subscription WorkFeedUpdates {
      workFeedUpdates(scope: {mode: WORK, types: [PROJECT]}) { __typename
        ... on WorkFeedEntryUpserted { entry { item { entity { id ... on GraphqlSoupProject { name } } } } }
        ... on WorkFeedEntryRemoved { itemId }
        ... on WorkFeedInvalidated { refresh }
      }
    }""",
}


class Fixture:
    def __init__(self, args, cookies):
        self.port = args.gateway_port
        self.cookies = cookies
        self.request_body = json.loads(args.home_request.read_text())
        self.request_body["query"] = f"fixture{uuid4().hex[:12]}"
        self.command = [
            "psql", "-Xq", "--no-password", "-v", "ON_ERROR_STOP=1",
            "-h", str(args.pg_socket.resolve()), "-p", str(args.pg_port),
        ]

    def psql(self, database, sql, **params):
        command = [*self.command, "-d", database]
        for key, value in params.items():
            command.extend(["-v", f"{key}={value}"])
        return subprocess.check_output(
            [*command, "-At"], input=sql, text=True, timeout=10,
            env={**os.environ, "PGHOSTADDR": "", "PGCONNECT_TIMEOUT": "5"},
        ).strip()

    def seed(self, sql, **params):
        self.psql("feature_macro", sql, **params)

    def request(self, who, method, route, body=None):
        headers = {
            "Origin": ORIGIN, "Content-Type": "application/json",
        }
        if who is not None:
            headers["Cookie"] = self.cookies[who]
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=8)) as conn:
            conn.request(method, route, json.dumps(body) if body is not None else None, headers)
            res = conn.getresponse()
            return res.status, res.read()

    def post(self, who, route, body):
        status, response = self.request(who, "POST", route, body)
        assert status == 200, f"{who} {route.split('?')[0]} returned {status}"
        return json.loads(response)

    def gql(self, who, query, variables=None):
        response = self.post(who, GRAPHQL, {"query": query, "variables": variables or {}})
        assert not response.get("errors"), f"{who}: GraphQL returned errors"
        return response["data"]

    def folders(self, who):
        return {row["id"]: row["name"] for row in self.gql(who, DRIVE)["user"]["folders"]}

    def home(self, who):
        entries = self.gql(who, HOME)["user"]["workFeed"]["entries"]
        return {entry["item"]["entity"]["id"] for entry in entries}

    def access_status(self, id_):
        headers = {
            "Cookie": self.cookies["member"], "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty",
        }
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=8)) as conn:
            conn.request("GET", f"/dss/projects/{id_}/access_level", headers=headers)
            response = conn.getresponse()
            response.read()
            return response.status

    def create(self, label):
        name = self.request_body["query"] + " " + label
        result = self.post("owner", "/dss/projects", {"name": name})["data"]
        assert result["name"] == name
        return result["id"], name

    def rename(self, update):
        id_, name = update
        inputs = [{"entity": {"type": "PROJECT", "id": id_}, "displayName": name}]
        results = self.gql("owner", RENAME, {"inputs": inputs})["renameEntities"]["results"]
        assert results == [{"__typename": "GraphqlMutationSuccess"}], "Folder rename failed"

    def sharing(self, id_, grant_type, source):
        self.seed(
            """
            BEGIN;
            UPDATE "SharePermission" SET "linkShare" = NULL, "linkShareAccessLevel" = NULL
            FROM "ProjectPermission" AS p WHERE p."projectId" = :'id'
                AND p."sharePermissionId" = "SharePermission".id;
            INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
            VALUES (:'id', 'project', :'source', :'grant_type', 'view');
            COMMIT;
            """,
            id=id_, source=source, grant_type=grant_type,
        )

    def notify(self, id_, state, viewer=MEMBER):
        self.seed(
            """
            WITH event AS (
                INSERT INTO notification (id, event_item_type, event_item_id,
                                          notification_event_type, service_sender, sender_id, metadata)
                SELECT :'notification', 'project', id, 'entity_access_granted',
                       'fixture', "userId", jsonb_build_object(
                           'requestId', :'notification', 'revision', 1,
                           'entityName', name, 'accessLevel', 'view')
                FROM "Project" WHERE id = :'id'
                RETURNING id, event_item_id, notification_event_type
            )
            INSERT INTO user_notification (user_id, notification_id, event_item_type, event_item_id,
                                           notification_event_type, state)
            SELECT :'viewer', id, 'project', event_item_id, notification_event_type, :'state'
            FROM event;
            """,
            id=id_, notification=str(uuid4()), viewer=viewer, state=state,
        )

    def search(self, who, cursor=None, *, state=None, limit=100):
        body = json.loads(json.dumps(self.request_body))
        body["filters"]["channel_thread_filters"]["participant_ids"] = [f"macro|table-{who}@example.test"]
        if state is not None:
            body["filters"]["project_filters"]["notification_filters"]["states"] = [state]
        params = {"page_size": limit}
        if cursor is not None:
            params["cursor"] = cursor
        page = self.post(who, "/dss/search?" + urlencode(params), body)
        return {r["id"] for r in page["results"] if r["type"] == "project"}, page["next_cursor"]

    def continue_search(self, cursor):
        ids = set()
        for _ in range(10):
            if cursor is None:
                return ids
            page, cursor = self.search("member", cursor, limit=1)
            assert ids.isdisjoint(page), "Search cursor repeated a hit"
            ids.update(page)
        raise AssertionError("Search cursor did not finish in the fixture's page budget")

    def socket(self, who):
        return connect(
            f"ws://127.0.0.1:{self.port}{WS_PATH}", subprotocols=["graphql-transport-ws"],
            origin=ORIGIN, additional_headers={"Cookie": self.cookies[who]}, proxy=None,
            open_timeout=5, close_timeout=1,
        )


async def send(socket, kind, **fields):
    await socket.send(json.dumps({"type": kind, **fields}))


async def start(stack, fixture, who):
    socket = await stack.enter_async_context(fixture.socket(who))
    await send(socket, "connection_init")
    assert json.loads(await asyncio.wait_for(socket.recv(), 5))["type"] == "connection_ack"
    for id_, query in SUBSCRIPTIONS.items():
        await send(socket, "subscribe", id=id_, payload={"query": query})
    await send(socket, "ping")
    assert json.loads(await asyncio.wait_for(socket.recv(), 5))["type"] == "pong"
    return socket


async def await_changes(socket, target, *, forbidden=(), feeds=("home", "drive"), quiet=0):
    """Require a positive update and watch for any prohibited update."""
    pending = set(feeds)
    deadline = asyncio.get_running_loop().time() + (10 if pending else quiet)
    while True:
        remaining = deadline - asyncio.get_running_loop().time()
        try:
            frame = json.loads(await asyncio.wait_for(socket.recv(), max(0, remaining)))
        except TimeoutError:
            if pending:
                raise AssertionError(f"Missing target update on {sorted(pending)}") from None
            return
        assert frame.get("type") == "next", f"Unexpected GraphQL message: {frame.get('type')}"
        payload = frame["payload"]
        assert not payload.get("errors"), f"GraphQL subscription {frame['id']} returned errors"
        waiting_for_target = bool(pending)
        for patches in payload["data"].values():
            for patch in patches:
                if patch["__typename"] == "WorkFeedInvalidated":
                    raise AssertionError("Work feed invalidated instead of recomputing")
                item = patch.get("item") or patch.get("entry", {}).get("item", {}).get("entity")
                if item is None:
                    continue
                assert item["id"] not in forbidden, f"Inaccessible folder delivered on {frame['id']}"
                if (item["id"], item.get("name")) == target and frame["id"] in pending:
                    pending.remove(frame["id"])
        if waiting_for_target and not pending:
            if not quiet:
                return
            deadline = asyncio.get_running_loop().time() + quiet


async def check(fixture, revoke_session):
    async with AsyncExitStack() as stack:
        owner = await start(stack, fixture, "owner")
        member = await start(stack, fixture, "member")
        owned = fixture.create("owner-create")
        await await_changes(owner, owned)
        changed = (owned[0], owned[1] + " renamed")
        fixture.rename(changed)
        await await_changes(owner, changed)
        assert fixture.folders("owner")[owned[0]] == changed[1] and owned[0] in fixture.home("owner")
        print("Fresh folder create and rename reached owner on both live feeds", flush=True)

        shares = {}
        for label, grant_type, source in (
            ("direct", "user", MEMBER), ("channel", "channel", CHANNEL),
            ("team", "team", TEAM), ("control", "user", MEMBER),
            ("unshared", "user", "macro|table-outsider@example.test"),
        ):
            id_, name = fixture.create(label)
            await await_changes(owner, (id_, name))
            fixture.sharing(id_, grant_type, source)
            fixture.notify(id_, "seen" if label == "team" else "unseen")
            shares[label] = id_, name

        shared_ids = {shares[k][0] for k in ("direct", "channel", "team", "control")}
        hidden = shares["unshared"][0]
        fixture.notify(hidden, "unseen", "macro|table-outsider@example.test")
        assert shared_ids <= fixture.folders("member").keys() and hidden not in fixture.folders("member")
        assert shared_ids <= fixture.home("member") and hidden not in fixture.home("member")
        assert fixture.search("member")[0] == shared_ids
        assert fixture.search("member", state="seen")[0] == {shares["team"][0]}
        assert fixture.search("outsider")[0] == {hidden}
        first, cursor = fixture.search("member", limit=1)
        assert len(first) == 1 and cursor and cursor.startswith("pg-search-v2:")
        assert fixture.continue_search(cursor) == shared_ids - first
        print("Exact Home Signal filters, hidden-folder denial and continuation worked", flush=True)

        # The owner-only create event filled this binary's ten-second
        # recipient cache. Drain the member socket across one cache window
        # before testing the newly seeded shares, and warm it again below
        # immediately before removing access.
        await await_changes(member, None, forbidden=(hidden,), feeds=(), quiet=11)
        for label in ("direct", "channel", "team"):
            id_, name = shares[label]
            update = id_, name + " shared"
            fixture.rename(update)
            await await_changes(member, update, forbidden=(hidden,))
        print("Direct, channel and team access each delivered a committed update on both member feeds", flush=True)

        channel_was_active = fixture.psql(
            "feature_macro",
            "SELECT left_at IS NULL FROM comms_channel_participants WHERE channel_id = :'channel' AND user_id = :'viewer';",
            channel=CHANNEL, viewer=MEMBER,
        ) == "t"
        assert channel_was_active, "Fixture member must start in the fixture channel"
        labels = ("direct", "channel", "team")
        assert {fixture.access_status(shares[label][0]) for label in labels} == {200}
        failures = []
        try:
            fixture.seed(
                """
                BEGIN;
                DELETE FROM entity_access WHERE entity_id = :'direct' AND entity_type = 'project'
                    AND source_type = 'user' AND source_id = :'viewer';
                UPDATE comms_channel_participants SET left_at = now()
                    WHERE channel_id = :'channel' AND user_id = :'viewer';
                DELETE FROM team_user WHERE team_id = :'team' AND user_id = :'viewer';
                COMMIT;
                """,
                direct=shares["direct"][0], viewer=MEMBER, channel=CHANNEL, team=TEAM,
            )
            revoked = {shares[k][0] for k in labels}
            all_forbidden = revoked | {hidden}
            assert fixture.search("member")[0] == {shares["control"][0]}
            assert not (fixture.continue_search(cursor) & all_forbidden)
            if fixture.folders("member").keys() & all_forbidden:
                failures.append("DriveFolders returned a revoked folder")
            if fixture.home("member") & all_forbidden:
                failures.append("WorkFeed returned a revoked folder")
            statuses = {label: fixture.access_status(shares[label][0]) for label in labels}
            unexpected = {label: code for label, code in statuses.items() if code not in (401, 403)}
            if unexpected:
                failures.append(f"Immediate access-level reads after revocation: {unexpected}")

            # Wait for the owner to receive each edit through the broker. The
            # member's positive control comes after those processed events.
            for label in (*labels, "unshared", "control"):
                id_, name = shares[label]
                update = id_, name + " after revoke"
                fixture.rename(update)
                await await_changes(owner, update)
            try:
                await await_changes(member, update, forbidden=all_forbidden, quiet=2)
            except AssertionError as exc:
                failures.append(str(exc))
            else:
                print("Both still-open feeds delivered the control, not the revoked updates", flush=True)
            assert not (fixture.folders("member").keys() & all_forbidden)
            assert not (fixture.home("member") & all_forbidden)
            print("Search, prior continuation and fresh list reads exclude revoked folders", flush=True)

            if revoke_session:
                # Same JWT and socket; only the verifier's live session changed.
                session_expiry = fixture.psql(
                    "feature_auth", 'SELECT "expiresAt" FROM "session" WHERE id = \'fixture-member\';'
                )
                assert session_expiry
                fixture.psql(
                    "feature_auth", 'UPDATE "session" SET "expiresAt"=now() WHERE id=\'fixture-member\';'
                )
                try:
                    await asyncio.wait_for(member.wait_closed(), timeout=13)
                    assert member.close_code == 4403, member.close_code
                    try:
                        async with fixture.socket("member"):
                            raise AssertionError("Expired session upgraded a replacement socket")
                    except InvalidStatus as exc:
                        assert exc.response.status_code == 401
                finally:
                    fixture.psql(
                        "feature_auth",
                        'UPDATE "session" SET "expiresAt"=:\'expires\' WHERE id=\'fixture-member\';',
                        expires=session_expiry,
                    )
                print("Live-session expiry closed the original socket with 4403 and denied reconnection", flush=True)
        finally:
            fixture.seed(
                """
                UPDATE comms_channel_participants SET left_at = NULL
                    WHERE channel_id = :'channel' AND user_id = :'viewer';
                INSERT INTO team_user (user_id, team_id, team_role)
                    VALUES (:'viewer', :'team', 'member') ON CONFLICT DO NOTHING;
                """,
                viewer=MEMBER, channel=CHANNEL, team=TEAM,
            )
        assert not failures, "; ".join(failures)


def check_project_routes(fixture):
    parent, name = fixture.create("project route parent")
    child = fixture.post("owner", "/dss/projects", {
        "name": name + " child", "projectParentId": parent,
    })["data"]["id"]
    route = f"/dss/projects/{parent}"
    assert fixture.request(None, "GET", route)[0] == 401
    status, meta = fixture.request("owner", "GET", route)
    assert status == 200, f"Owner metadata read returned {status}"
    assert json.loads(meta)["data"]["projectMetadata"]["name"] == name
    assert fixture.request("owner", "HEAD", route) == (200, b"")
    fixture.sharing(parent, "user", MEMBER)
    assert fixture.request("member", "GET", route)[0] == 200
    assert fixture.request("member", "DELETE", route)[0] in (401, 403)
    fixture.seed("""
        DELETE FROM entity_access WHERE entity_id = :'parent' AND entity_type = 'project'
            AND source_type = 'user' AND source_id = :'viewer';
    """, parent=parent, viewer=MEMBER)
    assert fixture.request("member", "GET", route)[0] in (401, 403)

    db, table, form, doc = (str(uuid4()) for _ in range(4))
    owner = "macro|table-owner@example.test"
    fixture.seed("""
        BEGIN;
        INSERT INTO databases (id) VALUES (:'db');
        INSERT INTO database_entities (database_id, name, user_id, project_id)
        VALUES (:'db', 'Fixture database', :'owner', :'child');
        INSERT INTO database_tables (id, database_id, name, position)
        VALUES (:'table', :'db', 'Responses', 'a0');
        INSERT INTO forms (id, name, owner_id, database_id, table_id, project_id)
        VALUES (:'form', 'Fixture form', :'owner', :'db', :'table', :'child');
        INSERT INTO "Document" (id, name, "fileType", owner, "projectId")
        VALUES (:'doc', 'Fixture note', 'md', :'owner', :'child');
        INSERT INTO workspace_sync.rooms (document_id, checkpoint) VALUES (:'doc', '\\xab');
        COMMIT;
    """, db=db, table=table, form=form, owner=owner, child=child, doc=doc)
    status, response = fixture.request("owner", "DELETE", route)
    assert status == 200, f"Owner soft trash returned {status}"
    deleted = json.loads(response)["data"]
    assert set(deleted["project_ids"]) == {parent, child}
    assert deleted["document_ids"] == [doc]
    assert fixture.request("owner", "GET", route)[0] == 404
    assert fixture.psql("feature_macro", """
        SELECT project_id IS NULL FROM database_entities WHERE database_id = :'db';
        SELECT project_id IS NULL FROM forms WHERE id = :'form';
        SELECT EXISTS (SELECT 1 FROM workspace_sync.rooms WHERE document_id = :'doc');
    """, db=db, form=form, doc=doc).splitlines() == ["t", "t", "t"]
    print("DSS served fresh folder metadata, refused unauthorized trash, and soft-deleted the tree without removing room data.")


def main():
    if not __debug__:
        sys.exit("Run with Python assertions enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gateway_port", type=int)
    parser.add_argument("pg_socket", type=Path)
    parser.add_argument("pg_port", type=int)
    parser.add_argument("home_request", type=Path, help="Upstream home_signal_request.json")
    parser.add_argument("--expire-session", action="store_true", help="Expire fixture-member in feature_auth")
    parser.add_argument("--project-routes", action="store_true",
                        help="Also qualify project metadata and soft trash with the route-all gateway")
    args = parser.parse_args()
    if not args.pg_socket.is_dir():
        parser.error("pg_socket must be the disposable PostgreSQL socket directory")
    cookies = json.load(sys.stdin)
    if not isinstance(cookies, dict) or set(cookies) != {"owner", "member", "outsider"} or any(
        not isinstance(value, str) or not re.fullmatch(
            r"macro-access-token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", value
        ) for value in cookies.values()
    ):
        parser.error("stdin must contain the three fixture macro-access-token cookies as JSON")
    try:
        fixture = Fixture(args, cookies)
        if args.project_routes:
            check_project_routes(fixture)
        asyncio.run(check(fixture, args.expire_session))
    except ConnectionClosed as exc:
        code = exc.rcvd.code if exc.rcvd is not None else "no close frame"
        sys.exit(f"GraphQL socket closed unexpectedly: {code}")
    except AssertionError as exc:
        sys.exit(f"Home and Drive qualification failed: {exc}")


if __name__ == "__main__":
    main()
