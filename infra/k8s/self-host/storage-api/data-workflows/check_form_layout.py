"""Qualify DSS form draft publication on the disposable form-layout overlay."""

from check_workflows import FIXTURE_CHANNEL, main


def check_form_layout(fixture):
    request = fixture.request
    database, detail = fixture.create_database("Layout fixture")
    created = request("owner", "POST", "/forms", 201, {
        "name": f"Layout fixture {fixture.suffix}",
        "source": {"kind": "table", "databaseId": database, "tableId": detail["table"]["id"]},
    })
    form_id = created["form"]["id"]
    path = f"/forms/{form_id}"
    token = f"/collab_surfaces/{form_id}/token"

    # Call the canonical channel share API. Leave the table, database and
    # browser profile scopes otherwise unchanged.
    def share(operation, access=None):
        grant = {"operation": operation, "channelId": FIXTURE_CHANNEL}
        if access:
            grant["accessLevel"] = access
        request("owner", "PATCH", f"{path}/permissions", 200, {
            "channelSharePermissions": [grant],
        })

    share("add", "view")
    request("member", "POST", f"{path}/collaboration", 403)
    request("member", "POST", token, 403)
    request("owner", "POST", f"{path}/collaboration", 200)
    assert request("owner", "POST", token, 200)["token"]
    request("member", "POST", token, 403)
    request("outsider", "POST", token, 403)
    request(None, "POST", token, 401)

    # Preserve the original questions and response columns. Change only
    # layout presentation, through the same CAS path as SDK replacements.
    (section,) = created["sections"]
    questions = [{
        "id": question["id"],
        "column": question["column"],
        "helpText": question["helpText"],
        "required": question["required"],
        "widget": question.get("widget"),
    } for question in section["questions"]]
    layout = {"sections": [{
        "id": section["id"],
        "kind": "questions",
        "title": "Published fixture heading",
        "description": "Published by the layout editor",
        "questions": questions,
    }]}
    request("member", "PUT", f"{path}/layout", 403, layout)
    share("remove")
    share("add", "edit")
    assert request("member", "POST", token, 200)["token"]
    updated = request("member", "PUT", f"{path}/layout", 200, layout)
    assert not updated.get("publicationError")
    share("remove")
    share("add", "view")
    request("member", "POST", token, 403)
    detail = request("member", "GET", path, 200)
    assert detail["access"] == "view"
    assert detail["sections"][0]["title"] == "Published fixture heading"
    print("Form layout: private draft initialized, published and protected from respondents")


if __name__ == "__main__":
    main(check_form_layout)
