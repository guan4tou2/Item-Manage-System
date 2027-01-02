"""RO-01：同一個家庭的成員看得到（並依角色可修改）家庭共用的位置、分類與標籤。"""
from tests.test_household_access import _user


async def _family(client, prefix="tax"):
    owner, owner_id = await _user(client, f"{prefix}_owner")
    editor, editor_id = await _user(client, f"{prefix}_editor")
    viewer, _ = await _user(client, f"{prefix}_viewer")
    outsider, _ = await _user(client, f"{prefix}_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "我們家"})).json()["id"]
    for name, role in ((f"{prefix}_editor", "editor"), (f"{prefix}_viewer", "viewer")):
        added = await client.post(
            f"/api/groups/{group}/members", headers=owner, json={"username": name, "role": role},
        )
        assert added.status_code == 201, added.text
    return owner, editor, viewer, outsider, group, owner_id, editor_id


async def _kitchen(client, owner, group=None):
    # 私人的樹要明確送 null：家庭的擁有者省略這個欄位時預設共用（test_default_share_new_roots）。
    body = {"name": "廚房", "household_id": group}
    kitchen = await client.post("/api/locations", headers=owner, json=body)
    assert kitchen.status_code == 201, kitchen.text
    fridge = await client.post(
        "/api/locations", headers=owner, json={"name": "冰箱", "parent_id": kitchen.json()["id"]},
    )
    assert fridge.status_code == 201, fridge.text
    return kitchen.json(), fridge.json()


def _names(rows):
    return [row["path"] for row in rows]


async def test_private_tree_stays_private(client):
    owner, editor, viewer, outsider, _group, *_ = await _family(client)
    kitchen, _fridge = await _kitchen(client, owner)
    assert kitchen["household_id"] is None
    for other in (editor, viewer, outsider):
        assert (await client.get("/api/locations", headers=other)).json() == []
        assert (await client.get(f"/api/locations/{kitchen['id']}/path", headers=other)).status_code == 404
        assert (await client.post("/api/items", headers=editor, json={
            "name": "x", "location_id": kitchen["id"],
        })).status_code == 422


async def test_shared_tree_is_visible_to_members_only(client):
    owner, editor, viewer, outsider, group, owner_id, _ = await _family(client)
    kitchen, fridge = await _kitchen(client, owner, group)
    assert kitchen["household_id"] == group and fridge["household_id"] == group

    for member in (owner, editor, viewer):
        rows = (await client.get("/api/locations", headers=member)).json()
        assert _names(rows) == ["廚房", "廚房 / 冰箱"]
        assert {row["owner_id"] for row in rows} == {owner_id}
        tree = (await client.get("/api/locations/tree", headers=member)).json()
        assert [node["name"] for node in tree] == ["廚房"]
        assert [child["name"] for child in tree[0]["children"]] == ["冰箱"]
    editable = {
        "owner": (await client.get("/api/locations", headers=owner)).json()[0]["can_edit"],
        "editor": (await client.get("/api/locations", headers=editor)).json()[0]["can_edit"],
        "viewer": (await client.get("/api/locations", headers=viewer)).json()[0]["can_edit"],
    }
    assert editable == {"owner": True, "editor": True, "viewer": False}
    assert (await client.get("/api/locations", headers=outsider)).json() == []
    assert (await client.get(f"/api/locations/{fridge['id']}/path", headers=outsider)).status_code == 404
    assert (await client.patch(
        f"/api/locations/{fridge['id']}", headers=outsider, json={"name": "x"},
    )).status_code == 404


async def test_editor_extends_the_family_tree_instead_of_a_parallel_one(client):
    owner, editor, _viewer, _outsider, group, owner_id, _ = await _family(client)
    kitchen, fridge = await _kitchen(client, owner, group)

    chill = await client.post(
        "/api/locations", headers=editor, json={"name": "冷藏室", "parent_id": fridge["id"]},
    )
    assert chill.status_code == 201, chill.text
    # 子位置屬於這棵樹：擁有者與共用範圍跟著父位置，不是建立者的私人位置。
    assert chill.json()["owner_id"] == owner_id and chill.json()["household_id"] == group
    assert chill.json()["path"] == "廚房 / 冰箱 / 冷藏室"

    renamed = await client.patch(
        f"/api/locations/{chill.json()['id']}", headers=editor, json={"name": "冷藏"},
    )
    assert renamed.status_code == 200 and renamed.json()["name"] == "冷藏"
    assert _names((await client.get("/api/locations", headers=owner)).json()) == [
        "廚房", "廚房 / 冰箱", "廚房 / 冰箱 / 冷藏",
    ]

    # 家裡已經有「廚房」：同一個家庭不能再有一個同名的根位置。
    duplicate = await client.post(
        "/api/locations", headers=editor, json={"name": "廚房", "household_id": group},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "duplicate_name"

    # 編輯者不能改變共用範圍，也不能把家庭的樹搬到自己的樹下。
    assert (await client.patch(
        f"/api/locations/{kitchen['id']}", headers=editor, json={"household_id": None},
    )).status_code == 403
    mine = (await client.post("/api/locations", headers=editor, json={"name": "我的房間"})).json()
    moved = await client.patch(
        f"/api/locations/{fridge['id']}", headers=editor, json={"parent_id": mine["id"]},
    )
    assert moved.status_code == 422 and moved.json()["detail"]["code"] == "cross_tree_move"

    gone = await client.delete(f"/api/locations/{chill.json()['id']}", headers=editor)
    assert gone.status_code == 204


async def test_member_items_use_family_locations_and_filters_see_them(client):
    owner, editor, viewer, _outsider, group, *_ = await _family(client)
    kitchen, fridge = await _kitchen(client, owner, group)

    rice = await client.post("/api/items", headers=owner, json={
        "name": "白米", "household_id": group, "location_id": kitchen["id"],
    })
    milk = await client.post("/api/items", headers=editor, json={
        "name": "鮮奶", "household_id": group, "location_id": fridge["id"], "tag_names": ["冷藏"],
    })
    assert rice.status_code == 201 and milk.status_code == 201, milk.text
    assert milk.json()["location"]["path"] == "廚房 / 冰箱"

    # 「位置＝廚房」對每個成員都包含另一位家人放在冰箱裡的物品。
    for member in (owner, editor, viewer):
        listed = await client.get("/api/items", headers=member, params={"location_id": kitchen["id"]})
        assert sorted(row["name"] for row in listed.json()["items"]) == ["白米", "鮮奶"]
        exact = await client.get("/api/items", headers=member, params={
            "location_id": fridge["id"], "location_scope": "exact",
        })
        assert [row["name"] for row in exact.json()["items"]] == ["鮮奶"]
        tree = (await client.get("/api/locations/tree", headers=member)).json()
        assert (tree[0]["item_count"], tree[0]["children"][0]["item_count"]) == (1, 1)

    # 位置裡還有家人的物品時不能刪除，也不能收回共用。
    blocked = await client.delete(f"/api/locations/{fridge['id']}", headers=owner)
    assert blocked.status_code == 409 and blocked.json()["detail"]["code"] == "has_items"
    unshare = await client.patch(
        f"/api/locations/{kitchen['id']}", headers=owner, json={"household_id": None},
    )
    assert unshare.status_code == 409
    assert unshare.json()["detail"] == {"code": "in_use_by_members", "items": 1}


async def test_owner_shares_an_existing_tree_and_takes_it_back(client):
    owner, editor, _viewer, _outsider, group, *_ = await _family(client)
    kitchen, fridge = await _kitchen(client, owner)
    assert (await client.get("/api/locations", headers=editor)).json() == []

    # 只能在根位置改、套用到整棵樹。
    not_root = await client.patch(
        f"/api/locations/{fridge['id']}", headers=owner, json={"household_id": group},
    )
    assert not_root.status_code == 422 and not_root.json()["detail"]["code"] == "not_root"
    shared = await client.patch(
        f"/api/locations/{kitchen['id']}", headers=owner, json={"household_id": group},
    )
    assert shared.status_code == 200 and shared.json()["household_id"] == group
    rows = (await client.get("/api/locations", headers=editor)).json()
    assert _names(rows) == ["廚房", "廚房 / 冰箱"]
    assert {row["household_id"] for row in rows} == {group}

    back = await client.patch(
        f"/api/locations/{kitchen['id']}", headers=owner, json={"household_id": None},
    )
    assert back.status_code == 200
    assert (await client.get("/api/locations", headers=editor)).json() == []


async def test_cannot_share_with_a_household_one_does_not_belong_to(client):
    owner, _editor, viewer, outsider, group, *_ = await _family(client)
    denied = await client.post(
        "/api/locations", headers=outsider, json={"name": "倉庫", "household_id": group},
    )
    assert denied.status_code == 404
    denied = await client.post(
        "/api/categories", headers=outsider, json={"name": "雜物", "household_id": group},
    )
    assert denied.status_code == 404
    # 檢視者是全站唯讀。
    assert (await client.post(
        "/api/locations", headers=viewer, json={"name": "倉庫", "household_id": group},
    )).status_code == 403
    kitchen, _ = await _kitchen(client, owner, group)
    assert (await client.post(
        "/api/locations", headers=viewer, json={"name": "櫃子", "parent_id": kitchen["id"]},
    )).status_code == 403


async def test_shared_categories_follow_the_same_rules(client):
    owner, editor, viewer, outsider, group, owner_id, _ = await _family(client)
    food = (await client.post(
        "/api/categories", headers=owner, json={"name": "食品", "household_id": group},
    )).json()
    private = (await client.post("/api/categories", headers=owner, json={"name": "私人收藏", "household_id": None})).json()
    assert food["household_id"] == group and private["household_id"] is None

    for member in (editor, viewer):
        tree = (await client.get("/api/categories", headers=member)).json()
        assert [node["name"] for node in tree] == ["食品"]
    assert (await client.get("/api/categories", headers=outsider)).json() == []
    assert (await client.get("/api/categories", headers=viewer)).json()[0]["can_edit"] is False

    dairy = await client.post(
        "/api/categories", headers=editor, json={"name": "乳製品", "parent_id": food["id"]},
    )
    assert dairy.status_code == 201, dairy.text
    assert dairy.json()["owner_id"] == owner_id and dairy.json()["household_id"] == group
    renamed = await client.patch(
        f"/api/categories/{dairy.json()['id']}", headers=editor, json={"name": "乳品"},
    )
    assert renamed.status_code == 200 and renamed.json()["name"] == "乳品"
    assert (await client.patch(
        f"/api/categories/{food['id']}", headers=editor, json={"household_id": None},
    )).status_code == 403
    assert (await client.patch(
        f"/api/categories/{private['id']}", headers=editor, json={"name": "x"},
    )).status_code == 404

    item = await client.post("/api/items", headers=editor, json={
        "name": "優格", "household_id": group, "category_id": dairy.json()["id"],
    })
    assert item.status_code == 201, item.text
    listed = await client.get("/api/items", headers=owner, params={"category_id": dairy.json()["id"]})
    assert [row["name"] for row in listed.json()["items"]] == ["優格"]
    assert (await client.post("/api/items", headers=editor, json={
        "name": "郵票", "category_id": private["id"],
    })).status_code == 422
    duplicate = await client.post(
        "/api/categories", headers=editor, json={"name": "食品", "household_id": group},
    )
    assert duplicate.status_code == 409


async def test_family_tags_appear_in_pickers_and_filter_by_name(client):
    owner, editor, viewer, outsider, group, *_ = await _family(client)
    await client.post("/api/items", headers=owner, json={
        "name": "鮮奶", "household_id": group, "tag_names": ["冷藏"],
    })
    await client.post("/api/items", headers=owner, json={"name": "日記", "tag_names": ["私人"], "household_id": None})
    await client.post("/api/items", headers=editor, json={
        "name": "優格", "household_id": group, "tag_names": ["冷藏"],
    })

    editor_tags = (await client.get("/api/tags", headers=editor)).json()
    assert [tag["name"] for tag in editor_tags] == ["冷藏"]
    viewer_tags = (await client.get("/api/tags", headers=viewer)).json()
    assert [tag["name"] for tag in viewer_tags] == ["冷藏"]
    assert (await client.get("/api/tags", headers=outsider)).json() == []
    assert [tag["name"] for tag in (await client.get("/api/tags", headers=owner)).json()] == ["冷藏", "私人"]

    # 各人的「冷藏」是不同的列；以任何一個 id 篩選都會找到兩件共享物品。
    for member, tags in ((editor, editor_tags), (viewer, viewer_tags)):
        listed = await client.get("/api/items", headers=member, params={"tag_ids": tags[0]["id"]})
        assert sorted(row["name"] for row in listed.json()["items"]) == ["優格", "鮮奶"]


async def test_leaving_or_dissolving_the_household_returns_trees_to_private(client):
    owner, editor, _viewer, _outsider, group, _owner_id, editor_id = await _family(client)
    await _kitchen(client, owner, group)
    garage = await client.post(
        "/api/locations", headers=editor, json={"name": "車庫", "household_id": group},
    )
    assert garage.status_code == 201
    assert "車庫" in _names((await client.get("/api/locations", headers=owner)).json())

    left = await client.delete(f"/api/groups/{group}/members/{editor_id}", headers=editor)
    assert left.status_code == 204
    assert _names((await client.get("/api/locations", headers=editor)).json()) == ["車庫"]
    assert "車庫" not in _names((await client.get("/api/locations", headers=owner)).json())

    assert (await client.delete(f"/api/groups/{group}", headers=owner)).status_code == 204
    rows = (await client.get("/api/locations", headers=owner)).json()
    assert _names(rows) == ["廚房", "廚房 / 冰箱"]
    assert {row["household_id"] for row in rows} == {None}


async def test_setup_wizard_reuses_the_family_tree_for_an_invited_member(client):
    owner, editor, _viewer, _outsider, _group, *_ = await _family(client, "wiz")
    body = {"template": "compact", "language": "zh-TW", "locations": True, "categories": True,
            "household_name": "新家"}
    applied = await client.post("/api/welcome/setup", headers=owner, json={**body, "confirm": True})
    assert applied.status_code == 200, applied.text
    household = applied.json()["household_id"]
    rows = (await client.get("/api/locations", headers=owner)).json()
    assert rows and {row["household_id"] for row in rows} == {household}
    cats = (await client.get("/api/categories", headers=owner)).json()
    assert cats and {node["household_id"] for node in cats} == {household}

    added = await client.post(
        f"/api/groups/{household}/members", headers=owner,
        json={"username": "wiz_editor", "role": "editor"},
    )
    assert added.status_code == 201
    before = len((await client.get("/api/locations", headers=editor)).json())
    assert before == len(rows)
    member_body = {k: v for k, v in body.items() if k != "household_name"}
    preview = await client.post("/api/welcome/setup/preview", headers=editor, json=member_body)
    assert preview.status_code == 200, preview.text
    assert all(line["exists"] for line in preview.json()["lines"])
    again = await client.post("/api/welcome/setup", headers=editor, json={**member_body, "confirm": True})
    assert again.status_code == 200 and again.json()["created"] == 0
    assert len((await client.get("/api/locations", headers=editor)).json()) == before


async def test_single_user_setup_is_unchanged(client):
    solo, solo_id = await _user(client, "solo_user")
    kitchen, fridge = await _kitchen(client, solo)
    assert kitchen["household_id"] is None and kitchen["owner_id"] == solo_id and kitchen["can_edit"]
    item = await client.post("/api/items", headers=solo, json={"name": "鹽", "location_id": fridge["id"]})
    assert item.status_code == 201
    listed = await client.get("/api/items", headers=solo, params={"location_id": kitchen["id"]})
    assert listed.json()["total"] == 1
    assert (await client.delete(f"/api/locations/{kitchen['id']}", headers=solo)).status_code == 409


async def test_tag_filter_does_not_reveal_other_households_tag_names(client):
    """安全複查 3：拿別人的標籤 id 來篩選，不能靠「我那件同名物品有沒有出現」猜出名稱。"""
    owner, editor, _viewer, outsider, group, *_ = await _family(client, "tagleak")
    await client.post("/api/items", headers=outsider, json={"name": "帳本", "tag_names": ["機密"]})
    (secret,) = (await client.get("/api/tags", headers=outsider)).json()
    await client.post("/api/items", headers=owner, json={
        "name": "我的東西", "tag_names": ["機密", "冷藏"], "household_id": None,
    })

    leaked = await client.get("/api/items", headers=owner, params={"tag_ids": secret["id"]})
    assert leaked.status_code == 200 and leaked.json()["items"] == []
    # 自己的標籤、家人共享物品上的標籤照常可用。
    mine = {tag["name"]: tag["id"] for tag in (await client.get("/api/tags", headers=owner)).json()}
    own = await client.get("/api/items", headers=owner, params={"tag_ids": mine["機密"]})
    assert [row["name"] for row in own.json()["items"]] == ["我的東西"]
    await client.post("/api/items", headers=editor, json={
        "name": "優格", "household_id": group, "tag_names": ["冷藏"],
    })
    editor_tag = next(
        tag["id"] for tag in (await client.get("/api/tags", headers=editor)).json() if tag["name"] == "冷藏"
    )
    assert editor_tag != mine["冷藏"]
    shared = await client.get("/api/items", headers=owner, params={"tag_ids": editor_tag})
    assert sorted(row["name"] for row in shared.json()["items"]) == ["優格", "我的東西"]
    # 編輯者看不到擁有者的私人物品，所以擁有者私人標籤的 id 對他沒有作用。
    private_only = await client.get("/api/items", headers=editor, params={"tag_ids": mine["機密"]})
    assert private_only.json()["items"] == []


async def _private_item_in(client, headers, location_id=None, category_id=None, name="私人物品"):
    body = {"name": name, "household_id": None} | ({"location_id": location_id} if location_id else {}) | (
        {"category_id": category_id} if category_id else {}
    )
    created = await client.post("/api/items", headers=headers, json=body)
    assert created.status_code == 201, created.text
    return created.json()


async def test_removed_member_no_longer_holds_or_sees_the_shared_tree(client):
    """安全複查 2：被移除的成員不能用自己的私人物品卡住擁有者的樹，也不再看到它的名稱。"""
    owner, editor, _viewer, _outsider, group, _owner_id, editor_id = await _family(client, "hold")
    kitchen, _fridge = await _kitchen(client, owner, group)
    food = (await client.post(
        "/api/categories", headers=owner, json={"name": "食品", "household_id": group},
    )).json()
    item = await _private_item_in(client, editor, kitchen["id"], food["id"])
    assert item["location"]["path"] == "廚房" and item["category"]["name"] == "食品"

    # 還是成員的時候，擁有者不能收回（他的物品真的在用）。
    held = await client.patch(f"/api/locations/{kitchen['id']}", headers=owner, json={"household_id": None})
    assert held.status_code == 409 and held.json()["detail"]["code"] == "in_use_by_members"

    removed = await client.delete(f"/api/groups/{group}/members/{editor_id}", headers=owner)
    assert removed.status_code == 204
    after = (await client.get(f"/api/items/{item['id']}", headers=editor)).json()
    assert after["location"] is None and after["category"] is None

    renamed = await client.patch(f"/api/locations/{kitchen['id']}", headers=owner, json={"name": "秘密基地"})
    assert renamed.status_code == 200
    assert "秘密基地" not in (await client.get(f"/api/items/{item['id']}", headers=editor)).text
    assert (await client.get("/api/items", headers=editor, params={"location_id": kitchen["id"]})).json()["total"] == 0

    for path in (f"/api/locations/{kitchen['id']}", f"/api/categories/{food['id']}"):
        unshared = await client.patch(path, headers=owner, json={"household_id": None})
        assert unshared.status_code == 200, unshared.text


async def test_leaving_member_takes_their_tree_and_others_items_are_detached(client):
    owner, editor, _viewer, _outsider, group, _owner_id, editor_id = await _family(client, "hold2")
    garage = (await client.post(
        "/api/locations", headers=editor, json={"name": "車庫", "household_id": group},
    )).json()
    item = await _private_item_in(client, owner, garage["id"], name="腳踏車")
    assert item["location"]["path"] == "車庫"

    assert (await client.delete(f"/api/groups/{group}/members/{editor_id}", headers=editor)).status_code == 204
    assert (await client.get(f"/api/items/{item['id']}", headers=owner)).json()["location"] is None
    # 離開的人可以刪掉自己收回的空位置。
    assert (await client.delete(f"/api/locations/{garage['id']}", headers=editor)).status_code == 204


async def test_dissolving_the_household_detaches_members_items(client):
    owner, editor, _viewer, _outsider, group, *_ = await _family(client, "hold3")
    kitchen, fridge = await _kitchen(client, owner, group)
    theirs = await _private_item_in(client, editor, fridge["id"])
    mine = await _private_item_in(client, owner, fridge["id"], name="我的")

    assert (await client.delete(f"/api/groups/{group}", headers=owner)).status_code == 204
    assert (await client.get(f"/api/items/{theirs['id']}", headers=editor)).json()["location"] is None
    assert (await client.get(f"/api/items/{mine['id']}", headers=owner)).json()["location"]["path"] == "廚房 / 冰箱"
    blocked = await client.delete(f"/api/locations/{fridge['id']}", headers=owner)
    assert blocked.status_code == 409 and blocked.json()["detail"]["items"] == 1  # 只剩擁有者自己的那一件


async def test_expired_membership_is_cleaned_up_by_the_guard_and_the_daily_job(client, db_session):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import update

    from app.models.group import GroupMember
    from app.services import expiry_scan

    owner, editor, _viewer, _outsider, group, _owner_id, editor_id = await _family(client, "hold4")
    kitchen, fridge = await _kitchen(client, owner, group)
    in_fridge = await _private_item_in(client, editor, fridge["id"])
    in_kitchen = await _private_item_in(client, editor, kitchen["id"], name="另一件")
    await db_session.execute(update(GroupMember).where(GroupMember.user_id == editor_id).values(
        expires_at=datetime.now(UTC) - timedelta(hours=1),
    ))
    await db_session.commit()

    # 期限到了沒有事件；擁有者要刪除時，失效的連結不算數。
    assert (await client.delete(f"/api/locations/{fridge['id']}", headers=owner)).status_code == 204
    assert (await client.get(f"/api/items/{in_fridge['id']}", headers=editor)).json()["location"] is None

    # 每日排程也會收尾。
    await db_session.execute(update(GroupMember).where(GroupMember.user_id == editor_id).values(expires_at=None))
    await db_session.commit()
    again = await _private_item_in(client, editor, kitchen["id"], name="第三件")
    await db_session.execute(update(GroupMember).where(GroupMember.user_id == editor_id).values(
        expires_at=datetime.now(UTC) - timedelta(hours=1),
    ))
    await db_session.commit()
    await expiry_scan.scan(db_session)
    for item in (in_kitchen, again):
        assert (await client.get(f"/api/items/{item['id']}", headers=editor)).json()["location"] is None


async def test_shared_category_delete_is_guarded(client):
    """安全複查 5：編輯者不能把還在用的共用分類刪掉，也不能刪整棵共用的樹。"""
    owner, editor, _viewer, _outsider, group, *_ = await _family(client, "catdel")
    admin, _ = await _user(client, "catdel_admin")
    await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "catdel_admin", "role": "admin"},
    )
    food = (await client.post(
        "/api/categories", headers=owner, json={"name": "食品", "household_id": group},
    )).json()
    dairy = (await client.post(
        "/api/categories", headers=owner, json={"name": "乳製品", "parent_id": food["id"]},
    )).json()
    private_item = await _private_item_in(client, owner, category_id=dairy["id"], name="擁有者的私人物品")

    # 子分類：擁有者的私人物品還在用。編輯者看不到那件物品，數量回報 0，但刪除被擋下。
    blocked = await client.delete(f"/api/categories/{dairy['id']}", headers=editor)
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == {"code": "has_items", "items": 0, "children": 0}
    assert (await client.delete(f"/api/categories/{dairy['id']}", headers=owner)).json()["detail"]["items"] == 1
    still = (await client.get(f"/api/items/{private_item['id']}", headers=owner)).json()
    assert still["category"]["name"] == "乳製品"

    # 根分類：有子分類 → 409；編輯者連空的共用根分類也不能刪。
    assert (await client.delete(f"/api/categories/{food['id']}", headers=editor)).status_code == 403
    has_children = await client.delete(f"/api/categories/{food['id']}", headers=owner)
    assert has_children.status_code == 409 and has_children.json()["detail"]["code"] == "has_children"

    await client.patch(f"/api/items/{private_item['id']}", headers=owner, json={"category_id": None})
    assert (await client.delete(f"/api/categories/{dairy['id']}", headers=editor)).status_code == 204
    denied = await client.delete(f"/api/categories/{food['id']}", headers=editor)
    assert denied.status_code == 403 and denied.json()["detail"] == {"code": "owner_or_admin_only"}
    assert (await client.delete(f"/api/categories/{food['id']}", headers=admin)).status_code == 204
    assert (await client.get("/api/categories", headers=owner)).json() == []


