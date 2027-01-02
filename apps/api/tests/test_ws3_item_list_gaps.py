"""WS-3 列出的後端缺口：搜尋標籤與備註、低庫存篩選與數量排序、清單上的借出資訊、
單一物品的異動紀錄、永久刪除（RO-13、RO-14、RO-16、RO-17、RO-18）。"""
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import func, select, text

from app.clock import today_taipei
from app.models.item_batch import ItemBatch
from app.models.item_history import QuantityLog
from tests.test_household_access import _user


async def _names(client, headers, **params):
    response = await client.get("/api/items", headers=headers, params=params)
    assert response.status_code == 200, response.text
    return [row["name"] for row in response.json()["items"]]


async def test_search_matches_tags_and_notes_but_not_hidden_notes(client):
    owner, _ = await _user(client, "search_owner")
    member, _ = await _user(client, "search_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "search_member", "role": "viewer"},
    )
    await client.post("/api/items", headers=owner, json={
        "name": "鮮奶", "household_id": group, "tag_names": ["冷藏"], "notes": "序號 PF3QA7XK",
    })
    await client.post("/api/items", headers=owner, json={
        "name": "保險箱", "household_id": group, "notes": "密碼 PF3QA7XK", "hide_notes": True,
    })
    await client.post("/api/items", headers=owner, json={"name": "衛生紙"})

    assert await _names(client, owner, q="冷藏") == ["鮮奶"]
    assert sorted(await _names(client, owner, q="pf3qa7xk")) == ["保險箱", "鮮奶"]
    assert await _names(client, member, q="冷藏") == ["鮮奶"]
    # 對家人隱藏的備註不能用搜尋猜出來。
    assert await _names(client, member, q="PF3QA7XK") == ["鮮奶"]
    assert await _names(client, owner, q="找不到") == []


async def test_low_stock_filter_and_quantity_sort(client):
    owner, _ = await _user(client, "lowstock_owner")
    for name, quantity, minimum in (("洗碗精", 0, 1), ("衛生紙", 8, 6), ("雞蛋", 2, 6), ("電池", 4, None)):
        body = {"name": name, "quantity": quantity} | ({"min_quantity": minimum} if minimum is not None else {})
        assert (await client.post("/api/items", headers=owner, json=body)).status_code == 201

    assert sorted(await _names(client, owner, low_stock="true")) == ["洗碗精", "雞蛋"]
    assert sorted(await _names(client, owner, low_stock="false")) == ["衛生紙", "電池"]
    assert await _names(client, owner, sort="quantity_asc") == ["洗碗精", "雞蛋", "電池", "衛生紙"]
    assert await _names(client, owner, sort="quantity_desc") == ["衛生紙", "電池", "雞蛋", "洗碗精"]
    assert await _names(client, owner, sort="name_desc") == sorted(["洗碗精", "衛生紙", "雞蛋", "電池"], reverse=True)
    assert await _names(client, owner, low_stock="true", sort="quantity_asc") == ["洗碗精", "雞蛋"]
    assert (await client.get("/api/items", headers=owner, params={"sort": "price"})).status_code == 422
    overview = (await client.get("/api/stats/overview", headers=owner)).json()
    assert overview["low_stock_items"] == 2  # 篩選與儀表板是同一個定義


