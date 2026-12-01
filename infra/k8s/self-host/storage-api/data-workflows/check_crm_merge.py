"""Verify the opt-in company merge through the combined gateway and DSS."""

from uuid import uuid4

from check_workflows import main


def check_merge(fixture):
    request = fixture.request
    survivor, source = [
        request("owner", "POST", "/crm/companies", 200, {
            "name": label,
            "domain": f"{label.lower()}-{fixture.suffix}.example.com",
        })
        for label in ("Survivor", "Duplicate")
    ]
    other = request("outsider", "POST", "/crm/companies", 200, {"name": "Other team"})
    source_path = f"/crm/companies/{source['id']}"
    person = request("owner", "POST", f"{source_path}/contacts", 200, {
        "name": "Contact of duplicate",
        "email": f"fixture@{source['domains'][0]['domain']}",
    })
    pipeline = request("owner", "POST", "/crm/pipelines", 200, {
        "name": f"Merge pipeline {fixture.suffix}", "recordType": "company", "sharing": "team",
    })
    pipeline_path = f"/crm/pipelines/{pipeline['id']}"
    primary = pipeline["primaryColumnId"]
    row = request("owner", "POST", f"{pipeline_path}/ops", 200, {
        "ops": [{
            "kind": "rows",
            "table": pipeline["tableId"],
            "change": {"kind": "insert", "rows": [[{
                "column": primary,
                "value": {"type": "entities", "value": [{"entityType": "COMPANY", "entityId": source["id"]}]},
            }]]},
        }],
    })["results"][0]["change"]["rows"][0]
    preview = "/crm/merges/preview"
    targets = {"recordType": "company", "survivorId": survivor["id"], "sourceIds": [source["id"]]}
    request(None, "POST", preview, 401, targets)
    assert request("owner", "POST", preview, 403, targets)["code"] == "merge_unavailable"
    request("owner", "PUT", "/crm/companies/" + survivor["id"] + "/email-sync", 404,
            {"emailSync": True})

    fixture.seed("""
        INSERT INTO workspace_auth.feature_flags (key, enabled, updated_by)
        VALUES ('enable-crm-merge', true, '10000000-0000-4000-8000-000000000001')
        ON CONFLICT (key) DO UPDATE SET enabled = true;
    """)
    try:
        assert request("member", "POST", preview, 403, targets)["code"] == "merge_permission_required"
        request("outsider", "POST", preview, 404, targets)
        request("owner", "POST", preview, 404, {**targets, "sourceIds": [other["id"]]})
        assert request("owner", "POST", preview, 403, {
            **targets, "recordType": "contact",
        })["code"] == "merge_unavailable"
        review = request("owner", "POST", preview, 200, targets)
        command = {**targets, "requestKey": str(uuid4()), "revision": review["revision"]}

        request("owner", "PUT", f"{source_path}/name", 204, {"name": "Changed after review"})
        assert request("owner", "POST", "/crm/merges", 409, command)["code"] == "merge_preview_stale"
        assert request("owner", "GET", source_path, 200)["id"] == source["id"]
        command["revision"] = request("owner", "POST", preview, 200, targets)["revision"]
        result = request("owner", "POST", "/crm/merges", 200, command)
        assert result["survivorId"] == survivor["id"] and result["mergedIds"] == [source["id"]]
        assert request("owner", "POST", "/crm/merges", 200, command) == result
        aliased = request("owner", "GET", source_path, 200)
        assert aliased["id"] == survivor["id"]
        assert {d["domain"] for d in aliased["domains"]} == {
            source["domains"][0]["domain"], survivor["domains"][0]["domain"],
        }
        assert request("owner", "GET", f"/crm/contacts/{person['id']}", 200)["companyId"] == survivor["id"]
        rows = request("member", "POST", f"{pipeline_path}/rows", 200, {})["rows"]
        assert len(rows) == 1 and rows[0]["rowId"] == row
        assert rows[0]["cells"][primary]["value"][0]["entity_id"] == survivor["id"]
        request("outsider", "GET", source_path, 401)
    finally:
        fixture.seed("DELETE FROM workspace_auth.feature_flags WHERE key = 'enable-crm-merge';")
    print("CRM merge: guarded preview, stale rollback, commit, replay, aliases and contact reparenting")


if __name__ == "__main__":
    main(check_merge)