async def test_private_category_delete_is_unchanged(client):
    solo, _ = await _user(client, "catdel_solo")
    parent = (await client.post("/api/categories", headers=solo, json={"name": "工具"})).json()
    child = (await client.post(
        "/api/categories", headers=solo, json={"name": "手工具", "parent_id": parent["id"]},
    )).json()
    item = await _private_item_in(client, solo, category_id=parent["id"])
    assert (await client.delete(f"/api/categories/{parent['id']}", headers=solo)).status_code == 204
    assert (await client.get(f"/api/items/{item['id']}", headers=solo)).json()["category"] is None
    assert [node["id"] for node in (await client.get("/api/categories", headers=solo)).json()] == [child["id"]]


async def test_renaming_a_shared_root_does_not_probe_the_owners_private_names(client):
    """安全複查 6：成員改共用根節點的名稱，不會因為擁有者有同名的「私人」根節點而被拒絕。"""
    owner, editor, _viewer, _outsider, group, *_ = await _family(client, "probe")
    for kind in ("locations", "categories"):
        base = f"/api/{kind}"
        secret = await client.post(base, headers=owner, json={"name": "保險箱", "household_id": None})
        shared = await client.post(base, headers=owner, json={"name": "客廳", "household_id": group})
        other = await client.post(base, headers=owner, json={"name": "書房", "household_id": group})
        assert secret.status_code == shared.status_code == other.status_code == 201

        guess = await client.patch(f"{base}/{shared.json()['id']}", headers=editor, json={"name": "保險箱"})
        assert guess.status_code == 200, (kind, guess.text)
        miss = await client.patch(f"{base}/{shared.json()['id']}", headers=editor, json={"name": "沒有這個"})
        assert miss.status_code == 200
        # 新增共用的根節點也一樣：成員看不到的名稱不會擋下他。
        created = await client.post(base, headers=editor, json={"name": "保險箱", "household_id": group})
        assert created.status_code == 201, (kind, created.text)

        # 看得到的範圍內仍然不能重複：同一個家庭的根、自己的私人根。
        dup = await client.patch(f"{base}/{shared.json()['id']}", headers=editor, json={"name": "書房"})
        assert dup.status_code == 409 and dup.json()["detail"]["code"] == "duplicate_name"
        again = await client.post(base, headers=owner, json={"name": "保險箱", "household_id": None})
        assert again.status_code == 409, (kind, again.text)

        # 擁有者把共用的「書房」收回私人範圍沒問題；收回與私人根同名的會被擋下（他自己看得到）。
        private = await client.post(base, headers=owner, json={"name": "閣樓", "household_id": None})
        assert private.status_code == 201
        moved = await client.patch(f"{base}/{shared.json()['id']}", headers=owner, json={"name": "閣樓"})
        assert moved.status_code == 200, (kind, moved.text)
        clash = await client.patch(f"{base}/{shared.json()['id']}", headers=owner, json={"household_id": None})
        assert clash.status_code == 409 and clash.json()["detail"]["code"] == "duplicate_name"
        fine = await client.patch(f"{base}/{other.json()['id']}", headers=owner, json={"household_id": None})
        assert fine.status_code == 200


async def test_dissolving_keeps_both_roots_when_names_collide(client):
    owner, _editor, _viewer, _outsider, group, *_ = await _family(client, "probe2")
    private = (await client.post(
        "/api/locations", headers=owner, json={"name": "倉庫", "household_id": None},
    )).json()
    shared = (await client.post(
        "/api/locations", headers=owner, json={"name": "倉庫", "household_id": group},
    )).json()
    shelf = (await client.post(
        "/api/locations", headers=owner, json={"name": "層架", "parent_id": shared["id"]},
    )).json()
    assert (await client.delete(f"/api/groups/{group}", headers=owner)).status_code == 204
    rows = {row["id"]: row for row in (await client.get("/api/locations", headers=owner)).json()}
    assert rows[private["id"]]["path"] == "倉庫"
    assert rows[shared["id"]]["path"] == "倉庫 (2)" and rows[shared["id"]]["household_id"] is None
    assert rows[shelf["id"]]["path"] == "倉庫 (2) / 層架" and rows[shelf["id"]]["household_id"] is None