async def test_list_rows_say_what_is_on_loan_and_overdue(client):
    owner, _ = await _user(client, "loan_list_owner")
    today = today_taipei()
    cord = (await client.post("/api/items", headers=owner, json={"name": "延長線", "quantity": 2})).json()
    drill = (await client.post("/api/items", headers=owner, json={"name": "電鑽"})).json()
    await client.post("/api/items", headers=owner, json={"name": "梯子"})
    late = await client.post(f"/api/items/{cord['id']}/loans", headers=owner, json={
        "borrower_label": "隔壁王太太", "expected_return": (today - timedelta(days=2)).isoformat(),
    })
    assert late.status_code == 201, late.text
    await client.post(f"/api/items/{cord['id']}/loans", headers=owner, json={
        "borrower_label": "阿明", "expected_return": (today + timedelta(days=5)).isoformat(),
    })
    await client.post(f"/api/items/{drill['id']}/loans", headers=owner, json={"borrower_label": "阿明"})

    rows = {row["name"]: row for row in (await client.get("/api/items", headers=owner)).json()["items"]}
    assert (rows["延長線"]["loans_active"], rows["延長線"]["loan_overdue"]) == (2, True)
    assert rows["延長線"]["loan_due"] == (today - timedelta(days=2)).isoformat()
    assert (rows["電鑽"]["loans_active"], rows["電鑽"]["loan_due"], rows["電鑽"]["loan_overdue"]) == (1, None, False)
    assert (rows["梯子"]["loans_active"], rows["梯子"]["loan_overdue"]) == (0, False)

    await client.post(f"/api/items/{cord['id']}/loans/{late.json()['id']}/return", headers=owner)
    detail = (await client.get(f"/api/items/{cord['id']}", headers=owner)).json()
    assert (detail["loans_active"], detail["loan_overdue"]) == (1, False)
    assert detail["loan_due"] == (today + timedelta(days=5)).isoformat()


async def test_item_history_says_who_changed_what(client):
    owner, _ = await _user(client, "history_owner")
    editor, _ = await _user(client, "history_editor")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "history_editor", "role": "editor"},
    )
    item = (await client.post("/api/items", headers=owner, json={
        "name": "衛生紙", "quantity": 10, "household_id": group,
    })).json()
    for headers, reason, amount in ((editor, "use", 3), (owner, "restock", 5)):
        response = await client.post(f"/api/inventory/items/{item['id']}/adjust", headers=headers, json={
            "request_id": str(uuid4()), "reason": reason, "amount": amount,
        })
        assert response.status_code in (200, 201), response.text

    logs = (await client.get(f"/api/items/{item['id']}/quantity-logs", headers=editor)).json()
    assert [(row["username"], row["delta"], row["reason_code"]) for row in logs] == [
        ("history_owner", 5, "inventory:restock"), ("history_editor", -3, "inventory:use"),
    ]
    assert logs[0]["reason"] == "inventory:restock" and logs[0]["created_at"]


async def test_trashed_item_can_be_removed_for_good(client, db_session):
    await db_session.execute(text("PRAGMA foreign_keys=ON"))
    owner, _ = await _user(client, "purge_owner")
    other, _ = await _user(client, "purge_other")
    item = (await client.post("/api/items", headers=owner, json={
        "name": "舊電池", "quantity": 4, "min_quantity": 9, "track_batches": True, "tag_names": ["回收"],
    })).json()
    base = f"/api/items/{item['id']}"

    # 還沒進回收站的物品不能直接永久刪除。
    assert (await client.delete(f"{base}/permanent", headers=owner)).status_code == 404
    assert (await client.get(base, headers=owner)).status_code == 200

    assert (await client.delete(base, headers=owner)).status_code == 204
    assert (await client.delete(f"{base}/permanent", headers=other)).status_code == 404
    assert (await client.get("/api/items/trash", headers=owner)).json()["total"] == 1

    assert (await client.delete(f"{base}/permanent", headers=owner)).status_code == 204
    assert (await client.get("/api/items/trash", headers=owner)).json()["total"] == 0
    assert (await client.post(f"{base}/restore", headers=owner)).status_code == 404
    assert (await client.delete(f"{base}/permanent", headers=owner)).status_code == 404
    for model in (ItemBatch, QuantityLog):
        left = await db_session.scalar(select(func.count()).select_from(model).where(model.item_id == item["id"]))
        assert left == 0
    # 標籤本身留著（只是不再掛在這件物品上）。
    assert [tag["name"] for tag in (await client.get("/api/tags", headers=owner)).json()] == ["回收"]
