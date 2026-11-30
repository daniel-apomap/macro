"""Check pipeline paging, board positions, stage requirements and sharing."""

from uuid import uuid4

from check_workflows import FIXTURE_CHANNEL, main, text


def check_pipelines(fixture):
    request = fixture.request
    pipeline = request("owner", "POST", "/crm/pipelines", 200, {
        "name": f"Pipeline board {fixture.suffix}",
    })
    route = f"/crm/pipelines/{pipeline['id']}"
    table = pipeline["tableId"]
    name = pipeline["primaryColumnId"]
    stage, review, ready, note, board = (str(uuid4()) for _ in range(5))

    ops = [
        {
            "kind": "column", "table": table, "column": stage,
            "change": {"kind": "create", "definition": {
                "source": "new", "name": "Stage", "type": {"type": "select", "multi": False},
                "options": [{"id": review, "label": "Review"}, {"id": ready, "label": "Ready"}],
            }},
        },
        {
            "kind": "column", "table": table, "column": note,
            "change": {"kind": "create", "definition": {
                "source": "new", "name": "Approval note", "type": {"type": "text"},
            }},
        },
        {
            "kind": "view", "table": table, "view": board,
            "change": {"kind": "create", "view": {
                "name": "Review board",
                "layout": {
                    "kind": "board", "groupBy": stage, "title": name, "lanes": [],
                    "cardFields": [note], "hideEmptyLanes": False,
                },
            }},
        },
    ]
    request("owner", "POST", f"{route}/ops", 200, {"ops": ops})
    created = request("owner", "POST", f"{route}/ops", 200, {
        "ops": [{
            "kind": "rows", "table": table,
            "change": {
                "kind": "insert",
                # 501 rows require a second upstream page.
                "rows": [[{"column": name, "value": text(f"Lead {i:03d}")}] for i in range(501)],
            },
        }],
    })
    row = created["results"][0]["change"]["rows"][0]
    position_path = f"{route}/views/{board}/positions"
    rule_path = f"{route}/stage-requirements"
    permissions = f"{route}/permissions"
    rule = {"stageColumnId": stage, "stageId": ready, "requiredColumnIds": [note]}
    request("owner", "PUT", rule_path, 204, rule)
    request("member", "GET", position_path, 401)

    def channel(operation, level=None):
        grant = {"operation": operation, "channelId": FIXTURE_CHANNEL}
        if level is not None:
            grant["accessLevel"] = level
        return {"channelSharePermissions": [grant]}

    sharing = request("owner", "PATCH", permissions, 200, channel("add", "view"))
    assert sharing["channelSharePermissions"] == [{"channel_id": FIXTURE_CHANNEL, "access_level": "view"}]
    assert request("owner", "GET", permissions, 200) == sharing
    request("outsider", "GET", position_path, 401)
    request("member", "GET", permissions, 401)
    request("member", "PATCH", permissions, 401, channel("replace", "edit"))
    assert request("member", "GET", rule_path, 200) == [rule]
    request("member", "PUT", rule_path, 401, {**rule, "requiredColumnIds": []})

    first = request("member", "GET", f"{route}/rows", 200)
    assert len(first["rows"]) == 500 and first["next"] == first["rows"][-1]["rowId"]
    second = request("member", "GET", f"{route}/rows?after={first['next']}", 200)
    assert len(second["rows"]) == 1 and second["next"] is None
    assert second["rows"][0]["rowId"] not in {r["rowId"] for r in first["rows"]}
    assert second["version"] == first["version"]

    query = {"query": {"sort": [{"column": name, "direction": "descending"}]}}
    first = request("member", "POST", f"{route}/rows", 200, query)
    assert [r["cells"][name]["value"] for r in first["rows"]] == [
        f"Lead {i:03d}" for i in range(500, 0, -1)
    ]
    second = request("member", "POST", f"{route}/rows", 200, {**query, "after": first["next"]})
    assert second["rows"][0]["rowId"] == row and second["next"] is None
    retained = request("member", "POST", f"{route}/rows", 200, {"rowIds": [row]})
    assert [r["rowId"] for r in retained["rows"]] == [row]
    request("outsider", "GET", f"{route}/rows", 401)
    request("member", "GET", f"{route}/rows?after={uuid4()}", 409)

    def move(target):
        return {
            "ops": [{
                "kind": "view", "table": table, "view": board,
                "change": {"kind": "move_card", "row": row, "lane": {"kind": "option", "id": target}},
            }]
        }

    request("member", "POST", f"{route}/ops", 401, move(review))
    moved = request("owner", "POST", f"{route}/ops", 200, move(review))
    review_positions = request("member", "GET", position_path, 200)
    assert review_positions == moved["results"][0]["change"]["positions"]
    assert review_positions[0]["lane"] == {"kind": "option", "id": review}
    refusal = request("owner", "POST", f"{route}/ops", 400, move(ready))
    assert "Approval note" in refusal["message"]
    assert request("member", "GET", position_path, 200) == review_positions

    sharing = request("owner", "PATCH", permissions, 200, channel("replace", "edit"))
    assert sharing["channelSharePermissions"][0]["access_level"] == "edit"
    assert request("member", "GET", permissions, 200) == sharing
    request("member", "POST", f"{route}/ops", 200, {"ops": [{
        "kind": "rows", "table": table,
        "change": {"kind": "update", "changes": {
            "kind": "uniform", "rows": [row],
            "cells": [{"column": note, "value": text("Approved in fixture")}],
        }},
    }]})
    moved = request("member", "POST", f"{route}/ops", 200, move(ready))
    ready_positions = request("member", "GET", position_path, 200)
    assert ready_positions == moved["results"][0]["change"]["positions"]
    assert [card["lane"] for card in ready_positions] == [{"kind": "option", "id": ready}]
    request("member", "PUT", rule_path, 204, {**rule, "requiredColumnIds": []})
    assert request("owner", "GET", rule_path, 200) == []

    other = request("owner", "POST", "/crm/pipelines", 200, {
        "name": f"Other board {fixture.suffix}",
    })
    request("owner", "GET", f"/crm/pipelines/{other['id']}/views/{board}/positions", 404)
    request("owner", "PATCH", permissions, 200, channel("remove"))
    request("member", "GET", position_path, 401)
    request("member", "POST", f"{route}/rows", 401, query)
    print("CRM: two row pages, board move/read, required fields, channel grants and revocation verified")


if __name__ == "__main__":
    main(check_pipelines)
