"""N-02：取代還原後名稱與備份完全相同；家人的物品與家人擁有的樹不受影響。"""
import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, insert, select, text, update

from app.db.base import Base
from app.models.item import Item
from app.models.location import Location
from app.models.tag import Tag, item_tags
from app.services import backup_import_service
from tests.test_household_access import _user


@pytest.fixture(autouse=True)
async def _foreign_keys(test_engine):
    """記憶體資料庫只有一條連線：打開外鍵檢查，cascade 與 RESTRICT 才和正式環境一樣。"""
    async with test_engine.connect() as connection:
        await connection.execute(text("PRAGMA foreign_keys=ON"))
        await connection.commit()
    async with test_engine.connect() as connection:
        assert (await connection.execute(text("PRAGMA foreign_keys"))).scalar() == 1


async def _export(client, headers):
    response = await client.get("/api/backup/export", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def _restore(client, headers, doc, *, dry_run=False, status=200):
    response = await client.post(
        "/api/backup/import", headers=headers,
        files={"file": ("backup.json", json.dumps(doc).encode(), "application/json")},
        data={"mode": "replace", "dry_run": str(dry_run).lower(), "confirm": "REPLACE"},
    )
    assert response.status_code == status, response.text
    return response.json()


async def _post(client, headers, path, **body):
    response = await client.post(f"/api/{path}", headers=headers, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def _family(client, prefix):
    owner, _ = await _user(client, f"{prefix}_owner")
    member, _ = await _user(client, f"{prefix}_member")
    group = (await _post(client, owner, "groups", name="我們家"))["id"]
    await _post(client, owner, f"groups/{group}/members", username=f"{prefix}_member", role="editor")
    return owner, member, group


def _names(doc):
    paths = {row["id"]: row for row in doc["locations"]}

    def path(row):
        parent = paths.get(row["parent_id"])
        return (f"{path(parent)} / " if parent else "") + row["name"]

    return {
        "locations": sorted(path(row) for row in doc["locations"]),
        "categories": sorted(row["name"] for row in doc["categories"]),
        "tags": sorted(row["name"] for row in doc["tags"]),
        "warehouses": sorted(row["name"] for row in doc["warehouses"]),
        "item_types": sorted(row["name"] for row in doc["item_types"]),
        "custom_fields": sorted(row["name"] for row in doc["custom_fields"]),
        "item_templates": sorted(row["name"] for row in doc["item_templates"]),
        "lists": sorted(row["title"] for row in doc["lists"]),
        "items": sorted(row["name"] for row in doc["items"]),
        "groups": sorted(row["name"] for row in doc["groups_owned"]),
    }


def _entity(body, entity):
    return next(row for row in body["entities"] if row["entity"] == entity)


async def _paths(client, headers):
    return [row["path"] for row in (await client.get("/api/locations", headers=headers)).json()]


async def test_replace_restores_exactly_the_names_in_the_backup(client):
    user, _ = await _user(client, "n02_solo")
    kitchen = await _post(client, user, "locations", name="廚房")
    await _post(client, user, "locations", name="冰箱", parent_id=kitchen["id"])
    await _post(client, user, "locations", name="客廳")
    food = await _post(client, user, "categories", name="食品")
    await _post(client, user, "categories", name="飲料", parent_id=food["id"])
    warehouse = await _post(client, user, "warehouses", name="地下室")
    await _post(client, user, "item-types", name="家電")
    await _post(client, user, "custom-fields", name="顏色", field_type="text")
    await _post(client, user, "item-templates", name="範本", payload={})
    await _post(client, user, "lists", kind="generic", title="週末")
    await _post(
        client, user, "items", name="鮮奶", location_id=kitchen["id"], category_id=food["id"],
        warehouse_id=warehouse["id"], tag_names=["早餐"],
    )
    backup = await _export(client, user)
    await _post(client, user, "locations", name="備份之後才加的")

    preview = await _restore(client, user, backup, dry_run=True)
    assert all(row["renamed"] == 0 for row in preview["entities"])
    # 連續還原兩次也一樣：名稱不會越長越長。
    for _ in range(2):
        body = await _restore(client, user, backup)
        assert body["status"] == "ok" and all(row["renamed"] == 0 for row in body["entities"])
        restored = await _export(client, user)
        assert _names(restored) == _names(backup)
    (item,) = (await client.get("/api/items", headers=user)).json()["items"]
    assert item["location"]["path"] == "廚房" and item["category"]["name"] == "食品"


async def test_shared_tree_is_updated_in_place_under_the_familys_items(client):
    owner, member, group = await _family(client, "n02_shared")
    kitchen = await _post(client, owner, "locations", name="廚房", household_id=group)
    fridge = await _post(client, owner, "locations", name="冰箱", parent_id=kitchen["id"])
    await _post(client, owner, "locations", name="上層", parent_id=fridge["id"])
    living = await _post(client, owner, "locations", name="客廳", household_id=group)
    food = await _post(client, owner, "categories", name="食品", household_id=group)
    study = await _post(client, member, "locations", name="妹妹的書房", household_id=group)
    await _post(client, owner, "items", name="電視", location_id=living["id"], household_id=group)
    await _post(client, owner, "items", name="借放的書", location_id=study["id"])
    backup = await _export(client, owner)

    # 備份之後：家人把東西放進共用的樹，也多了一個備份裡沒有的位置。
    milk = await _post(
        client, member, "items", name="妹妹的牛奶", location_id=fridge["id"], category_id=food["id"],
        household_id=group, tag_names=["早餐"],
    )
    toys = await _post(client, owner, "locations", name="玩具角", parent_id=living["id"])
    car = await _post(client, member, "items", name="遙控車", location_id=toys["id"], household_id=group)
    await _post(client, owner, "locations", name="空的新位置", household_id=group)
    await client.delete(f"/api/items/{car['id']}", headers=member)  # 在回收站裡也還算他的
    member_before = await _export(client, member)

    preview = await _restore(client, owner, backup, dry_run=True)
    body = await _restore(client, owner, backup)
    assert body["status"] == "ok", body
    assert preview["entities"] == body["entities"] and preview["warnings"] == body["warnings"]
    locations = _entity(body, "locations")
    assert (locations["created"], locations["reused"], locations["renamed"]) == (0, 4, 0)
    assert any("玩具角" in warning and "客廳 / 玩具角" in warning for warning in body["warnings"])

    # 名稱與備份相同，只多了一個家人還在用的位置；沒有「 (2)」，也沒有留下空的新位置。
    after = await _export(client, owner)
    expected = _names(backup)
    expected["locations"] = sorted([*expected["locations"], "客廳 / 玩具角"])
    assert _names(after) == expected
    for headers in (owner, member):
        assert sorted(await _paths(client, headers)) == sorted([*expected["locations"], "妹妹的書房"])

    # 家人的資料一筆都沒變，物品還在原來的位置與分類。
    member_after = await _export(client, member)
    for volatile in ("exported_at",):
        member_before.pop(volatile), member_after.pop(volatile)
    assert member_after == member_before
    moved = (await client.get(f"/api/items/{milk['id']}", headers=member)).json()
    assert moved["location"]["id"] == fridge["id"] and moved["location"]["path"] == "廚房 / 冰箱"
    assert moved["category"]["id"] == food["id"]
    tree = (await client.get("/api/locations", headers=member)).json()
    assert {row["household_id"] for row in tree} == {group}


async def test_household_with_other_members_survives_with_its_shared_data(client, db_session):
    owner, member, group = await _family(client, "n02_group")
    stocktake = await _post(client, owner, "stocktakes", name="年末盤點", household_id=group)
    theirs = await _post(client, member, "stocktakes", name="妹妹的盤點", household_id=group)
    shopping = await client.post(
        "/api/shopping", headers=member, json={"item_name": "醬油", "quantity": 1, "household_id": group,
                                                   "request_id": str(uuid4())},
    )
    backup = await _export(client, owner)
    counts = {}
    for table in ("groups", "group_members", "shopping_entries", "shopping_events", "stocktakes"):
        counts[table] = await db_session.scalar(
            select(func.count()).select_from(Base.metadata.tables[table])
        )
    await db_session.rollback()
    assert shopping.status_code in (200, 201), shopping.text
    assert counts["shopping_entries"] == 1 and counts["group_members"] >= 1

    # 留下來的家庭盤點不算進「現有」，預覽才不會顯示成 1 → 0；沒有成員的家庭會清掉，照實算。
    alone = await _post(client, owner, "groups", name="空的家庭")
    await _post(client, owner, "stocktakes", name="會清掉的盤點", household_id=alone["id"])
    preview = await _restore(client, owner, backup, dry_run=True)
    assert _entity(preview, "stocktakes")["existing"] == 1

    body = await _restore(client, owner, backup)
    assert body["status"] == "ok"
    groups = _entity(body, "groups_owned")
    assert (groups["created"], groups["reused"]) == (0, 1)
    for table, expected in counts.items():
        actual = await db_session.scalar(select(func.count()).select_from(Base.metadata.tables[table]))
        assert actual == expected, table
    seen = {row["id"] for row in (await client.get("/api/stocktakes", headers=member)).json()}
    assert seen == {stocktake["id"], theirs["id"]}


async def test_members_replace_leaves_the_owners_tree_alone(client):
    owner, member, group = await _family(client, "n02_editor")
    kitchen = await _post(client, owner, "locations", name="廚房", household_id=group)
    await _post(client, owner, "items", name="電鍋", location_id=kitchen["id"], household_id=group)
    await _post(client, member, "items", name="我的杯子", location_id=kitchen["id"], household_id=group)
    await _post(client, member, "locations", name="廚房", household_id=None)
    backup = await _export(client, member)
    owner_before = await _export(client, owner)
    owner_before.pop("exported_at")

    body = await _restore(client, member, backup)
    assert body["status"] == "ok" and _entity(body, "locations")["renamed"] == 0
    owner_after = await _export(client, owner)
    owner_after.pop("exported_at")
    assert owner_after == owner_before
    assert _names(await _export(client, member)) == _names(backup)
    assert await _paths(client, owner) == ["廚房"]


async def test_private_root_is_not_merged_into_the_shared_root_of_the_same_name(client, db_session):
    owner, member, group = await _family(client, "n02_twins")
    shared = await _post(client, owner, "locations", name="書房", household_id=group)
    private = await _post(client, owner, "locations", name="書房", household_id=None)
    await _post(client, owner, "locations", name="保險箱", parent_id=private["id"])
    book = await _post(client, member, "items", name="書", location_id=shared["id"], household_id=group)
    backup = await _export(client, owner)

    only_private = {**backup, "locations": [row for row in backup["locations"] if row["id"] != shared["id"]]}
    for doc in (only_private, backup):
        await _restore(client, owner, doc)
        assert _names(await _export(client, owner))["locations"] == ["書房", "書房", "書房 / 保險箱"]
        # 保險箱仍然只有擁有者看得到。
        assert await _paths(client, member) == ["書房"]
        assert (await client.get(f"/api/items/{book['id']}", headers=member)).json()["location"]["id"] == shared["id"]


async def test_things_given_to_someone_keep_their_tags_warehouse_and_fields(client, db_session):
    giver, giver_id = await _user(client, "n02_giver")
    receiver, _ = await _user(client, "n02_receiver")
    warehouse = await _post(client, giver, "warehouses", name="車庫")
    color = await _post(client, giver, "custom-fields", name="顏色", field_type="text")
    bike = await _post(
        client, giver, "items", name="腳踏車", warehouse_id=warehouse["id"], tag_names=["運動", "夏天"],
    )
    stored = await client.post(
        f"/api/items/{bike['id']}/custom-values", headers=giver,
        json={"custom_field_id": color["id"], "value": "紅"},
    )
    assert stored.is_success, stored.text
    await _post(client, giver, "items", name="球", tag_names=["運動"], warehouse_id=warehouse["id"])
    sent = await _post(client, giver, "transfers", item_id=bike["id"], to_username="n02_receiver")
    assert (await client.post(f"/api/transfers/{sent['id']}/accept", headers=receiver)).is_success
    # 現在接受轉移就會換成新主人自己的標籤並離開倉庫；這裡還原成以前轉移的物品留下的狀態。
    bike_id = UUID(bike["id"])
    await db_session.execute(update(Item).where(Item.id == bike_id).values(warehouse_id=warehouse["id"]))
    await db_session.execute(delete(item_tags).where(item_tags.c.item_id == bike_id))
    await db_session.execute(insert(item_tags).values([{"item_id": bike_id, "tag_id": tag["id"]} for tag in bike["tags"]]))
    await db_session.commit()
    backup = await _export(client, giver)
    backup["tags"] = [row for row in backup["tags"] if row["name"] == "運動"]
    values_before = (await client.get(f"/api/items/{bike['id']}/custom-values", headers=receiver)).json()
    assert values_before

    body = await _restore(client, giver, backup)
    assert body["status"] == "ok"
    assert any("夏天" in warning for warning in body["warnings"])
    after = (await client.get(f"/api/items/{bike['id']}", headers=receiver)).json()
    assert sorted(tag["name"] for tag in after["tags"]) == ["夏天", "運動"]
    assert after["warehouse_id"] == warehouse["id"]
    assert (await client.get(f"/api/items/{bike['id']}/custom-values", headers=receiver)).json() == values_before
    (ball,) = (await client.get("/api/items", headers=giver)).json()["items"]
    assert ball["warehouse_id"] == warehouse["id"] and [tag["name"] for tag in ball["tags"]] == ["運動"]
    assert await db_session.scalar(
        select(func.count()).select_from(Tag).where(Tag.owner_id == UUID(giver_id), Tag.name == "運動")
    ) == 1


async def test_import_is_refused_when_the_family_changed_the_tree_meanwhile(client, monkeypatch):
    """預覽與套用之間家人把東西放進「即將清掉」的位置：拒絕，零變更。"""
    owner, member, group = await _family(client, "n02_race")
    await _post(client, owner, "locations", name="陽台", household_id=group)
    shelf = await _post(client, owner, "locations", name="鞋櫃", household_id=group)
    backup = await _export(client, owner)
    backup["locations"] = [row for row in backup["locations"] if row["id"] != shelf["id"]]
    original = backup_import_service.build_plan

    async def slow_plan(*args, **kwargs):
        plan = await original(*args, **kwargs)
        await _post(client, member, "items", name="雨鞋", location_id=shelf["id"], household_id=group)
        return plan

    monkeypatch.setattr(backup_import_service, "build_plan", slow_plan)
    body = await _restore(client, owner, backup, status=409)
    assert body == {"detail": {"code": "shared_data_changed"}}
    monkeypatch.undo()
    assert sorted(await _paths(client, owner)) == ["陽台", "鞋櫃"]
    (boots,) = (await client.get("/api/items", headers=member)).json()["items"]
    assert boots["location"]["id"] == shelf["id"]


async def test_stale_links_from_ended_sharing_do_not_keep_rows(client, db_session):
    """家人的物品還掛著早已不共用的位置（舊連結）：不算在用，也不能變成指向不存在的列。"""
    owner, owner_id = await _user(client, "n02_stale_owner")
    other, _ = await _user(client, "n02_stale_other")
    attic = await _post(client, owner, "locations", name="閣樓", household_id=None)
    junk = await _post(client, other, "items", name="舊椅子")
    await db_session.execute(
        update(Item).where(Item.id == UUID(junk["id"])).values(location_id=attic["id"], updated_at=Item.updated_at)
    )
    await db_session.commit()
    before = (await client.get(f"/api/items/{junk['id']}", headers=other)).json()
    body = await _restore(client, owner, {"format_version": 6})
    assert body["status"] == "ok"
    assert await db_session.scalar(
        select(func.count()).select_from(Location).where(Location.owner_id == UUID(owner_id))
    ) == 0
    after = (await client.get(f"/api/items/{junk['id']}", headers=other)).json()
    assert after["location"] is None and after["updated_at"] == before["updated_at"]




async def test_create_only_reuses_the_household_and_extends_the_shared_tree(client):
    """「只新增」匯回自己的備份：同名家庭沿用（原本撞唯一鍵而 500），補在共用樹下的節點也跟著共用。"""
    owner, member, group = await _family(client, "n02_create")
    kitchen = await _post(client, owner, "locations", name="廚房", household_id=group)
    shelf = await _post(client, owner, "locations", name="層架", parent_id=kitchen["id"])
    backup = await _export(client, owner)
    assert (await client.delete(f"/api/locations/{shelf['id']}", headers=owner)).status_code == 204
    response = await client.post(
        "/api/backup/import", headers=owner,
        files={"file": ("backup.json", json.dumps(backup).encode(), "application/json")},
        data={"mode": "create_only", "dry_run": "false"},
    )
    assert response.status_code == 200, response.text
    assert _entity(response.json(), "groups_owned")["reused"] == 1
    assert await _paths(client, member) == ["廚房", "廚房 / 層架"]


async def test_same_named_fields_from_two_people_stay_apart(client):
    """別人轉移來的物品帶著同名欄位、自己的同名欄位又用在送出去的物品上：還原不把兩者併成一個。"""
    a, _ = await _user(client, "n02_field_a")
    b, _ = await _user(client, "n02_field_b")
    fields, items = {}, {}
    for key, headers in (("a", a), ("b", b)):
        fields[key] = (await _post(client, headers, "custom-fields", name="顏色", field_type="text"))["id"]
        items[key] = (await _post(client, headers, "items", name=f"{key} 的物品"))["id"]

    async def paint(headers, item, field_id, value):
        response = await client.post(
            f"/api/items/{item}/custom-values", headers=headers, json={"custom_field_id": field_id, "value": value},
        )
        assert response.is_success, response.text

    await paint(a, items["a"], fields["a"], "紅")
    await paint(b, items["b"], fields["b"], "藍")
    for headers, item, to in ((a, items["a"], "n02_field_b"), (b, items["b"], "n02_field_a")):
        receiver = b if headers is a else a
        sent = await _post(client, headers, "transfers", item_id=item, to_username=to)
        assert (await client.post(f"/api/transfers/{sent['id']}/accept", headers=receiver)).is_success
    await paint(a, items["b"], fields["a"], "綠")

    backup = await _export(client, a)
    assert [row["name"] for row in backup["custom_fields"]] == ["顏色", "顏色"]
    body = await _restore(client, a, backup)
    assert body["status"] == "ok"
    after = await _export(client, a)
    assert sorted(row["value"]["v"] for row in after["item_custom_values"]) == ["綠", "藍"]
    values = (await client.get(f"/api/items/{items['a']}/custom-values", headers=b)).json()
    assert [(row["custom_field_id"], row["value"]) for row in values] == [(fields["a"], "紅")]
