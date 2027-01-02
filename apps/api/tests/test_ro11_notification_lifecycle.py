"""RO-11：通知跟著物品的現況走——補貨後撤下、刪除後不留死連結、過期品當下就通知。"""
from datetime import timedelta
from uuid import uuid4

from app.clock import today_taipei
from app.services import expiry_scan
from tests import test_items_routes

auth_headers = test_items_routes.auth_headers


async def _notices(client, headers, kind=None):
    rows = (await client.get("/api/notifications", headers=headers, params={"limit": 50})).json()["items"]
    # 註冊時的歡迎通知與本測試無關。
    return [row for row in rows if row["type"] != "system.welcome" and kind in (None, row["type"])]


async def _unread(client, headers):
    return (await client.get("/api/notifications/unread-count", headers=headers)).json()["count"]


async def _adjust(client, headers, item_id, reason, amount, **extra):
    response = await client.post(f"/api/inventory/items/{item_id}/adjust", headers=headers, json={
        "request_id": str(uuid4()), "reason": reason, "amount": amount, **extra,
    })
    assert response.status_code in (200, 201), response.text
    return response


async def _eggs(client, headers, quantity=10, minimum=6):
    created = await client.post("/api/items", headers=headers, json={
        "name": "雞蛋", "quantity": quantity, "min_quantity": minimum,
    })
    assert created.status_code == 201, created.text
    return created.json()


async def test_low_stock_notice_is_withdrawn_after_restock(client, auth_headers):
    eggs = await _eggs(client, auth_headers)
    before = await _unread(client, auth_headers)
    await _adjust(client, auth_headers, eggs["id"], "use", 9)
    (notice,) = await _notices(client, auth_headers, "low_stock")
    assert notice["body"] == "目前數量：1，提醒閾值：6"
    assert await _unread(client, auth_headers) == before + 1

    await _adjust(client, auth_headers, eggs["id"], "restock", 10)
    assert await _notices(client, auth_headers, "low_stock") == []
    assert await _unread(client, auth_headers) == before

    # 之後再次掉到門檻以下，會有一則新的通知。
    await _adjust(client, auth_headers, eggs["id"], "use", 8)
    (again,) = await _notices(client, auth_headers, "low_stock")
    assert again["body"] == "目前數量：3，提醒閾值：6"


async def test_notice_keeps_up_while_stock_stays_low(client, auth_headers):
    eggs = await _eggs(client, auth_headers)
    await _adjust(client, auth_headers, eggs["id"], "use", 9)
    await _adjust(client, auth_headers, eggs["id"], "restock", 2)  # 3，仍低於 6
    (notice,) = await _notices(client, auth_headers, "low_stock")
    assert notice["body"] == "目前數量：3，提醒閾值：6"
    await _adjust(client, auth_headers, eggs["id"], "use", 3)
    (notice,) = await _notices(client, auth_headers, "low_stock")
    assert notice["body"] == "目前數量：0，提醒閾值：6"


async def test_editing_quantity_or_threshold_resolves_and_raises_notices(client, auth_headers):
    eggs = await _eggs(client, auth_headers)
    base = f"/api/items/{eggs['id']}"
    await client.patch(base, headers=auth_headers, json={"quantity": 1})
    assert len(await _notices(client, auth_headers, "low_stock")) == 1

    # 在編輯頁把數量改回 11：通知撤下。
    await client.patch(base, headers=auth_headers, json={"quantity": 11})
    assert await _notices(client, auth_headers, "low_stock") == []

    # 仍不足時改門檻：通知上的數字跟著更新；改其他欄位不會重複通知。
    await client.patch(base, headers=auth_headers, json={"quantity": 2})
    await client.patch(base, headers=auth_headers, json={"min_quantity": 4, "notes": "冰箱門邊"})
    (notice,) = await _notices(client, auth_headers, "low_stock")
    assert notice["body"] == "目前數量：2，提醒閾值：4"

    # 門檻調到目前數量以下、或不再追蹤門檻：通知撤下。
    await client.patch(base, headers=auth_headers, json={"min_quantity": 2})
    assert await _notices(client, auth_headers, "low_stock") == []
    await client.patch(base, headers=auth_headers, json={"quantity": 1})
    assert len(await _notices(client, auth_headers, "low_stock")) == 1
    await client.patch(base, headers=auth_headers, json={"min_quantity": None})
    assert await _notices(client, auth_headers, "low_stock") == []


