"""Use the combined gateway to exercise the Tasks and activity Features profile."""

from uuid import uuid4

from check_tasks_projects import OWNER, TEAM, browser_operations
from check_workflows import main


START_DATE = "00000001-0000-0000-0000-000000000015"
ACTIVITY = """
query MyActivity($input: ActivityFeedInput!) {
  user { activity(input: $input) { items { entityId actorId action { __typename } } } }
}
"""
SET_PROPERTY = """
mutation SetEntityProperty($input: SetEntityPropertyInput!) {
  setEntityProperty(input: $input) { propertyDefinitionId }
}
"""
ADD_OPTION = """
mutation AddPropertyOption($input: AddPropertyOptionInput!) {
  addPropertyOption(input: $input) { id }
}
"""
TAG_SETS = "{ user { tagSets { scope options { id } } } }"
ENSURE_TAGS = """
mutation EnsureTagSet($scope: GraphqlTagScope!) {
  ensureTagSet(scope: $scope) { definition { id } }
}
"""
PROMOTE_TAG = """
mutation PromoteTag($optionId: ID!) {
  promoteTag(optionId: $optionId) {
    __typename
    ... on GraphqlPromotedTag { option { id } }
    ... on GraphqlTagPromotionConflict { conflictingOption { id } }
  }
}
"""
MERGE_TAG = """
mutation MergeTag($optionId: ID!, $targetOptionId: ID!) {
  mergeTag(optionId: $optionId, targetOptionId: $targetOptionId) { option { id } }
}
"""


def graph(fixture, person, document, **variables):
    result = fixture.request(person, "POST", "/items/soup/graphql", 200, {
        "query": document, "variables": variables,
    })
    assert not result.get("errors"), result.get("errors")
    return result["data"]


