"""Check author-owned form settings and channel respondent grants."""

from check_workflows import FIXTURE_CHANNEL, main, text


def check_form_sharing(fixture):
    request = fixture.request
    database, detail = fixture.create_database("Form sharing fixture")
    created = request("owner", "POST", "/forms", 201, {
        "name": f"Shared form {fixture.suffix}",
        "source": {"kind": "table", "databaseId": database, "tableId": detail["table"]["id"]},
    })
    path = f"/forms/{created['form']['id']}"
    question = created["sections"][0]["questions"][0]["id"]
    response = {"answers": [{"question": question, "value": text("Fixture response")}]}
    request("member", "GET", path, 403)
    assert request("owner", "GET", f"{path}/permissions", 200)["channelSharePermissions"] == []
    share = {"channelSharePermissions": [{
        "operation": "add", "channelId": FIXTURE_CHANNEL, "accessLevel": "view",
    }]}
    request("owner", "PATCH", f"{path}/permissions", 200, share)
    request("owner", "PATCH", path, 200, {"description": "Read this before answering"})
    detail = request("member", "GET", path, 200)
    assert detail["access"] == "view" and detail["form"]["description"] == "Read this before answering"
    request("member", "PATCH", path, 403, {"status": "closed"})
    request("member", "PATCH", f"{path}/permissions", 403, share)
    request("outsider", "POST", f"{path}/responses", 403, response)
    assert request("member", "POST", f"{path}/responses", 200, response)["outcome"] == "submitted"
    request("member", "GET", f"/databases/{database}", 401)
    request("owner", "PATCH", f"{path}/permissions", 200, {"channelSharePermissions": [{
        "operation": "remove", "channelId": FIXTURE_CHANNEL,
    }]})
    request("member", "GET", path, 403)
    request("owner", "POST", f"{path}/collaboration", 404)
    request("owner", "PUT", f"{path}/layout", 404, {"sections": []})
    assert request("owner", "GET", f"{path}/responses/summary", 200)["submitted"] == 1
    print("Forms: owner settings, channel grant, response and revoke verified; collaboration remains closed")


def check_anonymity(fixture):
    request = fixture.request
    database, detail = fixture.create_database("Anonymous response fixture")
    created = request("owner", "POST", "/forms", 201, {
        "name": f"Anonymous response {fixture.suffix}",
        "source": {"kind": "table", "databaseId": database, "tableId": detail["table"]["id"]},
    })
    assert created["form"]["audience"] == "members"
    form = created["form"]["id"]
    path = f"/forms/{form}"
    question = created["sections"][0]["questions"][0]["id"]
    response = {"answers": [{"question": question, "value": text("Fixture answer")}]}
    request("owner", "PATCH", path, 200, {"anonymous": True})
    request("owner", "PATCH", f"{path}/permissions", 200, {"channelSharePermissions": [{
        "operation": "add", "channelId": FIXTURE_CHANNEL, "accessLevel": "view",
    }]})

    request(None, "GET", path, 401)
    request(None, "POST", f"{path}/responses", 401, response)
    request("outsider", "GET", path, 403)
    request("outsider", "POST", f"{path}/responses", 403, response)
    form_view = request("member", "GET", path, 200)
    assert form_view["form"]["anonymous"] and form_view["form"]["audience"] == "members"
    accepted = request("member", "POST", f"{path}/responses", 200, response)
    assert accepted["outcome"] == "submitted"
    assert request("member", "GET", f"{path}/responses/mine", 200) == {"kind": "anonymous"}
    assert request("member", "POST", f"{path}/responses", 409, response)["code"] == "alreadyResponded"
    assert request("member", "PUT", f"{path}/responses/mine", 409, response)["code"] == "anonymousResponseFinal"
    request("member", "GET", f"/databases/{database}", 401)
    request("member", "GET", f"{path}/responses/summary", 403)
    request("owner", "PATCH", path, 400, {"anonymous": False})

    # Check the receipt and the ledger independently; neither the ledger nor
    # the answer row should attribute the answer to the signed-in respondent.
    fixture.seed("""
        SELECT set_config('fixture.form', :'form', false);
        SELECT set_config('fixture.response', :'response', false);
        DO $$
        DECLARE
            target_form uuid := current_setting('fixture.form')::uuid;
            target_response uuid := current_setting('fixture.response')::uuid;
        BEGIN
            IF NOT EXISTS (SELECT FROM form_submission_receipts WHERE form_id = target_form
                           AND user_id = 'macro|table-member@example.test') THEN
                RAISE EXCEPTION 'Missing anonymous participation receipt';
            END IF;
            IF NOT EXISTS (
                SELECT FROM form_responses r JOIN database_rows d ON d.id = r.row_id
                WHERE r.form_id = target_form AND r.id = target_response
                  AND r.respondent_id IS NULL AND substr(r.id::text, 15, 1) = '4'
                  AND r.submitted_at = date_trunc('day', r.submitted_at, 'UTC')
                  AND d.updated_by = 'macro|table-owner@example.test'
            ) THEN
                RAISE EXCEPTION 'Anonymous response retained attribution or lost its row';
            END IF;
        END
        $$;
    """, form=form, response=accepted["response"])

    request("owner", "PATCH", f"{path}/permissions", 200, {"channelSharePermissions": [{
        "operation": "remove", "channelId": FIXTURE_CHANNEL,
    }]})
    request("member", "GET", f"{path}/responses/mine", 403)

    # The upstream public-link rule admits enrolled accounts with no form grant.
    # The same link without a session still cannot read or submit through Nginx.
    request("owner", "PATCH", path, 200, {"audience": "public"})
    try:
        assert request("outsider", "GET", path, 200)["access"] == "view"
        request("outsider", "GET", f"/databases/{database}", 401)
        request("outsider", "GET", f"{path}/responses/summary", 403)
        request(None, "GET", path, 401)
        request(None, "POST", f"{path}/responses", 401, response)
    finally:
        request("owner", "PATCH", path, 200, {"audience": "members"})
    request("outsider", "GET", path, 403)
    summary = request("owner", "GET", f"{path}/responses/summary", 200)
    assert summary["submitted"] == summary["rows"] == 1
    print("Forms: signed-in anonymity, no signed-out access, public-link scope and channel revocation verified")


def check_forms(fixture):
    check_form_sharing(fixture)
    check_anonymity(fixture)


if __name__ == "__main__":
    main(check_forms)
