async def _user(client, name):
    registered = await client.post("/api/auth/register", json={
        "username": name, "email": f"{name}@test.io", "password": "testpass1234",
    })
    assert registered.status_code == 201
    return {"Authorization": f"Bearer {registered.json()['access_token']}"}


async def _setup(client):
    owner = await _user(client, "preview_owner")
    member = await _user(client, "preview_member")
    outsider = await _user(client, "preview_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    assert (await client.post(f"/api/groups/{group}/members", headers=owner, json={
        "username": "preview_member", "role": "editor",
    })).status_code == 201
    return owner, member, outsider, group


async def test_preview_is_read_only_and_matches_household_permissions(client):
    owner, member, outsider, group = await _setup(client)
    item = (await client.post("/api/items", headers=owner, json={
        "name": "Private blanket", "household_id": None, "cost": "25.05", "notes": "Private receipt number",
        "description": "Wool", "quantity": 2, "tag_names": ["Warm"],
    })).json()
    item_id = item["id"]
    path = f"/api/items/{item_id}"
    body = {"household_id": group, "item_ids": [item_id], "hide_notes": True, "hide_cost": True}
    preview = await client.post("/api/share-preview", headers=owner, json=body)
    assert preview.status_code == 200, preview.text
    result = preview.json()["items"][0]
    assert (result["cost"], result["notes"], result["tags"], result["description"]) == (None, None, ["warm"], "Wool")
    assert "25.05" not in preview.text and "Private receipt number" not in preview.text
    assert (await client.get(path, headers=member)).status_code == 404
    assert (await client.post("/api/share-preview", headers=member, json=body)).status_code == 404
    assert (await client.post("/api/share-preview", headers=outsider, json=body)).status_code == 404

    committed = await client.patch(path, headers={**owner, "If-Match": result["updated_at"]}, json={
        "household_id": group, "hide_notes": True, "hide_cost": True,
    })
    assert committed.status_code == 200
    visible = (await client.get(path, headers=member)).json()
    for key in ("name", "description", "quantity", "cost", "notes", "hide_cost", "hide_notes"):
        assert result[key] == visible[key]
    assert (await client.get(path, headers=owner)).json()["notes"] == "Private receipt number"


async def test_preview_of_draft_does_not_create_inventory_or_tags(client):
    owner, member, _, group = await _setup(client)
    draft = {
        "name": "Pantry jars", "quantity": 3, "tag_names": ["glass", " GLASS "],
        "cost": "70", "notes": "item note", "hide_cost": True,
        "household_id": group,
    }
    result = await client.post("/api/share-preview", headers=owner, json={"household_id": group, "draft": draft})
    assert result.status_code == 200, result.text
    item = result.json()["items"][0]
    assert (item["id"], item["cost"], item["notes"], item["tags"]) == (None, None, "item note", ["glass"])
    assert (await client.get("/api/items", headers=member)).json()["total"] == 0
    assert (await client.get("/api/tags", headers=owner)).json() == []

    saved = await client.post("/api/items", headers=owner, json=draft)
    assert saved.status_code == 201
    actual = (await client.get(f"/api/items/{saved.json()['id']}", headers=member)).json()
    for key in ("name", "notes", "cost", "quantity"):
        assert actual[key] == item[key]


async def test_bulk_preview_preserves_each_items_default_and_rejects_changed_snapshot(client):
    owner, member, _, group = await _setup(client)
    items = []
    for hide_cost in (False, True):
        created = await client.post("/api/items", headers=owner, json={
            "name": f"Lamp {hide_cost}", "cost": "11", "notes": "Confidential both",
            "hide_cost": hide_cost, "household_id": None,
        })
        items.append(created.json()["id"])
    response = await client.post("/api/share-preview", headers=owner, json={
        "household_id": group, "item_ids": items, "hide_notes": True,
    })
    rows = response.json()["items"]
    assert [(row["cost"], row["notes"]) for row in rows] == [("11.00", None), (None, None)]
    versions = {row["id"]: row["updated_at"] for row in rows}
    assert (await client.patch(f"/api/items/{items[1]}", headers=owner, json={"cost": "34"})).status_code == 200
    stale = await client.patch("/api/items/bulk", headers=owner, json={
        "item_ids": items, "household_id": group, "hide_notes": True, "versions": versions,
    })
    assert stale.status_code == 412 and stale.json()["detail"] == "share_preview_changed"
    assert (await client.get("/api/items", headers=member)).json()["total"] == 0
