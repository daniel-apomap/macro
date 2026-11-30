"""Run the browser's three Favorites operations with disposable workspace sessions."""

from pathlib import Path

from check_workflows import main


def check_favorites(fixture):
    root = Path(__file__).resolve().parents[5]
    source = (
        root / "apps/web/src/lib/service-clients/service-storage/graphql/favorites.graphql"
    ).read_text()

    def graph(user, operation, variables):
        return fixture.request(user, "POST", "/items/soup/graphql", 200, {
            "operationName": operation, "query": source, "variables": variables,
        })

    def list_ids(user):
        result = graph(user, "Favorites", {"filter": {"entityIds": ids}})
        assert not result.get("errors"), f"Favorites list failed for {user}"
        return [row["entityId"] for row in result["data"]["user"]["favorites"]]

    def toggle(user, entity, value):
        return graph(user, "SetFavorite", {"entity": entity, "favorite": value})

    folder = fixture.request("owner", "POST", "/projects", 200, {
        "name": f"Favorites {fixture.suffix}",
    })["data"]["id"]
    # A new database is private regardless of the team's default folder link policy.
    database, _ = fixture.create_database("Private favorite")
    ids = [folder, database]
    entities = [{"type": "PROJECT", "id": folder}, {"type": "DATABASE", "id": database}]
    assert list_ids("owner") == [] and list_ids("member") == []
    for entity in entities:
        result = toggle("owner", entity, True)
        assert not result.get("errors")
        assert result["data"]["setFavorite"]["favorite"]["entityId"] == entity["id"]
    assert list_ids("owner") == ids
    assert list_ids("member") == []
    fixture.request("member", "GET", f"/databases/{database}", 401)
    denied = toggle("member", entities[1], True)
    assert any(
        error["message"] == "not authorized to update favorites"
        for error in denied.get("errors", [])
    )
    assert list_ids("member") == []
    reordered = graph("owner", "ReorderFavorites", {"input": {"favorites": entities[::-1]}})
    assert not reordered.get("errors")
    assert list_ids("owner") == ids[::-1]
    assert toggle("owner", entities[0], False)["data"]["setFavorite"]["favorite"] is None
    assert list_ids("owner") == [database], "removing the folder also removed the database"
    assert toggle("owner", entities[1], False)["data"]["setFavorite"]["favorite"] is None
    assert list_ids("owner") == []
    print("Favorites add, independent ordered list, reorder, remove and unauthorized add denial passed.")


if __name__ == "__main__":
    main(check_favorites)
