"""Check the upstream database Share dialog's channel and team API contracts."""

from check_workflows import FIXTURE_CHANNEL, insert, main


def check_database_sharing(fixture):
    request = fixture.request
    database, detail = fixture.create_database("Database sharing fixture")
    path = f"/databases/{database}"
    permissions = f"{path}/permissions"
    table = detail["table"]["id"]
    column = detail["columns"][0]["column"]
    batch = insert(table, column["id"], "Private row")
    row = request("owner", "POST", f"{path}/ops", 200, batch)["results"][0]["change"]["rows"][0]

    def assert_access(person, grant):
        listed = {
            entry["database"]["id"]: entry["grant"]
            for entry in request(person, "GET", "/databases", 200)
        }
        if grant is None:
            assert database not in listed
            request(person, "GET", path, 401)
            denied = fixture.view_rows(person, database, table)
            assert denied["data"]["user"] is None
            assert [error["message"] for error in denied["errors"]] == ["not found"]
        else:
            assert listed[database] == grant
            assert request(person, "GET", path, 200)["grant"] == grant
            visible = fixture.view_rows(person, database, table)
            assert not visible.get("errors")
            assert visible["data"]["user"]["databaseViewRows"]["items"] == [{
                "id": row,
                "tableId": table,
                "properties": [{
                    "propertyDefinitionId": column["property_definition_id"],
                    "value": {"value": "Private row"},
                }],
            }]

    initial = request("owner", "GET", permissions, 200)
    assert initial["id"] == database
    assert initial["linkShare"] is None and initial.get("linkShareAccessLevel") is None
    assert initial["channelSharePermissions"] == [] and initial["teamShareAccessLevel"] is None
    assert_access("member", None)

    channel_view = {"channelSharePermissions": [{
        "operation": "replace", "channelId": FIXTURE_CHANNEL, "accessLevel": "view",
    }]}
    request(None, "GET", permissions, 401)
    request(None, "PATCH", permissions, 401, channel_view)
    request("owner", "PATCH", permissions, 400, {"linkShare": "PUBLIC", "linkShareAccessLevel": "view"})
    channel_settings = request("owner", "PATCH", permissions, 200, channel_view)
    assert channel_settings["channelSharePermissions"] == [{
        "channel_id": FIXTURE_CHANNEL, "access_level": "view",
    }]
    assert_access("member", "view")
    request("member", "POST", f"{path}/ops", 401, batch)
    assert_access("outsider", None)
    request("outsider", "GET", permissions, 401)
    request("outsider", "PATCH", permissions, 401, channel_view)

    remove_channel = {"channelSharePermissions": [{"operation": "remove", "channelId": FIXTURE_CHANNEL}]}
    request("member", "GET", permissions, 401)
    request("member", "PATCH", permissions, 401, remove_channel)
    assert request("owner", "GET", permissions, 200) == channel_settings
    assert request("owner", "PATCH", permissions, 200, remove_channel) == initial
    assert_access("member", None)

    team_settings = request("owner", "PATCH", permissions, 200, {"teamShareAccessLevel": "edit"})
    assert team_settings["teamShareAccessLevel"] == "edit"
    assert_access("member", "edit")
    assert_access("outsider", None)
    request("member", "PATCH", permissions, 401, {"teamShareAccessLevel": None})
    assert request("owner", "GET", permissions, 200) == team_settings
    assert request("owner", "PATCH", permissions, 200, {"teamShareAccessLevel": None}) == initial
    assert_access("member", None)
    assert_access("owner", "owner")
    print(
        "Database sharing: channel view and team edit grants, row reads, "
        "owner-only settings and immediate revocation verified"
    )
    check_request_rosters(fixture)


def check_request_rosters(fixture):
    request = fixture.request
    database, _ = fixture.create_database("Database request roster fixture")
    path = f"/entities/database/{database}"
    state = f"{path}/access-requests?offset=0"
    grants = f"{path}/direct-access"
    request(None, "GET", state, 401)
    request(None, "GET", grants, 401)
    empty = request("owner", "GET", state, 200)
    assert empty["canReview"] and empty["pendingCount"] == 0 and empty["requests"] == []
    assert request("owner", "GET", grants, 200) == []

    # Seed an existing request and grant in this disposable database. The
    # browser endpoints for creating and changing them must still be closed.
    fixture.seed(
        """
        INSERT INTO entity_access_request
            (id, entity_type, entity_id, requester_id, requested_level, status, revision, created_at, updated_at)
        VALUES (:'database', 'database', :'database', 'macro|table-member@example.test',
                'edit', 'pending', 1, now(), now());
        """,
        database=database,
    )
    fixture.share_view("database", database)

    pending = request("owner", "GET", state, 200)
    assert pending["canReview"] and pending["pendingCount"] == 1
    assert [entry["id"] for entry in pending["requests"]] == [database]
    member = request("member", "GET", state, 200)
    assert not member["canReview"] and member["requests"] == []
    assert member["accessLevel"] == "view" and member["mine"]["id"] == database
    outsider = request("outsider", "GET", state, 200)
    assert not outsider["canReview"] and outsider["requests"] == []
    assert outsider.get("owner") is None and outsider.get("mine") is None
    assert outsider.get("accessLevel") is None
    request("outsider", "GET", f"/databases/{database}", 401)

    expected_grants = [{"userId": "macro|table-member@example.test", "accessLevel": "view"}]
    assert request("owner", "GET", grants, 200) == expected_grants
    assert request("member", "GET", grants, 200) == expected_grants
    request("outsider", "GET", grants, 403)
    request("member", "PUT", f"{path}/access-requests/mine", 404, {"requestedLevel": "edit"})
    request("owner", "POST", f"{path}/access-requests/{database}/resolve", 404, {
        "revision": 1, "grantedLevel": "edit",
    })
    assert request("owner", "GET", state, 200) == pending
    print("Database sharing: real request and direct-grant reads passed; request writes remain closed")


if __name__ == "__main__":
    main(check_database_sharing)
