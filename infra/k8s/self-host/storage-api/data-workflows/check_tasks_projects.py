"""Run Tasks and Projects contract checks with disposable, signed-in sessions."""

from pathlib import Path
import re
from uuid import uuid4

from check_workflows import FIXTURE_CHANNEL, main


GRAPHQL = (
    Path(__file__).resolve().parents[5]
    / "apps/web/src/lib/service-clients/service-storage/graphql"
)
TEAM = "20000000-0000-4000-8000-000000000001"
OWNER = "macro|table-owner@example.test"
MEMBER = "macro|table-member@example.test"
STATUS = "00000001-0000-0000-0000-000000000002"
NIL = "00000000-0000-0000-0000-000000000000"

TASK_ITEMS = """
    query FixtureTaskItems($input: SoupInput!) {
      user { soup(input: $input) { items { ... on GraphqlSoupDocument { id } } } }
    }
"""


def browser_operations():
    # Send each checked-in UI operation with just its transitively used
    # fragments, as the web client does. Soup owns the property fragments.
    definitions = {}
    for file in ("initiatives.graphql", "saved-views.graphql", "soup.graphql"):
        blocks = re.findall(
            r"^((?:query|mutation|fragment) (\w+)\b.*?^\})",
            (GRAPHQL / file).read_text(),
            flags=re.MULTILINE | re.DOTALL,
        )
        definitions.update((name, text) for text, name in blocks)

    def document(operation):
        used = {operation: definitions[operation]}
        pending = [operation]
        while pending:
            for name in re.findall(r"\.\.\.\s*(?!on\b)(\w+)", used[pending.pop()]):
                if name not in used:
                    used[name] = definitions[name]
                    pending.append(name)
        return "\n".join(used.values())

    return document


def check_saved_view(graph, suffix, config, item_id, matching_items, share_item):
    kind = config["kind"]
    view_id = str(uuid4())
    create = {"id": view_id, "name": f"Fixture {kind} {suffix}", "config": config}
    created = graph("owner", "CreateSavedView", {"input": create})["createSavedView"]

    def expect_definition(user, expected):
        read = graph(user, "SavedView", {"id": view_id})["user"]["savedView"]
        nodes = graph(user, "SavedViews", {"kind": kind, "first": 50})["user"]["savedViews"]["nodes"]
        assert read == expected, (kind, user, "definition by ID")
        assert [node for node in nodes if node["id"] == view_id] == (
            [] if expected is None else [expected]
        ), (kind, user, "definition list")

    assert created["config"] == config and created["sharedTeamId"] is None
    expect_definition("owner", created)
    expect_definition("member", None)
    assert matching_items("owner", created["config"]) == {item_id}
    assert matching_items("member", created["config"]) == set()

    change = {"id": view_id, "expectedRevision": created["revision"], "sharing": {"teamId": TEAM}}
    shared = graph("owner", "UpdateSavedView", {"input": change})["updateSavedView"]
    expect_definition("member", shared)
    expect_definition("outsider", None)
    assert matching_items("member", shared["config"]) == set()
    assert matching_items("outsider", shared["config"]) == set()
    graph("member", "UpdateSavedView", {"input": {
        "id": view_id, "expectedRevision": shared["revision"], "name": "Unauthorized edit",
    }}, error="NOT_FOUND")
    graph("owner", "UpdateSavedView", {"input": change}, error="CONFLICT")
    graph("member", "ReorderSavedViews", {"input": {"kind": kind, "ids": [view_id]}})

    # Definition access and item access change independently in both directions.
    share_item(True)
    assert matching_items("member", shared["config"]) == {item_id}
    assert matching_items("outsider", shared["config"]) == set()
    share_item(False)
    assert matching_items("member", shared["config"]) == set()
    expect_definition("member", shared)

    share_item(True)
    revoked = graph("owner", "UpdateSavedView", {"input": {
        "id": view_id, "expectedRevision": shared["revision"], "sharing": {"teamId": None},
    }})["updateSavedView"]
    expect_definition("member", None)
    assert matching_items("member", revoked["config"]) == {item_id}
    share_item(False)
    assert matching_items("member", revoked["config"]) == set()

    assert revoked["config"] == config and revoked["sharedTeamId"] is None
    graph("owner", "DeleteSavedView", {"input": {
        "id": view_id, "expectedRevision": revoked["revision"],
    }})
    graph("owner", "CreateSavedView", {"input": create}, error="NOT_FOUND")
    expect_definition("owner", None)
    print(f"Saved {kind} view: definition reopen, sharing and revocation independent of matching items")


