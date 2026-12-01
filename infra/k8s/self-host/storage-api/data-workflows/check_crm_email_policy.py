"""Check own-policy inspection and withdrawal without any mailbox worker."""

from uuid import uuid4

from check_workflows import main


def check_policy(fixture):
    request = fixture.request
    policy_path = "/crm/email-privacy/policy"
    team = "20000000-0000-4000-8000-000000000001"
    user = "macro|table-member@example.test"
    link, incarnation = str(uuid4()), str(uuid4())

    request(None, "GET", policy_path, 401)
    assert not request("member", "GET", policy_path, 200)["authoring_available"]
    request("member", "POST", policy_path + "/preview", 404, {})
    request("member", "POST", policy_path + "/validate", 404, {})
    request("member", "PUT", "/crm/email-privacy", 404, {})
    fixture.seed("""
        INSERT INTO email_links (id, macro_id, email_address, fusionauth_user_id, provider, is_sync_active)
        VALUES (:'link', :'user', 'table-member@example.test', 'fixture', 'GMAIL', false);
        INSERT INTO crm_email_consent (team_id, user_id, link_id, consent_incarnation)
        VALUES (:'team', :'user', :'link', :'incarnation');
        UPDATE crm_email_consent SET enabled = true WHERE link_id = :'link';
    """, link=link, user=user, team=team, incarnation=incarnation)
    try:
        own = request("member", "GET", policy_path, 200)
        assert own["link_id"] == link and own["enabled"]
        assert request("owner", "GET", policy_path, 200)["link_id"] != link
        assert request("outsider", "GET", policy_path, 200)["link_id"] != link
        command = {"if_policy": own["token"], "request_id": str(uuid4())}
        request("member", "PUT", policy_path, 403, {**command, "change": {"action": "enable_all"}})
        request("member", "PUT", policy_path, 403, {
            **command,
            "change": {"action": "replace_rules", "rules": {"schema_version": 1, "include": []}},
        })
        withdraw = {**command, "change": {"action": "withdraw"}}
        request("owner", "PUT", policy_path, 409, withdraw)
        disabled = request("member", "PUT", policy_path, 200, withdraw)
        assert not disabled["enabled"] and not disabled["replayed"]
        replay = request("member", "PUT", policy_path, 200, withdraw)
        assert replay == {**disabled, "replayed": True}
        assert not request("member", "GET", policy_path, 200)["enabled"]
        history = request("member", "GET", policy_path + "/history", 200)["events"]
        assert [event["entry"]["action"] for event in history] == ["withdrawn"]
        assert request("owner", "GET", policy_path + "/history", 200)["events"] == []
        fixture.seed("""
            DO $$
            BEGIN
                IF EXISTS (SELECT FROM crm_email_policy_work)
                    OR EXISTS (SELECT FROM crm_email_backfill_outbox)
                    OR EXISTS (SELECT FROM crm_email_policy_previews) THEN
                    RAISE EXCEPTION 'Profile queued mail work';
                END IF;
            END
            $$;
        """)
    finally:
        fixture.seed("DELETE FROM email_links WHERE id = :'link';", link=link)
    print("CRM email policy: self-only read/history/withdrawal, replay, no activation or work")


if __name__ == "__main__":
    main(check_policy)
