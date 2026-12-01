"""Verify signed-out submission and members-only denial against real DSS."""

from check_workflows import main, text


def check_public_forms(fixture):
    database, detail = fixture.create_database("Public form fixture")
    table = detail["table"]["id"]
    created = fixture.request("owner", "POST", "/forms", 201, {
        "name": f"Public form {fixture.suffix}",
        "source": {"kind": "table", "databaseId": database, "tableId": table},
    })
    form = created["form"]["id"]
    path = f"/forms/{form}"
    question = created["sections"][0]["questions"][0]["id"]
    answer_text = f"Public response {fixture.suffix}"
    answer = {"answers": [{"question": question, "value": text(answer_text)}]}
    request = fixture.request

    # An anonymous response setting never turns a members-only link public.
    request("owner", "PATCH", path, 200, {"anonymous": True})
    for method, route, body in (("GET", path, None), ("POST", f"{path}/responses", answer)):
        assert request(None, method, route, 401, body)["code"] == "signInRequired"
    assert request("owner", "GET", f"{path}/responses/summary", 200)["rows"] == 0

    # Public audience is sufficient even with Anonymous responses turned off.
    request("owner", "PATCH", path, 200, {"audience": "public", "anonymous": False})
    opened = request(None, "GET", path, 200)
    assert opened["access"] == "view" and opened["form"]["audience"] == "public"
    assert not opened["form"]["anonymous"]
    submitted = request(None, "POST", f"{path}/responses", 200, answer)
    assert submitted["outcome"] == "submitted"
    for protected in ("/responses/mine", "/responses/summary", "/permissions"):
        request(None, "GET", path + protected, 401)
    request(None, "GET", f"/databases/{database}", 401)

    summary = request("owner", "GET", f"{path}/responses/summary", 200)
    assert summary["rows"] == summary["submitted"] == 1
    page = fixture.view_rows("owner", database, table)
    assert not page.get("errors"), page.get("errors")
    rows = page["data"]["user"]["databaseViewRows"]["items"]
    assert len(rows) == 1 and rows[0]["id"] == submitted["row"]
    assert any(p["value"] == {"value": answer_text} for p in rows[0]["properties"])
    fixture.seed("""
        SELECT set_config('fixture.form', :'form', false);
        SELECT set_config('fixture.row', :'row', false);
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT FROM form_responses
                WHERE form_id = current_setting('fixture.form')::uuid
                  AND row_id = current_setting('fixture.row')::uuid
                  AND respondent_id IS NULL
            ) OR EXISTS (
                SELECT FROM form_submission_receipts
                WHERE form_id = current_setting('fixture.form')::uuid
            ) THEN
                RAISE EXCEPTION 'Signed-out response retained an identity or lost its row';
            END IF;
        END
        $$;
    """, form=form, row=submitted["row"])

    request("owner", "PATCH", path, 200, {"audience": "members"})
    assert request(None, "GET", path, 401)["code"] == "signInRequired"
    assert request(None, "POST", f"{path}/responses", 401, answer)["code"] == "signInRequired"
    assert request("owner", "GET", f"{path}/responses/summary", 200)["rows"] == 1
    print("Public forms: signed-out response and row verified; members-only read and submit denied")


if __name__ == "__main__":
    main(check_public_forms)