def check_features(fixture):
    request = fixture.request
    gql = browser_operations()
    initial = "2026-12-15T12:00:00Z"
    edited = "2026-12-16T12:00:00Z"
    configuration = {
        "title": f"Task {fixture.suffix}",
        "propertyIds": [START_DATE],
        "defaults": [{"propertyId": START_DATE, "value": {"type": "date", "value": initial}}],
        "descriptionMarkdown": "",
        "shareWithTeam": False,
    }

    template = {"id": str(uuid4()), "name": "Date template", "configuration": configuration}
    personal = request("owner", "POST", "/task_templates", 201, template)
    assert request("owner", "POST", "/task_templates", 201, template)["id"] == personal["id"]
    request("member", "GET", f"/task_templates/{personal['id']}", 404)
    shared = request("owner", "POST", "/task_templates", 201, {
        **template, "id": str(uuid4()), "teamId": TEAM,
    })
    team_template = f"/task_templates/{shared['id']}"
    assert shared["id"] in {t["id"] for t in request("member", "GET", f"/task_templates?teamId={TEAM}", 200)}
    assert not request("member", "GET", team_template, 200)["canManage"]
    update = {"name": "Updated date template", "configuration": configuration, "revision": shared["revision"]}
    request("member", "PUT", team_template, 404, update)
    request("outsider", "GET", team_template, 404)
    revised = request("owner", "PUT", team_template, 200, update)
    request("owner", "PUT", team_template, 409, update)

    def create_task(person, saved):
        config = saved["configuration"]
        return request(person, "POST", "/documents/create_task", 200, {
            "taskName": config["title"],
            "propertyValues": config["defaults"],
            "shareWithTeam": config["shareWithTeam"],
        })["documentId"]

    task = create_task("owner", personal)
    create_task("member", revised)
    project = graph(fixture, "owner", gql("CreateInitiative"), input={
        "name": f"Dates {fixture.suffix}", "shareWithTeam": False,
        "propertyValues": [{"propertyDefinitionId": START_DATE, "value": {"date": initial}}],
    })["createInitiative"]["id"]
    for kind, entity in (("DOCUMENT", task), ("INITIATIVE", project)):
        graph(fixture, "owner", SET_PROPERTY, input={
            "entityType": kind, "entityId": entity, "propertyDefinitionId": START_DATE,
            "value": {"date": edited},
        })
    detail = graph(fixture, "owner", gql("Initiative"), initiativeId=project)["user"]["visibleInitiative"]
    assert any(p["propertyDefinitionId"] == START_DATE and p["value"]["dateValue"].startswith("2026-12-16")
               for p in detail["properties"])
    fixture.seed("""
        SELECT set_config('fixture.task', :'task', false);
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT FROM entity_properties WHERE entity_id = current_setting('fixture.task')
                    AND property_definition_id = '00000001-0000-0000-0000-000000000015'
                    AND "values"::text LIKE '%2026-12-16%'
            ) THEN
                RAISE EXCEPTION 'No persisted task Start Date';
            END IF;
        END
        $$;
    """, task=task)

    personal_tags, team_tags = (
        graph(fixture, "owner", ENSURE_TAGS, scope=scope)["ensureTagSet"]["definition"]["id"]
        for scope in ("USER", "TEAM")
    )

    def add_tag(definition, label, order):
        return graph(fixture, "owner", ADD_OPTION, input={
            "propertyDefinitionId": definition, "value": {"string": label}, "displayOrder": order,
            "color": "#008080",
        })["addPropertyOption"]["id"]

    unique = add_tag(personal_tags, f"Shared {fixture.suffix}", 0)
    shared_tag = graph(fixture, "owner", PROMOTE_TAG, optionId=unique)["promoteTag"]
    assert shared_tag["option"]["id"] == unique
    label = f"Collision {fixture.suffix}"
    target = add_tag(team_tags, label, 1)
    conflicted = add_tag(personal_tags, label, 1)
    collision = graph(fixture, "owner", PROMOTE_TAG, optionId=conflicted)["promoteTag"]
    assert collision["conflictingOption"]["id"] == target
    merged = graph(fixture, "owner", MERGE_TAG, optionId=conflicted, targetOptionId=target)
    assert merged["mergeTag"]["option"]["id"] == target

    def tags_for(person):
        return {option["id"] for tags in graph(fixture, person, TAG_SETS)["user"]["tagSets"]
                for option in tags["options"]}

    assert unique in tags_for("member")
    assert unique not in tags_for("outsider")

    # Archive-independent appearance reads and current edit permission.
    appearance = {"icon": None, "color": "teal"}
    database, _ = fixture.create_database("Appearance fixture")
    assert request("owner", "PUT", f"/databases/{database}/appearance", 200, appearance) == appearance
    request(None, "PUT", f"/databases/{database}/appearance", 401, appearance)
    assert request("owner", "PUT", f"/initiatives/{project}/appearance", 200, appearance) == appearance
    assert graph(fixture, "owner", gql("Initiative"), initiativeId=project)["user"]["visibleInitiative"]["appearance"] == appearance
    note = request("owner", "POST", "/documents/create_markdown", 200, {
        "documentName": f"Appearance fixture {fixture.suffix}",
    })["documentId"]
    assert request("owner", "PUT", f"/documents/{note}/appearance", 200, appearance) == appearance
    events = graph(fixture, "owner", ACTIVITY, input={"limit": 50})["user"]["activity"]["items"]
    assert any(e["entityId"] in (task, project) and e["actorId"] == OWNER for e in events)
    teammate = graph(fixture, "member", ACTIVITY, input={"limit": 50, "scope": "TEAM"})
    assert all(e["entityId"] not in (task, project) for e in teammate["user"]["activity"]["items"])
    fixture.seed("""
        DELETE FROM team_user
        WHERE team_id = :'team' AND user_id = 'macro|table-member@example.test';
    """, team=TEAM)
    try:
        request("member", "GET", team_template, 404)
        assert unique not in tags_for("member")
    finally:
        fixture.seed("""
            INSERT INTO team_user (team_id, user_id, team_role, crm_access)
            VALUES (:'team', 'macro|table-member@example.test', 'member', true);
        """, team=TEAM)
    request("owner", "DELETE", f"{team_template}?revision={revised['revision']}", 204)
    print("Task Features: template scope/CAS, start dates, tags, project/database appearance and activity")


if __name__ == "__main__":
    main(check_features)
