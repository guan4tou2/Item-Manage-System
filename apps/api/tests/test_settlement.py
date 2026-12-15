from decimal import Decimal

from tests.test_items_idempotency import login
from tests.test_shopping import add, change, create_item, request_id


async def test_household_advance_exact_split_confirmation_refunds_and_privacy(client):
    owner = await login(client, "advance_owner")
    member = await login(client, "advance_member")
    outsider = await login(client, "advance_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()
    group_id = group["id"]
    added = await client.post(f"/api/groups/{group_id}/members", headers=owner, json={
        "username": "advance_member", "role": "editor",
    })
    member_id = added.json()["user_id"]
    item_id = await create_item(client, owner, household_id=group_id, quantity=0)
    entry = await add(client, owner, item_id, quantity=2)
    entry = await change(client, owner, entry, "purchase", quantity=2, amount="100.01", currency="TWD")
    entry = await change(client, owner, entry, "receive")
    events = (await client.get(f"/api/shopping/{entry['id']}/events", headers=owner)).json()
    receipt_id = next(row["id"] for row in events if row["action"] == "receive")
    url = f"/api/settlements/{group_id}"
    data = (await client.get(url, headers=member)).json()
    owner_id = next(row["id"] for row in data["members"] if row["name"] == "advance_owner")
    assert data["candidates"][0]["id"] == receipt_id
    assert (await client.get(url, headers=outsider)).status_code == 404

    split_url = f"{url}/receipts/{receipt_id}"
    body = {"request_id": request_id(), "payer_id": owner_id, "shares": [
        {"member_id": owner_id, "amount": "50.01"}, {"member_id": member_id, "amount": "50.00"},
    ]}
    assert (await client.post(split_url, headers=owner, json={**body, "shares": body["shares"][:1]})).status_code == 422
    response = await client.post(split_url, headers=owner, json=body)
    assert response.status_code == 200, response.text
    split = response.json()
    assert (await client.post(split_url, headers=owner, json=body)).json()["id"] == split["id"]
    assert (await client.post(split_url, headers=owner, json={**body, "request_id": request_id()})).status_code == 409
    share = next(row for row in split["shares"] if row["member_id"] == member_id)
    assert Decimal(share["outstanding"]) == Decimal("50.00")
    payment_url = f"{url}/{split['id']}/shares/{share['id']}/payments"
    payment = {"request_id": request_id(), "amount": "50.00"}
    assert (await client.post(payment_url, headers=member, json=payment)).status_code == 403
    settled = await client.post(payment_url, headers=owner, json=payment)
    assert settled.status_code == 200, settled.text
    replay = await client.post(payment_url, headers=owner, json=payment)
    assert len(next(row for row in replay.json()["shares"] if row["id"] == share["id"])["payments"]) == 1

    await change(client, owner, entry, "return", related_event_id=receipt_id, amount="10.00")
    refunded = (await client.get(url, headers=member)).json()["advances"][0]
    member_share = next(row for row in refunded["shares"] if row["member_id"] == member_id)
    assert Decimal(member_share["outstanding"]) == Decimal("-5.00")
    assert member_share["can_confirm"]
    reversal = await client.post(payment_url, headers=member, json={"request_id": request_id(), "amount": "-5.00"})
    assert reversal.status_code == 200, reversal.text
    assert Decimal(next(row for row in reversal.json()["shares"] if row["id"] == share["id"])["outstanding"]) == 0

    updated = await client.patch(f"/api/items/{item_id}", headers=owner, json={"hide_cost": True})
    assert updated.status_code == 200, updated.text
    assert (await client.get(url, headers=member)).json()["advances"] == []
    assert (await client.post(payment_url, headers=member, json={"request_id": request_id(), "amount": "-5.00"})).status_code == 404
