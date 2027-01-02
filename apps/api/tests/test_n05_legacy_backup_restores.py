"""N-05：系統自己產生的備份一定還原得回來；真正不合格的列在刪除任何資料之前一次回報。"""
import json
from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import func, select, update

from app.clock import today_taipei
from app.db.base import Base, _utcnow
from app.models.category import Category
from app.models.home import HomeRecord
from app.models.item import Item
from app.models.list import List, ListEntry
from app.models.loan import ItemLoan
from app.models.location import Location
from app.models.stocktake import Stocktake
from app.models.tag import Tag
from app.models.warehouse import Warehouse
from tests.test_household_access import _user


async def _export(client, headers):
    response = await client.get("/api/backup/export", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def _restore(client, headers, doc, *, mode="replace", dry_run=False):
    response = await client.post(
        "/api/backup/import", headers=headers,
        files={"file": ("backup.json", json.dumps(doc).encode(), "application/json")},
        data={"mode": mode, "dry_run": str(dry_run).lower(), "confirm": "REPLACE"},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _post(client, headers, path, **body):
    response = await client.post(f"/api/{path}", headers=headers, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def _rename(session, model, row_id, value, column="name"):
    await session.execute(update(model).where(model.id == row_id).values({column: value}))


async def _everything(session):
    rows = {}
    for table in Base.metadata.sorted_tables:
        rows[table.name] = sorted(map(repr, (await session.execute(select(table))).all()))
    await session.rollback()
    return rows


async def test_one_legacy_blank_name_does_not_block_the_restore(client, db_session):
    user, _ = await _user(client, "n05_blank")
    for name in ("鮮奶", "未命名物品"):
        await _post(client, user, "items", name=name)
    blanks = [await _post(client, user, "items", name=f"暫{i}", quantity=i + 3) for i in range(2)]
    for blank, legacy in zip(blanks, ("", "   "), strict=True):
        await _rename(db_session, Item, UUID(blank["id"]), legacy)
    await db_session.commit()
    backup = await _export(client, user)

    preview = await _restore(client, user, backup, dry_run=True)
    assert preview["status"] == "ok" and preview["errors"] == []
    assert preview["placeholders"] == [
        {"entity": "items", "index": 2, "name": "未命名物品 (2)"},
        {"entity": "items", "index": 3, "name": "未命名物品 (3)"},
    ]
    assert any("2 筆資料的名稱是空白" in warning for warning in preview["warnings"])
    body = await _restore(client, user, backup)
    assert body["placeholders"] == preview["placeholders"] and body["status"] == "ok"
    items = {row["name"]: row["quantity"] for row in (await _export(client, user))["items"]}
    assert items == {"鮮奶": 1, "未命名物品": 1, "未命名物品 (2)": 3, "未命名物品 (3)": 4}
    # 平常的新增與修改仍然不接受空白名稱。
    assert (await client.post("/api/items", headers=user, json={"name": "  "})).status_code == 422


async def test_every_kind_of_legacy_blank_name_is_restorable(client, db_session):
    user, _ = await _user(client, "n05_kinds")
    kitchen = await _post(client, user, "locations", name="甲")
    shelf = await _post(client, user, "locations", name="乙", parent_id=kitchen["id"])
    food = await _post(client, user, "categories", name="甲")
    warehouse = await _post(client, user, "warehouses", name="甲")
    todo = await _post(client, user, "lists", kind="generic", title="甲")
    entry = await _post(client, user, f"lists/{todo['id']}/entries", name="甲")
    count = await _post(client, user, "stocktakes", name="甲")
    item = await _post(
        client, user, "items", name="碗", location_id=shelf["id"], category_id=food["id"],
        warehouse_id=warehouse["id"], tag_names=["甲"],
    )
    for model, row_id in (
        (Location, kitchen["id"]), (Location, shelf["id"]), (Category, food["id"]), (Warehouse, warehouse["id"]),
        (ListEntry, UUID(entry["id"])), (Stocktake, UUID(count["id"])), (Tag, item["tags"][0]["id"]),
    ):
        await _rename(db_session, model, row_id, " ")
    await _rename(db_session, List, UUID(todo["id"]), "", column="title")
    await db_session.commit()

    backup = await _export(client, user)
    for mode in ("replace", "replace"):
        body = await _restore(client, user, backup, mode=mode)
        assert body["status"] == "ok", body["errors"]
        assert len(body["placeholders"]) == 8
        (bowl,) = (await client.get("/api/items", headers=user)).json()["items"]
        assert bowl["location"]["path"].startswith("未命名位置") and " / 未命名位置" in bowl["location"]["path"]
        assert bowl["category"]["name"] == "未命名分類"
        assert [tag["name"] for tag in bowl["tags"]] == ["未命名標籤"]
        after = await _export(client, user)
        assert [row["name"] for row in after["warehouses"]] == ["未命名倉庫"]
        assert [(row["title"], row["entries"][0]["name"]) for row in after["lists"]] == [("未命名清單", "未命名項目")]
        assert [row["name"] for row in after["stocktakes"]] == ["未命名盤點"]


async def test_other_states_the_app_produces_are_restorable(client, db_session):
    """空白名稱以外、系統自己也會產生而舊的驗證會擋下的資料。"""
    giver, _ = await _user(client, "n05_giver")
    user, _ = await _user(client, "n05_states")
    color = await _post(client, giver, "custom-fields", name="顏色", field_type="text")
    bike = await _post(client, giver, "items", name="腳踏車")
    stored = await client.post(
        f"/api/items/{bike['id']}/custom-values", headers=giver, json={"custom_field_id": color["id"], "value": "紅"},
    )
    assert stored.is_success, stored.text
    sent = await _post(client, giver, "transfers", item_id=bike["id"], to_username="n05_states")
    assert (await client.post(f"/api/transfers/{sent['id']}/accept", headers=user)).is_success

    kept = await _post(client, user, "items", name="鍋子", quantity=2, tag_names=[f"標籤{i}" for i in range(60)])
    gone = await _post(client, user, "items", name="之後刪掉的", quantity=1)
    count = await _post(client, user, "stocktakes", name="年末盤點")
    for target in (kept, gone):
        scanned = await client.post(
            f"/api/stocktakes/{count['id']}/scan", headers=user,
            json={"item_id": target["id"], "actual_quantity": target["quantity"]},
        )
        assert scanned.is_success, scanned.text
    assert (await client.delete(f"/api/items/{gone['id']}", headers=user)).status_code == 204
    today = today_taipei()
    db_session.add_all([
        # 分次借出上線前：數量 0 的物品也可能有一筆借出中的紀錄
        ItemLoan(item_id=UUID(kept["id"]), borrower_label="鄰居", quantity=3),
        # 開封已過期的批次：期限早於開封日；之後庫存又被改少
        HomeRecord(
            item_id=UUID(kept["id"]), kind="opened", opened_on=today, due_on=today - timedelta(days=3),
            opening_quantity=5, remaining_quantity=5,
        ),
    ])
    await db_session.commit()

    backup = await _export(client, user)
    assert [row["name"] for row in backup["custom_fields"]] == ["顏色"]
    body = await _restore(client, user, backup)
    assert body["status"] == "ok", body["errors"]
    text = "\n".join(body["warnings"])
    assert "1 筆盤點紀錄的物品不在備份中" in text
    assert "1 筆借出紀錄的未歸還數量超過物品庫存" in text and "1 筆開封紀錄" in text
    after = await _export(client, user)
    assert [row["value"] for row in after["item_custom_values"]] == [{"v": "紅"}]
    assert len(after["stocktakes"][0]["items"]) == 1 and len(after["loans"]) == 1
    assert len(after["home_records"]) == 1
    assert len(next(row for row in after["items"] if row["name"] == "鍋子")["tag_names"]) == 60

    # 舊版備份沒有匯出對方的欄位定義：略過那個值，不擋住整份備份。
    backup["custom_fields"] = []
    body = await _restore(client, user, backup)
    assert body["status"] == "ok" and any("自訂欄位值" in warning for warning in body["warnings"])


async def test_invalid_rows_are_all_reported_before_anything_is_deleted(client, db_session):
    user, _ = await _user(client, "n05_invalid")
    await _post(client, user, "items", name="原本的")
    good, bad = str(uuid4()), str(uuid4())
    now = _utcnow().isoformat()
    doc = {
        "format_version": 6,
        "items": [
            {"id": good, "name": "好的"},
            {"id": bad, "name": "負數", "quantity": -1},
            {"id": str(uuid4())},
            {"id": str(uuid4()), "name": "太大", "quantity": 99999999999},
            {"id": str(uuid4()), "name": "空\u0000字元"},
        ],
        "locations": [{"id": 1, "name": "長" * 51}],
        "custom_fields": [{"id": 1, "name": "欄位", "field_type": "color"}],
        # 所屬物品不合格的附屬列不重複報錯；指向根本不存在的物品才是這一列自己的問題。
        "item_batches": [
            {"id": str(uuid4()), "item_id": bad, "quantity": 1},
            {"id": str(uuid4()), "item_id": str(uuid4()), "quantity": 1},
        ],
        "lists": [
            {"kind": "party", "title": "派對"},
            {"kind": "travel", "title": "旅行", "start_date": "2027-02-02", "end_date": "2027-02-01"},
        ],
        "stocktakes": [{"name": "盤點", "status": "completed", "started_at": now, "items": [
            {"item_id": good, "expected_quantity": 1, "actual_quantity": 1},
            {"item_id": good, "expected_quantity": 1, "actual_quantity": 1},
        ]}],
    }
    before = await _everything(db_session)
    for dry_run in (True, False):
        body = await _restore(client, user, doc, dry_run=dry_run)
        assert body["status"] == "error"
        assert sorted((row["entity"], row["index"], row["code"], row["field"] or "") for row in body["errors"]) == [
            ("custom_fields", 0, "invalid", "field_type"),
            ("item_batches", 1, "invalid_reference", "item_id"),
            ("items", 1, "out_of_range", "quantity"),
            ("items", 2, "required", "name"),
            ("items", 3, "out_of_range", "quantity"),
            ("items", 4, "invalid", "name"),
            ("lists", 0, "invalid", "kind"),
            ("lists", 1, "out_of_range", "end_date"),
            ("locations", 0, "too_long", "name"),
            ("stocktakes", 0, "duplicate", "items"),
        ]
        assert body["errors_total"] == 10
        assert all(row["message"] for row in body["errors"])
        assert await _everything(db_session) == before
    assert await db_session.scalar(select(func.count()).select_from(Item)) == 1


async def test_create_only_also_fills_in_blank_names(client):
    user, _ = await _user(client, "n05_create")
    doc = {"format_version": 6, "items": [{"id": str(uuid4()), "name": "\u3000"}]}
    body = await _restore(client, user, doc, mode="create_only")
    assert body["status"] == "ok"
    assert [row["name"] for row in (await client.get("/api/items", headers=user)).json()["items"]] == ["未命名物品"]
