"""Check manual company/contact work and the company-linked pipeline path."""

from urllib.parse import urlencode

from check_workflows import main


def check_records(fixture):
    request = fixture.request
    domain = f"fixture-{fixture.suffix}.example.com"
    company_input = {"name": f"Fixture company {fixture.suffix}", "domain": domain}
    company = request("owner", "POST", "/crm/companies", 200, company_input)
    company_id = company["id"]
    companies = f"/crm/companies/{company_id}"
    request("owner", "POST", "/crm/companies", 409, company_input)
    no_domain = request("owner", "POST", "/crm/companies", 200, {"name": "Name only"})
    assert no_domain["domains"] == []
    assert company["domains"][0]["domain"] == domain

    first = {"name": "First contact", "email": f"first@{domain}"}
    contact = request("member", "POST", "/crm/contacts", 200, first)
    request("member", "POST", "/crm/contacts", 409, first)
    contact_id = contact["id"]
    contacts = f"/crm/contacts/{contact_id}"
    assert contact["companyId"] == company_id and contact["emails"] == [first["email"]]
    standalone = request("member", "POST", "/crm/contacts", 200, {"name": "Standalone contact"})
    assert standalone["companyId"] is None and standalone["emails"] == []
    second = request("member", "POST", f"{companies}/contacts", 200, {
        "name": "Second contact", "email": f"second@{domain}",
    })

    request("member", "PUT", f"{companies}/name", 204, {"name": "Renamed company"})
    request("member", "PUT", f"{contacts}/name", 204, {"name": "Renamed contact"})
    request("outsider", "PUT", f"{contacts}/name", 401, {"name": "Forbidden name"})
    request("outsider", "GET", companies, 401)
    request("outsider", "GET", contacts, 401)
    assert request("member", "GET", contacts, 200)["name"] == "Renamed contact"
    company = request("member", "GET", f"{companies}?includeContacts=false", 200)
    assert company["name"] == "Renamed company" and company["contacts"] == []
    assert {c["id"] for c in request("member", "GET", f"{companies}/contacts", 200)} == {
        contact_id, second["id"],
    }
    page_path = f"{companies}/contacts/page"
    page = request("member", "GET", f"{page_path}?archived=false&limit=1", 200)
    assert [c["id"] for c in page["contacts"]] == [contact_id] and page["nextCursor"]
    cursor = urlencode({"archived": "false", "cursor": page["nextCursor"], "limit": 1})
    page = request("member", "GET", f"{page_path}?{cursor}", 200)
    assert [c["id"] for c in page["contacts"]] == [second["id"]] and page["nextCursor"] is None
    request("outsider", "GET", f"{page_path}?archived=false&limit=1", 401)
    request("member", "GET", f"{page_path}?limit=1&unexpected=1", 404)
    searched = request("member", "GET", f"/crm/contacts?{urlencode({'query': first['email'], 'limit': 5})}", 200)
    assert [c["id"] for c in searched["contacts"]] == [contact_id]
    company_lookup = f"/crm/companies/by-domain?{urlencode({'domain': domain})}"
    contact_lookup = f"/crm/contacts/by-email?{urlencode({'email': first['email']})}"
    for lookup, key, id_ in ((company_lookup, "company", company_id), (contact_lookup, "contact", contact_id)):
        assert request("member", "GET", lookup, 200)[key]["id"] == id_
        assert request("outsider", "GET", lookup, 200)[key] is None

    preview = {"companyIds": [company_id], "contactIds": [contact_id]}
    visible = request("member", "POST", "/crm/previews", 200, preview)
    assert visible["companies"][0]["name"] == "Renamed company"
    assert visible["contacts"][0]["name"] == "Renamed contact"
    assert request("outsider", "POST", "/crm/previews", 200, preview) == {"companies": [], "contacts": []}
    request("owner", "PUT", f"{companies}/email-sync", 404, {"emailSync": True})

    pipeline = request("owner", "POST", "/crm/pipelines", 200, {
        "name": f"Company pipeline {fixture.suffix}", "recordType": "company", "sharing": "team",
    })
    pipeline_path = f"/crm/pipelines/{pipeline['id']}"
    primary = pipeline["primaryColumnId"]
    foreign = request("outsider", "POST", "/crm/companies", 200, {"name": "Other team company"})

    def link(company_id):
        return {
            "ops": [{
                "kind": "rows", "table": pipeline["tableId"],
                "change": {"kind": "insert", "rows": [[{
                    "column": primary,
                    "value": {"type": "entities", "value": [{"entityType": "COMPANY", "entityId": company_id}]},
                }]]},
            }]
        }

    request("member", "GET", pipeline_path, 200)
    request("member", "POST", f"{pipeline_path}/ops", 401, link(foreign["id"]))
    written = request("member", "POST", f"{pipeline_path}/ops", 200, link(company_id))
    page = request("owner", "POST", f"{pipeline_path}/rows", 200, {})
    assert [r["rowId"] for r in page["rows"]] == written["results"][0]["change"]["rows"]
    assert page["rows"][0]["cells"][primary]["value"][0]["entity_id"] == company_id
    print("CRM: manual records, contact paging and lookup, preview isolation and company pipeline verified")


if __name__ == "__main__":
    main(check_records)
