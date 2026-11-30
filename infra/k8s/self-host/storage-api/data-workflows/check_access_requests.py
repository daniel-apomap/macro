"""Exercise Database requests and recipient-visible delivery on a disposable stack."""

from time import monotonic, sleep
from urllib.parse import quote

from check_workflows import main


def check_access_requests(fixture):
    database, _ = fixture.create_database("Request delivery fixture")
    detail = f"/databases/{database}"
    base = f"/entities/database/{database}"
    state = f"{base}/access-requests?offset=0"
    mine = f"{base}/access-requests/mine"
    grant = f"{base}/direct-access/" + quote("macro|table-member@example.test", safe="")
    inbox = "/notification/user_notifications"
    request = fixture.request

    def delivered(person, kind, expected_state):
        # Delivery runs on a background lease. Read the same scoped inbox as the UI;
        # neither an accepted request nor an outbox row proves the recipient saw it.
        deadline = monotonic() + 20
        while True:
            page = fixture.gateway_request(
                person, "GET", f"{inbox}/item/{database}?states={expected_state}", 200,
            )
            rows = [r for r in page["items"] if r["notification_event_type"] == kind]
            if rows and rows[0]["state"] == expected_state:
                assert len(rows) == 1, "duplicate notification for a retried request"
                return rows[0]["id"]
            assert monotonic() < deadline, f"{person}: {kind} never reached {expected_state}"
            sleep(0.2)

    request(None, "PUT", mine, 401, {"requestedLevel": "view"})
    request("member", "GET", detail, 401)
    pending = request("member", "PUT", mine, 200, {"requestedLevel": "view"})
    assert pending["status"] == "pending"
    retry = request("member", "PUT", mine, 200, {"requestedLevel": "view"})
    assert retry["id"] == pending["id"] and retry["revision"] == pending["revision"]
    resolve = f"{base}/access-requests/{pending['id']}/resolve"
    decision = {"revision": pending["revision"], "grantedLevel": "view"}
    request("outsider", "POST", resolve, 403, decision)
    assert request("outsider", "GET", state, 200)["requests"] == []
    notice = delivered("owner", "entity_access_requested", "unseen")
    fixture.gateway_request("outsider", "GET", f"{inbox}/{notice}", 404)
    assert request("owner", "GET", state, 200)["pendingCount"] == 1
    assert request("owner", "POST", resolve, 200, decision)["status"] == "granted"
    request("owner", "POST", resolve, 409, decision)
    assert request("member", "GET", detail, 200)["grant"] == "view"
    granted = delivered("member", "entity_access_granted", "unseen")
    fixture.gateway_request("outsider", "GET", f"{inbox}/{granted}", 404)
    assert delivered("owner", "entity_access_requested", "done") == notice
    request("member", "PUT", grant, 403, {"accessLevel": "edit"})
    request("owner", "PUT", grant, 200, {"accessLevel": "edit"})
    assert request("member", "GET", detail, 200)["grant"] == "edit"
    request("owner", "DELETE", grant, 200)
    request("member", "GET", detail, 401)
    request("outsider", "GET", detail, 401)
    print("Request, approval, notification delivery/withdrawal, direct edit and revocation passed.")

    for status in ("denied", "cancelled"):
        # Separate entities avoid resetting the upstream request cooldown.
        other, _ = fixture.create_database("Request disposition fixture")
        requests = f"/entities/database/{other}/access-requests"
        submitted = request("member", "PUT", f"{requests}/mine", 200, {"requestedLevel": "view"})
        revision = submitted["revision"]
        if status == "cancelled":
            request("member", "DELETE", f"{requests}/mine?revision={revision}", 200)
        else:
            request("owner", "POST", f"{requests}/{submitted['id']}/resolve", 200, {
                "revision": revision, "grantedLevel": None,
            })
            request("member", "PUT", f"{requests}/mine", 429, {"requestedLevel": "view"})
        assert request("member", "GET", f"{requests}?offset=0", 200)["mine"]["status"] == status
        request("member", "GET", f"/databases/{other}", 401)
    print("Denial, cooldown and requester cancellation retained upstream behavior.")


if __name__ == "__main__":
    main(check_access_requests)
