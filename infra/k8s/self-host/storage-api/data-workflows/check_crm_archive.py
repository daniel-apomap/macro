"""Check company Archive and Restore on a disposable stack with crm-archive."""

from check_workflows import main


def check_crm_archive(fixture):
    request = fixture.request
    domain = f"archive-{fixture.suffix}.example.com"
    company = request("owner", "POST", "/crm/companies", 200, {
        "name": "Company to archive", "domain": domain,
    })
    other = request("outsider", "POST", "/crm/companies", 200, {
        "name": "Company in another team", "domain": domain,
    })
    path = f"/crm/companies/{company['id']}"
    other_path = f"/crm/companies/{other['id']}"
    people = [
        request("owner", "POST", f"{path}/contacts", 200, {
            "name": name, "email": f"{address}@{domain}",
        })
        for name, address in (("Visible contact", "visible"), ("Archived contact", "archived"))
    ]
    visible, archived = (person["id"] for person in people)
    other_person = request("outsider", "POST", f"{other_path}/contacts", 200, {
        "name": "Other team contact", "email": f"visible@{domain}",
    })
    fixture.seed("UPDATE crm_contacts SET hidden = true WHERE id = :'contact';", contact=archived)

    # The browser reads the roster before sending the visibility change.
    start = request("owner", "GET", path, 200)
    assert start["emailSync"] and not start["hidden"]
    assert {person["id"]: person["hidden"] for person in start["contacts"]} == {
        visible: False, archived: True,
    }
    assert [person["id"] for person in request("member", "GET", path, 200)["contacts"]] == [visible]

    write = f"{path}/hidden"
    hide = {"hidden": True}
    restore = {"hidden": False}
    request(None, "PUT", write, 401, hide)
    request("member", "PUT", write, 403, hide)
    request("outsider", "PUT", write, 401, hide)
    request("owner", "PUT", f"{other_path}/hidden", 401, hide)
    request("owner", "PUT", f"{path}/email-sync", 404, {"emailSync": True})

    # Seed a matching primary mailbox *identity* only. No messages, consent,
    # provider connection or ingestion are needed to exercise this conflict.
    fixture.seed("""
        INSERT INTO email_links (id, macro_id, fusionauth_user_id, email_address, provider, is_sync_active)
        VALUES (gen_random_uuid(), 'macro|table-member@example.test', 'fixture',
                'table-member@example.test', 'GMAIL', false);
        INSERT INTO crm_domains (company_id, team_id, domain)
        VALUES (:'company', :'team', 'example.test');
    """, company=company["id"], team=company["teamId"])
    try:
        request("owner", "PUT", write, 400, hide)
        unchanged = request("owner", "GET", path, 200)
        assert unchanged["hidden"] == start["hidden"] and unchanged["emailSync"] == start["emailSync"]
        assert {person["id"]: person["hidden"] for person in unchanged["contacts"]} == {
            visible: False, archived: True,
        }
    finally:
        fixture.seed("""
            DELETE FROM crm_domains WHERE company_id = :'company' AND domain = 'example.test';
            DELETE FROM email_links WHERE macro_id = 'macro|table-member@example.test'
              AND fusionauth_user_id = 'fixture';
        """, company=company["id"])

    request("owner", "PUT", write, 204, hide)
    request("owner", "PUT", write, 204, hide)
    hidden = request("owner", "GET", path, 200)
    assert hidden["hidden"] and not hidden["emailSync"]
    assert {person["id"]: person["hidden"] for person in hidden["contacts"]} == {
        visible: True, archived: True,
    }
    page = f"{path}/contacts/page?archived=true"
    assert {person["id"] for person in request("owner", "GET", page, 200)["contacts"]} == {
        visible, archived,
    }
    request("member", "GET", path, 401)
    request("member", "GET", page, 401)
    request("member", "PUT", write, 401, restore)
    request("member", "GET", f"/crm/contacts/{visible}", 401)
    request("outsider", "PUT", write, 401, restore)
    assert request("member", "POST", "/crm/previews", 200, {
        "companyIds": [company["id"]], "contactIds": [visible, archived],
    }) == {"companies": [], "contacts": []}

    # Reuse the same session across a promotion, a demotion and CRM revocation.
    fixture.seed("""
        UPDATE team_user SET team_role = 'admin' WHERE user_id = 'macro|table-member@example.test';
    """)
    try:
        assert request("member", "GET", path, 200)["hidden"]
        request("member", "PUT", write, 204, restore)
        fixture.seed("""
            UPDATE team_user SET team_role = 'member' WHERE user_id = 'macro|table-member@example.test';
        """)
        request("member", "PUT", write, 403, hide)
        restored = request("member", "GET", path, 200)
        assert not restored["hidden"] and not restored["emailSync"]
        assert {person["id"]: person["emails"] for person in restored["contacts"]} == {
            person["id"]: person["emails"] for person in people
        }

        fixture.seed("""
            UPDATE team_user SET crm_access = false WHERE user_id = 'macro|table-member@example.test';
        """)
        assert not request("member", "GET", "/crm/member-access", 200)["allowed"]
        request("member", "GET", path, 401)
        request("member", "PUT", write, 401, hide)
    finally:
        fixture.seed("""
            UPDATE team_user SET team_role = 'member', crm_access = true
            WHERE user_id = 'macro|table-member@example.test';
        """)

    assert not request("owner", "GET", path, 200)["hidden"]
    unaffected = request("outsider", "GET", other_path, 200)
    assert not unaffected["hidden"] and unaffected["emailSync"]
    assert [(person["id"], person["hidden"]) for person in unaffected["contacts"]] == [
        (other_person["id"], False)
    ]
    print("CRM archive: role checks, conflict rollback, contact cascade, restore and team isolation verified")


if __name__ == "__main__":
    main(check_crm_archive)
