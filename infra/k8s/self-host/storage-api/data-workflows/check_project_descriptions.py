"""Verify seeded and lazy project descriptions use the combined DSS and room gateways."""

from check_tasks_projects import browser_operations
from check_workflows import main


def check_descriptions(fixture):
    request = fixture.request
    document = browser_operations()

    def graph(user, operation, **variables):
        response = request(user, "POST", "/items/soup/graphql", 200, {
            "operationName": operation,
            "query": document(operation),
            "variables": variables,
        })
        assert not response.get("errors"), (operation, response.get("errors"))
        return response["data"]

    for seed in ("# Initial project description", None):
        args = {
            "name": f"Description fixture {fixture.suffix}",
            "shareWithTeam": False,
        }
        if seed:
            args["description"] = seed
        project = graph("owner", "CreateInitiative", input=args)["createInitiative"]["id"]
        token = f"/collab_surfaces/{project}/token"
        request(None, "POST", token, 401)
        if seed is None:
            request("owner", "POST", token, 404)
        assert graph("owner", "EnsureInitiativeDescriptionSurface", initiativeId=project)[
            "ensureInitiativeDescriptionSurface"
        ] == project
        assert request("owner", "POST", token, 200)["token"]
        request("member", "POST", token, 403)
        request("outsider", "POST", token, 403)
        graph("owner", "UpdateInitiative", initiativeId=project, input={
            "sharePermission": {"teamShareAccessLevel": "VIEW"},
        })
        assert request("member", "POST", token, 200)["token"]
        graph("owner", "UpdateInitiative", initiativeId=project, input={
            "sharePermission": {"teamShareAccessLevel": None},
        })
        request("member", "POST", token, 403)
    print("Project descriptions: seeded and lazy creation, checked room token, sharing and revoke verified")


if __name__ == "__main__":
    main(check_descriptions)
