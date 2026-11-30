"""Exercise the deployed API contracts on a disposable loopback stack."""

import argparse
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import uuid4


ORIGIN = "https://workspace.example.test"
FIXTURE_CHANNEL = "30000000-0000-4000-8000-000000000001"
VIEW_ROWS = """
    query FixtureDatabaseRows($database: ID!, $input: DatabaseViewRowsInput!) {
      user {
        databaseViewRows(databaseId: $database, input: $input) {
          items {
            id
            tableId
            properties {
              propertyDefinitionId
              value { ... on GraphqlStringPropertyValue { value } }
            }
          }
          version
        }
      }
    }
"""


def text(value):
    return {"type": "text", "value": value}


def insert(table, column, value):
    return {
        "ops": [{
            "kind": "rows",
            "table": table,
            "change": {"kind": "insert", "rows": [[{"column": column, "value": text(value)}]]},
        }]
    }


class Fixture:
    def __init__(self, args, cookies):
        self.port = args.gateway_port
        self.cookies = cookies
        self.psql = [
            "psql", "-X", "--no-password", "--quiet",
            "--host", str(args.pg_socket.resolve()),
            "--port", str(args.pg_port), "--dbname", "feature_macro",
            "-v", "ON_ERROR_STOP=1",
        ]
        self.suffix = uuid4().hex[:8]

    def request(self, person, method, path, status, body=None):
        return self.gateway_request(person, method, "/dss" + path, status, body)

    def gateway_request(self, person, method, path, status, body=None):
        headers = {}
        if person is not None:
            headers["Cookie"] = self.cookies[person]
        if method == "GET":
            # This is the ordinary same-origin browser read, with no Origin.
            headers.update({
                "Sec-Fetch-Site": "same-origin",
                "Sec-Fetch-Mode": "cors",
                "Sec-Fetch-Dest": "empty",
            })
        else:
            headers["Origin"] = ORIGIN
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body)

        client = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            client.request(method, path, body, headers)
            response = client.getresponse()
            raw = response.read()
            assert response.status == status, (
                f"{person} {method} {path}: expected {status}, got {response.status}"
            )
            if raw and "json" in response.headers.get("Content-Type", ""):
                return json.loads(raw)
        finally:
            client.close()

    def seed(self, sql, **params):
        # Only test setup/revocation uses the migration owner. The HTTP calls
        # use each user's session and the server's non-owner database login.
        command = self.psql.copy()
        for name, value in params.items():
            command.extend(["-v", f"{name}={value}"])
        env = {**os.environ, "PGHOSTADDR": ""}
        subprocess.run(command, input=sql, text=True, check=True, env=env)

    def share_view(self, kind, entity):
        self.seed(
            """
            INSERT INTO entity_access (entity_type, entity_id, source_type, source_id, access_level)
            VALUES (:'kind', :'entity', 'user', 'macro|table-member@example.test', 'view');
            """,
            kind=kind, entity=entity,
        )

    def revoke_view(self, kind, entity):
        self.seed(
            """
            DELETE FROM entity_access WHERE entity_type = :'kind' AND entity_id = :'entity'
              AND source_type = 'user' AND source_id = 'macro|table-member@example.test';
            """,
            kind=kind, entity=entity,
        )

    def create_database(self, name):
        database = self.request("owner", "POST", "/databases", 201, {
            "name": f"{name} {self.suffix}", "firstTable": "Requests",
        })["id"]
        detail = self.request("owner", "GET", f"/databases/{database}", 200)
        assert detail["grant"] == "owner"
        return database, detail["tables"][0]

    def view_rows(self, person, database, table):
        return self.request(person, "POST", "/items/soup/graphql", 200, {
            "query": VIEW_ROWS,
            "variables": {"database": database, "input": {"tableId": table, "query": {}}},
        })

    def databases(self):
        database, detail = self.create_database("Database fixture")
        table = detail["table"]["id"]
        column = detail["columns"][0]["column"]
        route = f"/databases/{database}"
        batch = insert(table, column["id"], "Fixture intake")
        journal = self.request("owner", "POST", f"{route}/ops", 200, batch)
        row = journal["results"][0]["change"]["rows"][0]
        initial_version = journal["changes"][0]["version"]
        edit = {
            "baseVersions": {table: initial_version},
            "ops": [{
                "kind": "rows",
                "table": table,
                "change": {
                    "kind": "update",
                    "changes": {"kind": "uniform", "rows": [row], "cells": [
                        {"column": column["id"], "value": text("Revised intake")},
                    ]},
                },
            }],
        }
        version = self.request("owner", "POST", f"{route}/ops", 200, edit)["changes"][0]["version"]
        self.request("owner", "POST", f"{route}/ops", 409, edit)
        listed = self.request("owner", "GET", "/databases", 200)
        assert database in {entry["database"]["id"] for entry in listed}
        self.request("member", "GET", route, 401)

        self.share_view("database", database)
        assert self.request("member", "GET", route, 200)["grant"] == "view"
        self.request("outsider", "GET", route, 401)
        self.request("member", "POST", f"{route}/ops", 401, batch)
        changes = self.request(
            "member", "GET", f"{route}/tables/{table}/changes?since={initial_version}", 200
        )
        assert changes["version"] == version and changes["complete"]
        assert changes["rows"] == [{"row": row, "kind": "update"}]

        visible = self.view_rows("member", database, table)
        assert not visible.get("errors")
        page = visible["data"]["user"]["databaseViewRows"]
        assert page["version"] == version
        assert page["items"] == [{
            "id": row, "tableId": table,
            "properties": [{
                "propertyDefinitionId": column["property_definition_id"],
                "value": {"value": "Revised intake"},
            }],
        }]

        self.revoke_view("database", database)
        self.request("member", "GET", route, 401)
        for person in ("member", "outsider"):
            denied = self.view_rows(person, database, table)
            assert denied["data"]["user"] is None
            assert denied["errors"][0]["message"] == "not found"
        print("Databases: create, row write, GraphQL read, and revoked read verified")

    def forms(self):
        database, detail = self.create_database("Responses fixture")
        table = detail["table"]["id"]
        created = self.request("owner", "POST", "/forms", 201, {
            "name": f"Fixture questionnaire {self.suffix}",
            "source": {"kind": "table", "databaseId": database, "tableId": table},
        })
        form = created["form"]["id"]
        question = created["sections"][0]["questions"][0]["id"]
        route = f"/forms/{form}"
        self.share_view("form", form)
        listed = self.request("owner", "GET", f"/forms?databaseId={database}", 200)
        assert form in {entry["id"] for entry in listed}
        accessible = self.request("member", "GET", "/forms/accessible", 200)
        assert form in {entry["form"]["id"] for entry in accessible}
        assert self.request("member", "GET", route, 200)["access"] == "view"
        self.request("member", "GET", f"/databases/{database}", 401)
        self.request("outsider", "GET", route, 403)
        answer = {"answers": [{"question": question, "value": text("First answer")}]}
        self.request("outsider", "POST", f"{route}/responses", 403, answer)
        self.request("member", "GET", f"{route}/responses/summary", 403)
        submission = self.request("member", "POST", f"{route}/responses", 200, answer)
        assert submission["outcome"] == "submitted"

        answer["answers"][0]["value"] = text("Revised answer")
        updated = self.request("member", "PUT", f"{route}/responses/mine", 200, answer)
        assert updated == submission
        mine = self.request("member", "GET", f"{route}/responses/mine", 200)
        assert mine["answers"] == answer["answers"]
        assert mine["response"]["row"] == submission["row"]
        summary = self.request("owner", "GET", f"{route}/responses/summary", 200)
        assert summary["submitted"] == summary["rows"] == 1

        # Upstream supports public respondents. This employee gateway doesn't
        # forward anonymous reads or writes even after the owner sets public.
        self.request("owner", "PATCH", route, 200, {"audience": "public"})
        self.request(None, "GET", route, 401)
        self.request(None, "POST", f"{route}/responses", 401, answer)
        self.request("owner", "PATCH", route, 200, {"audience": "members", "status": "closed"})
        self.request("member", "PUT", f"{route}/responses/mine", 409, answer)
        self.revoke_view("form", form)
        self.request("member", "GET", f"{route}/responses/mine", 403)
        print("Forms: create over a table, submit, edit own response, and editor-only summary verified")

    def pipelines(self):
        assert self.request("member", "GET", "/crm/member-access", 200)["allowed"]
        pipeline = self.request("owner", "POST", "/crm/pipelines", 200, {
            "name": f"Pipeline fixture {self.suffix}",
        })
        assert pipeline["grant"] == "owner" and pipeline["recordType"] is None
        route = f"/crm/pipelines/{pipeline['id']}"
        self.request("member", "GET", route, 401)
        self.request("owner", "PUT", f"{route}/sharing", 204, {"sharing": "team"})
        assert pipeline["id"] in {p["id"] for p in self.request("member", "GET", "/crm/pipelines", 200)}
        assert self.request("member", "GET", f"{route}/table", 200)["table"]["id"] == pipeline["tableId"]
        assert self.request("member", "GET", f"{route}/stage-requirements", 200) == []
        batch = insert(pipeline["tableId"], pipeline["primaryColumnId"], "Manual pipeline entry")
        self.request("outsider", "POST", f"{route}/ops", 401, batch)
        result = self.request("member", "POST", f"{route}/ops", 200, batch)
        rows = self.request("owner", "POST", f"{route}/rows", 200, {})
        assert rows["rows"] == [{
            "rowId": result["results"][0]["change"]["rows"][0],
            "cells": {pipeline["primaryColumnId"]: {"type": "String", "value": "Manual pipeline entry"}},
        }]

        # Even a team editor must go through the CRM host, not its database ID.
        self.request("member", "GET", f"/databases/{pipeline['databaseId']}", 401)
        self.request("outsider", "POST", f"{route}/rows", 401, {})
        self.request("member", "PUT", f"{route}/sharing", 401, {"sharing": "private"})
        self.seed("UPDATE team_user SET crm_access = false WHERE user_id = 'macro|table-member@example.test';")
        try:
            assert not self.request("member", "GET", "/crm/member-access", 200)["allowed"]
            self.request("member", "POST", f"{route}/rows", 401, {})
        finally:
            self.seed("UPDATE team_user SET crm_access = true WHERE user_id = 'macro|table-member@example.test';")

        self.request("owner", "PUT", f"{route}/sharing", 204, {"sharing": "private"})
        self.request("member", "GET", route, 401)
        self.request("owner", "PUT", f"{route}/name", 204, {"name": "Renamed fixture"})
        self.request("owner", "PUT", f"{route}/trash", 204, {"trashed": True})
        self.request("owner", "GET", route, 404)
        self.request("owner", "PUT", f"{route}/trash", 204, {"trashed": False})
        assert self.request("owner", "GET", route, 200)["name"] == "Renamed fixture"
        print("CRM: generic pipeline, team editing, access revocation, archive, and restore verified")


def check_base(fixture):
    fixture.databases()
    fixture.forms()
    fixture.pipelines()


def main(check=check_base):
    if not __debug__:
        sys.exit("Run this fixture with Python assertions enabled")

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gateway_port", type=int)
    parser.add_argument("pg_socket", type=Path)
    parser.add_argument("pg_port", type=int)
    args = parser.parse_args()
    if not args.pg_socket.is_dir():
        parser.error("pg_socket must be the disposable PostgreSQL socket directory")

    # Read synthetic cookies without adding them to process arguments or output.
    cookies = json.load(sys.stdin)
    if not isinstance(cookies, dict) or set(cookies) != {"owner", "member", "outsider"} or any(
        not isinstance(value, str) or not re.fullmatch(
            r"macro-access-token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", value
        ) for value in cookies.values()
    ):
        parser.error("stdin must contain the three fixture macro-access-token cookies as JSON")

    check(Fixture(args, cookies))


if __name__ == "__main__":
    main()