def check(fixture):
    browser_document = browser_operations()

    def graph(user, operation, variables, *, error=None):
        source = TASK_ITEMS if operation == "FixtureTaskItems" else browser_document(operation)
        response = fixture.request(user, "POST", "/items/soup/graphql", 200, {
            "operationName": operation, "query": source, "variables": variables,
        })
        errors = response.get("errors", [])
        codes = [item.get("extensions", {}).get("code") for item in errors]
        assert (codes == [error] if error else not errors), (user, operation, errors)
        return response.get("data")

    def catalog(user, query):
        definitions = fixture.request(user, "GET", "/properties/definitions?" + query, 200)
        status = next(item for item in definitions if item["definition"]["id"] == STATUS)
        # The list handler serializes the service model, not the API DTO.
        return next(item["id"] for item in status["property_options"]
                    if item["value"] == {"type": "string", "value": "In Progress"})

    option = catalog("owner", "scope=system&include_options=true")
    assert catalog("member", "scope=all&include_options=true") == option
    assert catalog("member", "scope=all&include_options=true&for_entity_type=TASK") == option
    fixture.request("member", "GET", f"/properties/definitions/{STATUS}/options", 200)
    fixture.request("member", "GET", "/properties/tags", 200)
    fixture.request(None, "GET", "/properties/tags", 401)
    fixture.request("owner", "POST", "/properties/tags", 405, {})

    # Use the UI's per-kind Soup inputs. Unique names bound the probes to
    # fixture rows. The exact same filters are used across users and grants.
    name = f"Project qualification {fixture.suffix}"
    excluded = {
        "calendarEventFilter": {"literal": {"id": NIL}},
        "callFilter": {"literal": {"callId": NIL}},
        "channelFilter": {"literal": {"channelId": NIL}},
        "channelThreadFilter": {"literal": {"threadId": NIL}},
        "chatFilter": {"literal": {"chatId": NIL}},
        "crmCompanyFilter": {"literal": {"id": NIL}},
        "documentFilter": {"literal": {"id": NIL}},
        "emailFilter": {"tree": {"literal": {"threadId": NIL}}},
        "foreignEntityFilter": {"literal": {"id": NIL}},
        "initiativeFilter": {"literal": {"id": NIL}},
        "projectFilter": {"literal": {"projectIdSelf": NIL}},
    }

    def soup(user, operation, entity_filters, status=None, sort="UPDATED_AT"):
        filters = {**excluded, **entity_filters}
        if status:
            kind, option_id = status
            filters["propertiesFilter"] = {"literal": {
                "entityType": kind, "propertyDefinitionId": STATUS, "value": {"selectOption": option_id},
            }}
        return graph(user, operation, {"input": {"initial": {
            "emailView": "ALL", "expand": True, "filters": filters,
            "limit": 50, "sortDirection": "DESC", "sortMethod": sort,
        }}})["user"]["soup"]["items"]

    def project_items(user, config=None):
        return {item["id"] for item in soup(user, "ProjectSoup", {
            "initiativeFilter": {"and": {
                "left": {"literal": {"include": True}},
                "right": {"literal": {"nameContains": name}},
            }},
        }, status=("INITIATIVE", config["settings"]["status"]) if config else None,
            sort="CREATED_AT" if config else "UPDATED_AT")}

    def create(title, option_id, *, error=None, **extra):
        return graph("owner", "CreateInitiative", {"input": {
            "name": title, "shareWithTeam": False, "propertyValues": [{
                "propertyDefinitionId": STATUS, "value": {"selectOption": option_id},
            }],
            **extra,
        }}, error=error)

    create(name + " invalid", str(uuid4()), error="BAD_USER_INPUT")
    create(name + " description", option, error="INTERNAL_SERVER_ERROR", description="Fixture description")
    assert project_items("owner") == set(), "rejected creation left a visible initiative"
    project_id = create(name, option)["createInitiative"]["id"]

    def project(user):
        return graph(user, "Initiative", {"initiativeId": project_id})["user"]["visibleInitiative"]

    def update(user="owner", *, error=None, **patch):
        return graph(user, "UpdateInitiative", {"initiativeId": project_id, "input": patch}, error=error)

    # A fresh request must hydrate the persisted non-default option, not use
    # the CreateInitiative reply or an optimistic browser cache.
    reopened = project("owner")
    assert reopened["displayName"] == name and reopened["taskIds"] == []
    assert [item["value"]["optionIds"] for item in reopened["properties"]
            if item["propertyDefinitionId"] == STATUS] == [[option]]
    assert project_items("owner") == {project_id}
    graph("owner", "EnsureInitiativeDescriptionSurface", {"initiativeId": project_id},
          error="INTERNAL_SERVER_ERROR")

    def expect_access(user, access):
        current = project(user)
        if access is None:
            assert current is None, (user, "deep link")
            assert project_items(user) == set(), (user, "project list")
        else:
            assert current["viewerPermission"]["accessLevel"] == access
            assert project_items(user) == {project_id}

    expect_access("member", None)
    for grant, revoke, access in (
        ({"sharePermission": {"teamShareAccessLevel": "EDIT"}},
         {"sharePermission": {"teamShareAccessLevel": None}}, "EDIT"),
        ({"memberIds": [MEMBER]}, {"memberIds": []}, "EDIT"),
        ({"sharePermission": {"channelSharePermissions": [
            {"operation": "REPLACE", "channelId": FIXTURE_CHANNEL, "accessLevel": "VIEW"},
        ]}}, {"sharePermission": {"channelSharePermissions": [
            {"operation": "REMOVE", "channelId": FIXTURE_CHANNEL},
        ]}}, "VIEW"),
    ):
        update(**grant)
        expect_access("member", access)
        expect_access("outsider", None)
        update("member", error="FORBIDDEN", **revoke)
        update(**revoke)
        expect_access("member", None)
    print("Initiative: create, invalid-property rollback, cold reopen, and independent team, collaborator and channel grants")

    task_id = str(uuid4())
    task_name = f"Task qualification {fixture.suffix}"
    # A pre-existing native task is enough for this ACL check. Do not make
    # saved view qualification depend on provisioning a document room.
    fixture.seed(
        """
        BEGIN;
        INSERT INTO "Document" (id, name, owner, "fileType", uploaded)
        VALUES (:'task', :'title', :'owner', 'md', true);
        INSERT INTO document_sub_type (document_id, sub_type) VALUES (:'task', 'task');
        INSERT INTO entity (id, entity_type, owner_type, owner_id)
        VALUES (:'task', 'document', 'user', :'owner');
        INSERT INTO entity_access (entity_type, entity_id, source_type, source_id, access_level)
        VALUES ('document', :'task', 'user', :'owner', 'owner');
        INSERT INTO entity_properties (id, entity_type, entity_id, property_definition_id, "values")
        VALUES (gen_random_uuid(), 'TASK', :'task', :'status',
                jsonb_build_object('type', 'SelectOption', 'value', jsonb_build_array(:'option'::text)));
        COMMIT;
        """,
        task=task_id, title=task_name, owner=OWNER, status=STATUS, option=option,
    )

    def task_items(user, config):
        return {item["id"] for item in soup(user, "FixtureTaskItems", {
            "documentFilter": {"and": {
                "left": {"literal": {"subType": "TASK"}},
                "right": {"literal": {"nameContains": task_name}},
            }},
        }, status=("TASK", config["filters"]["statusOptionIds"][0]))}

    def share_task(enabled):
        change = fixture.share_view if enabled else fixture.revoke_view
        change("document", task_id)

    def share_project(enabled):
        update(sharePermission={"teamShareAccessLevel": "VIEW" if enabled else None})

    check_saved_view(graph, fixture.suffix, {
        "kind": "tasks", "version": 1, "layout": "list", "groupBy": "none",
        "sort": [{"id": "updated_at", "reversed": False}],
        "filters": {"statusOptionIds": [option], "priorityOptionIds": [], "projectIds": [],
                    "assignees": [], "creators": [], "tags": []},
    }, task_id, task_items, share_task)
    check_saved_view(graph, fixture.suffix, {
        "kind": "projects", "version": 1, "scope": "all",
        "settings": {"layout": "list", "status": option, "priority": "", "dueBefore": "",
                     "dueAfter": "", "mine": False, "sort": "created", "groupBy": "none"},
    }, project_id, project_items, share_project)

    graph("owner", "DeleteInitiative", {"initiativeId": project_id})
    assert project("owner") is None and project_items("owner") == set()
    print("Owner deletion removes the initiative from detail and collection reads")


if __name__ == "__main__":
    main(check)
