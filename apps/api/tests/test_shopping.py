import asyncio
from uuid import uuid4

import pytest

from tests.test_items_idempotency import login


def request_id():
    return str(uuid4())


async def add(client, headers, item_id, **fields):
    response = await client.post("/api/shopping", headers=headers, json={
        "item_id": item_id, "request_id": request_id(), **fields,
    })
    assert response.status_code == 200, response.text
    return response.json()


async def change(client, headers, entry, action, **fields):
    response = await client.post(f"/api/shopping/{entry['id']}/actions", headers=headers, json={
        "action": action, "version": entry["version"], "request_id": request_id(), **fields,
    })
    assert response.status_code == 200, response.text
    return response.json()


async def create_item(client, headers, **fields):
    response = await client.post("/api/items", headers=headers, json={"name": "白米", **fields})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_shopping_suggestions_claim_partial_receipt_and_history(client):
    owner = await login(client, "shop_owner")
    editor = await login(client, "shop_editor")
    outsider = await login(client, "shop_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()
    result = await client.post(f"/api/groups/{group['id']}/members", headers=owner,
                               json={"username": "shop_editor", "role": "editor"})
    assert result.status_code == 201
    item_id = await create_item(client, owner, household_id=group["id"], unit="包", quantity=1,
                                min_quantity=3, target_quantity=7)
    initial_batch = await client.post(f"/api/items/{item_id}/batches", headers=owner, json={"quantity": 1})
    assert initial_batch.status_code == 201

    board = (await client.get("/api/shopping", headers=editor)).json()
    assert board["suggestions"] == [{
        "item_id": item_id, "item_name": "白米", "scope_name": "家", "unit": "包",
        "quantity": 1, "min_quantity": 3, "suggested_quantity": 6, "days_left": None,
        "active": False, "can_add": True,
    }]
    assert (await client.get("/api/shopping", headers=outsider)).json()["suggestions"] == []
    entry = await add(client, editor, item_id, only_if_low=True)
    assert (await add(client, owner, item_id, quantity=1))["id"] == entry["id"]
    assert entry["requested_quantity"] == 6
    assert (await client.post(f"/api/shopping/{entry['id']}/actions", headers=outsider, json={
        "action": "claim", "version": entry["version"], "request_id": request_id(),
    })).status_code == 404

    entry = await change(client, editor, entry, "claim")
    entry = await change(client, editor, entry, "start")
    entry = await change(client, editor, entry, "purchase", quantity=2, expiry_date="2027-01-15")
    assert (await client.get(f"/api/items/{item_id}", headers=owner)).json()["quantity"] == 1
    receipt_id = request_id()
    partial = await change(client, owner, entry, "receive", request_id=receipt_id)
    assert partial["status"] == "partial"
    replay = await change(client, owner, entry, "receive", request_id=receipt_id)
    assert replay == partial
    assert (await client.get(f"/api/items/{item_id}", headers=owner)).json()["quantity"] == 3
    batches = (await client.get(f"/api/items/{item_id}/batches", headers=owner)).json()
    assert {(row["quantity"], row["expiry_date"]) for row in batches} == {(1, None), (2, "2027-01-15")}

    entry = await change(client, editor, partial, "defer")
    entry = await change(client, owner, entry, "resume")
    entry = await change(client, editor, entry, "purchase", quantity=4)
    entry = await change(client, owner, entry, "receive")
    assert entry["status"] == "received"
    assert (await client.get(f"/api/items/{item_id}", headers=owner)).json()["quantity"] == 7
    history = (await client.get("/api/shopping?history=true", headers=editor)).json()
    assert history["entries"] == [entry]
    events = (await client.get(f"/api/shopping/{entry['id']}/events", headers=editor)).json()
    assert [event["action"] for event in events] == [
        "receive", "purchase", "resume", "defer", "receive", "purchase", "start", "claim", "add",
    ]


@pytest.mark.parametrize("test_engine", ["shopping-parallel.db"], indirect=True)
async def test_parallel_add_claim_and_receive_are_serialized(client):
    headers = await login(client, "shop_parallel")
    item_id = await create_item(client, headers, quantity=0)
    adds = await asyncio.gather(*[add(client, headers, item_id, quantity=2) for _ in range(4)])
    entry = adds[0]
    assert len({row["id"] for row in adds}) == 1
    url = f"/api/shopping/{entry['id']}/actions"
    claim = {"action": "claim", "version": entry["version"]}
    responses = await asyncio.gather(*[
        client.post(url, headers=headers, json={**claim, "request_id": request_id()})
        for _ in range(2)
    ])
    assert sorted(response.status_code for response in responses) == [200, 409]
    entry = next(response.json() for response in responses if response.status_code == 200)
    entry = await change(client, headers, entry, "purchase", quantity=2)
    receipt = {"action": "receive", "version": entry["version"], "request_id": request_id()}
    responses = await asyncio.gather(*[
        client.post(url, headers=headers, json=receipt) for _ in range(3)
    ])
    assert [response.status_code for response in responses] == [200, 200, 200]
    assert all(response.json()["status"] == "received" for response in responses)
    assert (await client.get(f"/api/items/{item_id}", headers=headers)).json()["quantity"] == 2
    events = (await client.get(f"/api/shopping/{entry['id']}/events", headers=headers)).json()
    assert [event["action"] for event in events] == ["receive", "purchase", "claim", "add"]


async def test_group_viewer_is_read_only_and_returning_device_does_not_reopen_purchase(client):
    owner = await login(client, "shop_scope_owner")
    viewer = await login(client, "shop_scope_viewer")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()
    own_group = await client.post("/api/groups", headers=viewer, json={"name": "另一個家"})
    assert own_group.status_code == 201
    member = await client.post(f"/api/groups/{group['id']}/members", headers=owner, json={
        "username": "shop_scope_viewer", "role": "viewer",
    })
    assert member.status_code == 201
    item_id = await create_item(client, owner, household_id=group["id"], quantity=0, min_quantity=2)
    personal_id = await create_item(client, owner, household_id=None, quantity=0, min_quantity=3)
    viewer_board = (await client.get("/api/shopping", headers=viewer)).json()
    assert [(row["item_id"], row["can_add"]) for row in viewer_board["suggestions"]] == [(item_id, False)]
    add_request = {"item_id": item_id, "request_id": request_id(), "only_if_low": True}
    assert (await client.post("/api/shopping", headers=viewer, json=add_request)).status_code == 404
    entry = (await client.post("/api/shopping", headers=owner, json=add_request)).json()
    viewer_board = (await client.get(f"/api/shopping?household_id={group['id']}", headers=viewer)).json()
    assert viewer_board["entries"][0]["id"] == entry["id"] and viewer_board["entries"][0]["available_actions"] == []
    assert (await client.get(f"/api/shopping?focus_item={personal_id}", headers=viewer)).json()["suggestions"][0]["item_id"] == item_id
    assert (await client.post(f"/api/shopping/{entry['id']}/actions", headers=viewer, json={
        "action": "claim", "version": entry["version"], "request_id": request_id(),
    })).status_code == 404

    cancelled = await change(client, owner, entry, "cancel")
    replay = await client.post("/api/shopping", headers=owner, json=add_request)
    assert replay.status_code == 200 and replay.json() == cancelled
    assert (await client.get("/api/shopping", headers=owner)).json()["entries"] == []
    recreated = await add(client, owner, item_id, quantity=1)
    assert recreated["id"] != entry["id"] and recreated["status"] == "open"


async def test_unlisted_batches_refunds_budgets_and_price_history(client):
    from app.clock import today_taipei

    headers = await login(client, "shop_new")
    payload = {"item_name": "牛奶", "unit": "盒", "store": "市場", "quantity": 3, "request_id": request_id()}
    response = await client.post("/api/shopping", headers=headers, json=payload)
    assert response.status_code == 200, response.text
    draft = response.json()
    assert draft["item_id"] is None and draft["unlisted"]
    assert (await client.post("/api/shopping", headers=headers, json=payload)).json()["id"] == draft["id"]
    assert (await client.get("/api/items", headers=headers)).json()["items"] == []
    listed = (await client.get("/api/shopping", headers=headers, params={"store": "市場"})).json()
    assert listed["stores"] == ["市場"] and listed["entries"][0]["id"] == draft["id"]

    bought = await change(client, headers, draft, "purchase", quantity=3, expiry_date="2027-02-15",
                          amount="150", currency="TWD")
    receipt = await change(client, headers, bought, "receive")
    assert receipt["item_id"] and receipt["status"] == "received" and not receipt["unlisted"]
    item_id = receipt["item_id"]
    batches = (await client.get(f"/api/items/{item_id}/batches", headers=headers)).json()
    assert [(row["quantity"], row["expiry_date"]) for row in batches] == [(3, "2027-02-15")]

    events = (await client.get(f"/api/shopping/{receipt['id']}/events", headers=headers)).json()
    receive_event = next(row for row in events if row["action"] == "receive")
    assert receive_event["returnable_quantity"] == 3
    refund = await change(client, headers, receipt, "return", related_event_id=receive_event["id"],
                          quantity=1, amount="50")
    assert refund["status"] == "received"
    assert (await client.get(f"/api/items/{item_id}", headers=headers)).json()["quantity"] == 2

    budget_body = {"month": today_taipei().replace(day=1).isoformat(), "currency": "TWD", "amount": "200"}
    response = await client.put("/api/shopping/budget", headers=headers, json=budget_body)
    assert response.status_code == 200, response.text
    budget = response.json()
    assert tuple(map(float, (budget["amount"], budget["spent"], budget["refunds"]))) == (200, 150, 50)
    price_response = await client.get(f"/api/shopping/prices/{item_id}", headers=headers)
    assert price_response.status_code == 200, price_response.text
    prices = price_response.json()
    assert [(float(row["amount"]), row["quantity"], row["store"]) for row in prices] == [(150, 3, "市場")]
    frequent = (await client.get("/api/shopping/frequent", headers=headers)).json()
    assert frequent[0]["item_id"] == item_id and frequent[0]["can_add"]


async def test_unit_change_and_departed_assignee(client):
    owner = await login(client, "shop_unit_owner")
    editor = await login(client, "shop_unit_editor")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()
    member = await client.post(f"/api/groups/{group['id']}/members", headers=owner,
                               json={"username": "shop_unit_editor", "role": "editor"})
    assert member.status_code == 201, member.text
    item_id = await create_item(client, owner, household_id=group["id"], quantity=0, unit="罐")
    entry = await add(client, owner, item_id, quantity=2)
    entry = await change(client, editor, entry, "claim")
    response = await client.delete(f"/api/groups/{group['id']}/members/{member.json()['user_id']}", headers=owner)
    assert response.status_code == 204, response.text
    entry = (await client.get("/api/shopping", headers=owner)).json()["entries"][0]
    assert entry["assignee_name"] is None and "claim" in entry["available_actions"]
    entry = await change(client, owner, entry, "purchase", quantity=2)
    assert (await client.patch(f"/api/items/{item_id}", headers=owner, json={"unit": "盒"})).status_code == 200
    invalid = await client.post(f"/api/shopping/{entry['id']}/actions", headers=owner, json={
        "action": "receive", "request_id": request_id(), "version": entry["version"],
    })
    assert invalid.status_code == 409
    entry = await change(client, owner, entry, "undo_purchase")
    entry = await change(client, owner, entry, "sync_unit", quantity=1)
    assert entry["unit"] == "盒" and entry["requested_quantity"] == 1
    entry = await change(client, owner, entry, "out_of_stock")
    assert entry["out_of_stock"]
    entry = await change(client, owner, entry, "resume")
    entry = await change(client, owner, entry, "substitute", item_name="替代品", unit="罐", quantity=1)
    assert entry["unlisted"] and entry["item_name"] == "替代品"


async def test_hidden_shopping_cost_is_excluded_from_group_budget_and_history(client):
    from app.clock import today_taipei

    owner = await login(client, "shop_price_owner")
    editor = await login(client, "shop_price_editor")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()
    await client.post(f"/api/groups/{group['id']}/members", headers=owner,
                      json={"username": "shop_price_editor", "role": "editor"})
    item_id = await create_item(client, owner, household_id=group["id"], quantity=0, hide_cost=True)
    entry = await add(client, owner, item_id, quantity=2)
    entry = await change(client, owner, entry, "purchase", quantity=2, amount="43.50", currency="TWD")
    visible = (await client.get("/api/shopping", headers=editor)).json()["entries"][0]
    assert visible["pending_price"] is None and not visible["can_read_price"]
    entry = await change(client, editor, entry, "receive")
    events = (await client.get(f"/api/shopping/{entry['id']}/events", headers=editor)).json()
    assert all(row["amount"] is None and row["refundable_amount"] is None for row in events)
    assert (await client.get(f"/api/shopping/prices/{item_id}", headers=editor)).status_code == 404
    params = {"month": today_taipei().replace(day=1).isoformat(), "currency": "TWD", "household_id": group["id"]}
    budget = (await client.get("/api/shopping/budget", headers=editor, params=params)).json()
    assert float(budget["spent"]) == 0 and budget["excluded_prices"]
    budget = (await client.get("/api/shopping/budget", headers=owner, params=params)).json()
    assert float(budget["spent"]) == 43.50


async def test_receipt_line_reserved_then_consumed_by_shopping(client, db_session):
    from sqlalchemy import select

    from app.models.ai_draft import AiDraftItem
    from app.models.user import User

    owner = await login(client, "shop_receipt_owner")
    other = await login(client, "shop_receipt_other")
    owner_id = await db_session.scalar(select(User.id).where(User.username == "shop_receipt_owner"))
    draft = AiDraftItem(owner_id=owner_id, source="receipt", receipt_id=uuid4(), status="ready", payload={})
    db_session.add(draft)
    await db_session.commit()
    item_id = await create_item(client, owner, quantity=0)
    other_item = await create_item(client, other, quantity=0)
    entry = await add(client, owner, item_id, quantity=2)
    other_entry = await add(client, other, other_item, quantity=2)
    blocked = await client.post(f"/api/shopping/{other_entry['id']}/actions", headers=other, json={
        "action": "purchase", "request_id": request_id(), "version": other_entry["version"],
        "receipt_draft_id": str(draft.id), "quantity": 2,
    })
    assert blocked.status_code == 409
    staged = await change(client, owner, entry, "purchase", quantity=2, receipt_draft_id=str(draft.id))
    blocked = await client.post(f"/api/ai/drafts/{draft.id}/accept", headers=owner, json={"name": "收據商品", "quantity": 2})
    assert blocked.status_code == 409 and blocked.json()["detail"] == "receipt_line_reserved_for_shopping"
    finished = await change(client, owner, staged, "receive")
    assert finished["status"] == "received"
    await db_session.refresh(draft)
    assert draft.status == "accepted" and str(draft.item_id) == item_id
    events = (await client.get(f"/api/shopping/{finished['id']}/events", headers=owner)).json()
    assert [row["receipt_id"] for row in events[:2]] == [str(draft.receipt_id)] * 2
