from app.clock import today_taipei

from tests.test_backup_import import _post
from tests.test_items_idempotency import login
from tests.test_shopping import add, change, request_id


async def test_v6_personal_shopping_restores_money_unlisted_and_original_return_batch(client):
    owner = await login(client, "shop_backup_v6")
    restored_user = await login(client, "shop_backup_restore_v6")
    added = await client.post("/api/shopping", headers=owner, json={
        "item_name": "鮮奶", "unit": "瓶", "store": "市集", "quantity": 3, "request_id": request_id(),
    })
    assert added.status_code == 200, added.text
    bought = await change(client, owner, added.json(), "purchase", quantity=3, expiry_date="2027-02-15",
                          amount="150", currency="TWD")
    receipt = await change(client, owner, bought, "receive")
    events = (await client.get(f"/api/shopping/{receipt['id']}/events", headers=owner)).json()
    first_receive = next(row for row in events if row["action"] == "receive")
    await change(client, owner, receipt, "return", related_event_id=first_receive["id"], quantity=1, amount="50")
    pending = await client.post("/api/shopping", headers=owner, json={
        "item_name": "豆漿", "unit": "瓶", "store": "賣場", "quantity": 2, "request_id": request_id(),
    })
    await change(client, owner, pending.json(), "purchase", quantity=2, amount="80", currency="TWD")
    budget = {"month": today_taipei().replace(day=1).isoformat(), "currency": "TWD"}
    assert (await client.put("/api/shopping/budget", headers=owner, json={**budget, "amount": "250"})).status_code == 200

    doc = (await client.get("/api/backup/export", headers=owner)).json()
    result = await _post(client, restored_user, doc=doc, dry_run=False)
    assert result.status_code == 200 and result.json()["status"] == "ok", result.text
    board = (await client.get("/api/shopping", headers=restored_user)).json()
    row = board["entries"][0]
    assert row["item_name"] == "豆漿" and row["unlisted"] and row["store"] == "賣場"
    assert float(row["pending_price"]) == 80
    assert len((await client.get("/api/items", headers=restored_user)).json()["items"]) == 1
    history = (await client.get("/api/shopping?history=true", headers=restored_user)).json()
    order = history["entries"][0]
    restored_item = order["item_id"]
    assert restored_item != receipt["item_id"]
    events = (await client.get(f"/api/shopping/{order['id']}/events", headers=restored_user)).json()
    received = next(row for row in events if row["action"] == "receive")
    assert received["id"] != first_receive["id"]
    assert received["returnable_quantity"] == 2 and float(received["refundable_amount"]) == 100
    await change(client, restored_user, order, "return", related_event_id=received["id"], quantity=1, amount="50")
    batches = (await client.get(f"/api/items/{restored_item}/batches", headers=restored_user)).json()
    assert [(row["quantity"], row["expiry_date"]) for row in batches] == [(1, "2027-02-15")]
    result = (await client.get("/api/shopping/budget", params=budget, headers=restored_user)).json()
    assert tuple(map(float, (result["amount"], result["spent"], result["refunds"]))) == (250, 150, 100)
    assert (await add(client, restored_user, restored_item, quantity=1))["status"] == "open"
