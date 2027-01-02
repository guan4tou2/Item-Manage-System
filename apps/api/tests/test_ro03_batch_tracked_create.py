"""RO-03：建立批次追蹤物品時不得憑空多一筆數量 1 的批次。"""
from tests import test_items_routes

auth_headers = test_items_routes.auth_headers


async def _batches(client, headers, item_id):
    response = await client.get(f"/api/items/{item_id}/batches", headers=headers)
    assert response.status_code == 200
    return response.json()


async def test_tracked_item_without_quantity_starts_at_zero(client, auth_headers):
    created = await client.post(
        "/api/items", headers=auth_headers, json={"name": "優格", "track_batches": True},
    )
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["track_batches"] is True
    assert item["quantity"] == 0
    assert await _batches(client, auth_headers, item["id"]) == []

    restock = await client.post(
        f"/api/items/{item['id']}/batches", headers=auth_headers,
        json={"quantity": 10, "expiry_date": "2099-01-31"},
    )
    assert restock.status_code == 201, restock.text
    fresh = (await client.get(f"/api/items/{item['id']}", headers=auth_headers)).json()
    assert fresh["quantity"] == 10
    assert len(await _batches(client, auth_headers, item["id"])) == 1


async def test_tracked_item_with_explicit_quantity_gets_one_batch(client, auth_headers):
    created = await client.post("/api/items", headers=auth_headers, json={
        "name": "鮮奶", "track_batches": True, "quantity": 6, "expiry_date": "2099-02-01",
    })
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["quantity"] == 6
    assert item["soonest_expiry"] == "2099-02-01"
    batches = await _batches(client, auth_headers, item["id"])
    assert [(b["quantity"], b["expiry_date"]) for b in batches] == [(6, "2099-02-01")]


async def test_tracked_item_with_explicit_zero_has_no_batch(client, auth_headers):
    created = await client.post("/api/items", headers=auth_headers, json={
        "name": "豆腐", "track_batches": True, "quantity": 0,
    })
    assert created.status_code == 201
    assert created.json()["quantity"] == 0
    assert await _batches(client, auth_headers, created.json()["id"]) == []


async def test_no_low_stock_notice_for_unstocked_tracked_item(client, auth_headers):
    created = await client.post("/api/items", headers=auth_headers, json={
        "name": "雞蛋", "track_batches": True, "min_quantity": 6,
    })
    assert created.status_code == 201
    notices = (await client.get("/api/notifications", headers=auth_headers)).json()["items"]
    assert [n for n in notices if n["type"] == "low_stock"] == []


async def test_untracked_create_is_unchanged(client, auth_headers):
    created = await client.post("/api/items", headers=auth_headers, json={"name": "衛生紙"})
    assert created.status_code == 201
    assert created.json()["quantity"] == 1
    assert created.json()["track_batches"] is False


async def test_expiry_date_needs_tracking_and_quantity(client, auth_headers):
    for body in (
        {"name": "a", "expiry_date": "2099-01-01"},
        {"name": "a", "track_batches": True, "expiry_date": "2099-01-01"},
        {"name": "a", "track_batches": True, "quantity": 0, "expiry_date": "2099-01-01"},
    ):
        response = await client.post("/api/items", headers=auth_headers, json=body)
        assert response.status_code == 422, body


async def test_enable_tracking_on_empty_item_adds_no_batch(client, auth_headers):
    item = (await client.post(
        "/api/items", headers=auth_headers, json={"name": "洗碗精", "quantity": 0},
    )).json()
    enabled = await client.post(f"/api/items/{item['id']}/batches/enable", headers=auth_headers)
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["track_batches"] is True
    assert enabled.json()["quantity"] == 0
    assert await _batches(client, auth_headers, item["id"]) == []


async def test_enable_tracking_keeps_existing_stock_as_one_batch(client, auth_headers):
    item = (await client.post(
        "/api/items", headers=auth_headers, json={"name": "白米", "quantity": 4},
    )).json()
    for _ in range(2):  # 冪等
        enabled = await client.post(f"/api/items/{item['id']}/batches/enable", headers=auth_headers)
        assert enabled.status_code == 200
        assert enabled.json()["quantity"] == 4
    assert [b["quantity"] for b in await _batches(client, auth_headers, item["id"])] == [4]
