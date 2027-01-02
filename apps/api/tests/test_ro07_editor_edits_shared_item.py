"""RO-07：家庭的編輯者可以修改、借出家人分享到家庭的物品；分享設定仍由擁有者決定。"""
from tests.test_household_access import _user


async def _family(client):
    owner, _ = await _user(client, "edit_owner")
    editor, _ = await _user(client, "edit_editor")
    viewer, _ = await _user(client, "edit_viewer")
    outsider, _ = await _user(client, "edit_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "我們家"})).json()["id"]
    for name, role in (("edit_editor", "editor"), ("edit_viewer", "viewer")):
        assert (await client.post(
            f"/api/groups/{group}/members", headers=owner, json={"username": name, "role": role},
        )).status_code == 201
    return owner, editor, viewer, outsider, group


async def _rice(client, owner, group, **extra):
    created = await client.post("/api/items", headers=owner, json={
        "name": "白米 2kg", "quantity": 3, "household_id": group, **extra,
    })
    assert created.status_code == 201, created.text
    return created.json()


async def test_editor_can_fix_name_location_threshold_and_tags(client):
    owner, editor, viewer, outsider, group = await _family(client)
    pantry = (await client.post(
        "/api/locations", headers=owner, json={"name": "食品櫃", "household_id": group},
    )).json()
    rice = await _rice(client, owner, group)
    base = f"/api/items/{rice['id']}"

    seen = (await client.get(base, headers=editor)).json()
    assert seen["can_edit"] is True
    assert (await client.get(base, headers=viewer)).json()["can_edit"] is False
    assert (await client.get(base, headers=owner)).json()["can_edit"] is True

    changed = await client.patch(base, headers=editor, json={
        "name": "白米 5kg", "location_id": pantry["id"], "min_quantity": 2, "tag_names": ["主食"],
    }, )
    assert changed.status_code == 200, changed.text
    body = changed.json()
    assert (body["name"], body["min_quantity"], body["location"]["path"]) == ("白米 5kg", 2, "食品櫃")
    assert [tag["name"] for tag in body["tags"]] == ["主食"]
    assert body["owner_id"] == rice["owner_id"]
    # 標籤建立在物品擁有者名下，擁有者的標籤管理頁看得到。
    assert [tag["name"] for tag in (await client.get("/api/tags/with-counts", headers=owner)).json()] == ["主食"]

    assert (await client.patch(base, headers=viewer, json={"name": "x"})).status_code == 403
    assert (await client.patch(base, headers=outsider, json={"name": "x"})).status_code == 404
    assert (await client.get(base, headers=owner)).json()["name"] == "白米 5kg"


async def test_editor_cannot_change_sharing_or_delete(client):
    owner, editor, _viewer, _outsider, group = await _family(client)
    rice = await _rice(client, owner, group)
    base = f"/api/items/{rice['id']}"

    for body in ({"household_id": None}, {"hide_cost": True}, {"hide_notes": True}):
        denied = await client.patch(base, headers=editor, json=body)
        assert denied.status_code == 403, body
        assert denied.json()["detail"] == {"code": "owner_only_fields", "fields": list(body)}
    # 整張表單原樣送回（分享欄位沒變）可以儲存。
    same = await client.patch(base, headers=editor, json={
        "name": "白米", "household_id": group, "hide_cost": False, "hide_notes": False,
        "warehouse_id": None, "image_id": None,
    })
    assert same.status_code == 200 and same.json()["name"] == "白米"
    assert (await client.delete(base, headers=editor)).status_code == 404
    assert (await client.get(base, headers=owner)).json()["household_id"] == group


async def test_hidden_cost_and_notes_survive_an_editor_save(client):
    owner, editor, _viewer, _outsider, group = await _family(client)
    rice = await _rice(
        client, owner, group, cost="120.00", notes="爸爸買的", hide_cost=True, hide_notes=True,
    )
    base = f"/api/items/{rice['id']}"
    seen = (await client.get(base, headers=editor)).json()
    assert seen["cost"] is None and seen["notes"] is None

    # 編輯者看到的是空值；表單把空值送回來時不得蓋掉擁有者的資料。
    saved = await client.patch(base, headers=editor, json={"name": "白米", "cost": None, "notes": None})
    assert saved.status_code == 200
    assert saved.json()["cost"] is None and saved.json()["notes"] is None
    mine = (await client.get(base, headers=owner)).json()
    assert (mine["name"], mine["cost"], mine["notes"]) == ("白米", "120.00", "爸爸買的")


async def test_editor_save_respects_if_match(client):
    owner, editor, _viewer, _outsider, group = await _family(client)
    rice = await _rice(client, owner, group)
    base = f"/api/items/{rice['id']}"
    renamed = await client.patch(base, headers=owner, json={"name": "蓬萊米"})
    assert renamed.status_code == 200
    stale = await client.patch(
        base, headers={**editor, "If-Match": rice["updated_at"]}, json={"notes": "放上層"},
    )
    assert stale.status_code == 412
    assert stale.json()["detail"]["code"] == "item_modified"
    assert stale.json()["detail"]["current"]["name"] == "蓬萊米"
    fresh = await client.patch(
        base, headers={**editor, "If-Match": renamed.json()["updated_at"]}, json={"notes": "放上層"},
    )
    assert fresh.status_code == 200
    assert (fresh.json()["name"], fresh.json()["notes"]) == ("蓬萊米", "放上層")


async def test_editor_can_lend_and_take_back_a_shared_item(client):
    owner, editor, viewer, outsider, group = await _family(client)
    rice = await _rice(client, owner, group)
    loans = f"/api/items/{rice['id']}/loans"

    lent = await client.post(loans, headers=editor, json={"borrower_label": "隔壁王太太", "quantity": 1})
    assert lent.status_code == 201, lent.text
    assert (await client.post(loans, headers=viewer, json={"borrower_label": "x"})).status_code == 403
    assert (await client.post(loans, headers=outsider, json={"borrower_label": "x"})).status_code == 404
    assert len((await client.get(loans, headers=owner)).json()) == 1

    # 刪除借用紀錄仍只有擁有者可以做。
    assert (await client.delete(f"{loans}/{lent.json()['id']}", headers=editor)).status_code == 404
    returned = await client.post(f"{loans}/{lent.json()['id']}/return", headers=editor)
    assert returned.status_code == 200 and returned.json()["returned_at"] is not None


async def test_private_items_remain_owner_only(client):
    owner, editor, _viewer, _outsider, _group = await _family(client)
    private = (await client.post("/api/items", headers=owner, json={"name": "日記", "household_id": None})).json()
    assert (await client.patch(
        f"/api/items/{private['id']}", headers=editor, json={"name": "x"},
    )).status_code == 404
    assert (await client.post(
        f"/api/items/{private['id']}/loans", headers=editor, json={"borrower_label": "x"},
    )).status_code == 404