async def test_deleting_an_item_removes_its_notices_and_restore_reevaluates(client, auth_headers):
    eggs = await _eggs(client, auth_headers)
    rice = await _eggs(client, auth_headers, quantity=5, minimum=3)
    for item in (eggs, rice):
        await _adjust(client, auth_headers, item["id"], "use", 4 if item is rice else 9)
    assert len(await _notices(client, auth_headers, "low_stock")) == 2

    assert (await client.delete(f"/api/items/{eggs['id']}", headers=auth_headers)).status_code == 204
    remaining = await _notices(client, auth_headers)
    assert [row["link"] for row in remaining] == [f"/items/{rice['id']}"]

    # 從回收站還原時仍低於門檻：通知回來，連結有效。
    assert (await client.post(f"/api/items/{eggs['id']}/restore", headers=auth_headers)).status_code == 204
    links = sorted(row["link"] for row in await _notices(client, auth_headers, "low_stock"))
    assert links == sorted([f"/items/{eggs['id']}", f"/items/{rice['id']}"])

    bulk = await client.post("/api/items/bulk-delete", headers=auth_headers, json={
        "item_ids": [eggs["id"], rice["id"]],
    })
    assert bulk.status_code == 200, bulk.text
    assert await _notices(client, auth_headers) == []


async def test_item_added_already_expired_is_reported_at_once(client, auth_headers, db_session):
    today = today_taipei()
    created = await client.post("/api/items", headers=auth_headers, json={
        "name": "過期優格", "quantity": 2, "track_batches": True,
        "expiry_date": (today - timedelta(days=3)).isoformat(),
    })
    assert created.status_code == 201, created.text
    (notice,) = await _notices(client, auth_headers, "expired")
    assert notice["title"] == "1 件物品已過期"
    assert notice["body"] == "最急：過期優格（已過期 3 天）"

    # 同一天的排程不會再通知一次。
    result = await expiry_scan.scan(db_session, today=today)
    assert result.emitted == 0
    assert len(await _notices(client, auth_headers, "expired")) == 1


async def test_new_batch_and_changed_date_are_checked_at_once(client, auth_headers, db_session):
    today = today_taipei()
    milk = (await client.post("/api/items", headers=auth_headers, json={
        "name": "鮮奶", "track_batches": True,
    })).json()
    assert await _notices(client, auth_headers) == []

    far = await client.post(f"/api/items/{milk['id']}/batches", headers=auth_headers, json={
        "quantity": 1, "expiry_date": (today + timedelta(days=90)).isoformat(),
    })
    assert far.status_code == 201, far.text
    assert await _notices(client, auth_headers, "expiring_soon") == []

    # 新進的一批 5 天後到期：當下通知一次。
    soon = await client.post(f"/api/items/{milk['id']}/batches", headers=auth_headers, json={
        "quantity": 1, "expiry_date": (today + timedelta(days=5)).isoformat(),
    })
    assert soon.status_code == 201
    (notice,) = await _notices(client, auth_headers, "expiring_soon")
    assert notice["body"] == "最急：鮮奶（剩 5 天）"

    # 把原本 90 天的那批改成明天：再通知；同一批同一級不會重複。
    patched = await client.patch(
        f"/api/items/{milk['id']}/batches/{far.json()['id']}", headers=auth_headers,
        json={"expiry_date": (today + timedelta(days=1)).isoformat()},
    )
    assert patched.status_code == 200, patched.text
    assert len(await _notices(client, auth_headers, "expiring_soon")) == 2
    again = await client.patch(
        f"/api/items/{milk['id']}/batches/{far.json()['id']}", headers=auth_headers,
        json={"expiry_date": (today + timedelta(days=1)).isoformat()},
    )
    assert again.status_code == 200
    assert len(await _notices(client, auth_headers, "expiring_soon")) == 2
    assert (await expiry_scan.scan(db_session, today=today)).emitted == 0

    # 補貨時帶到期日也一樣。
    await _adjust(
        client, auth_headers, milk["id"], "restock", 1, expiry_date=today.isoformat(),
    )
    assert len(await _notices(client, auth_headers, "expiring_soon")) == 3
