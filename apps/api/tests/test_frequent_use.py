from __future__ import annotations

from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import update

from app.db.base import _utcnow
from app.models.inventory import InventoryMovement


@pytest.fixture
def sign_up(client):
    async def go(name):
        username = f"{name}_{uuid4().hex[:8]}"
        response = await client.post("/api/auth/register", json={
            "email": f"{username}@example.com", "username": username, "password": "secret1234",
        })
        assert response.status_code == 201, response.text
        return username, {"Authorization": f"Bearer {response.json()['access_token']}"}
    return go


async def _item(client, auth, name="咖啡", quantity=20, **extra):
    response = await client.post("/api/items", headers=auth, json={"name": name, "quantity": quantity, **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _use(client, auth, item_id, *amounts, reason="use"):
    for amount in amounts:
        response = await client.post(f"/api/inventory/items/{item_id}/adjust", headers=auth, json={
            "request_id": str(uuid4()), "reason": reason, "amount": amount,
        })
        assert response.status_code == 200, response.text
    return response.json()


async def _frequent(client, auth):
    response = await client.get("/api/inventory/frequent", headers=auth)
    assert response.status_code == 200, response.text
    return response.json()


async def test_lists_items_used_three_times_with_the_usual_amount(client, sign_up):
    _, auth = await sign_up("freq")
    place = (await client.post("/api/locations", headers=auth, json={"name": "廚房"})).json()["id"]
    coffee = await _item(client, auth, unit="包", location_id=place)
    once = await _item(client, auth, "電池")
    await _use(client, auth, once, 1, 1)
    await _use(client, auth, coffee, 2, 2)
    assert await _frequent(client, auth) == []
    await _use(client, auth, coffee, 5)
    assert await _frequent(client, auth) == [{
        "item_id": coffee, "item_name": "咖啡", "unit": "包", "location": "廚房", "available": 11, "amount": 2,
    }]


async def test_only_recent_uses_that_were_not_undone_count(client, sign_up, db_session):
    _, auth = await sign_up("freq")
    undone, old, restocked = [await _item(client, auth, name) for name in ("甲", "乙", "丙")]
    last = await _use(client, auth, undone, 1, 1, 1)
    await client.post(f"/api/inventory/items/{undone}/undo/{last['id']}", headers=auth)
    await _use(client, auth, old, 1, 1, 1)
    await db_session.execute(update(InventoryMovement).where(InventoryMovement.item_id == UUID(old)).values(
        created_at=_utcnow() - timedelta(days=61)))
    await db_session.commit()
    await _use(client, auth, restocked, 1, 1, 1, reason="restock")
    assert await _frequent(client, auth) == []


async def test_amount_never_exceeds_what_is_left(client, sign_up):
    _, auth = await sign_up("freq")
    item = await _item(client, auth, quantity=10)
    await _use(client, auth, item, 3, 3, 3)
    assert [(r["available"], r["amount"]) for r in await _frequent(client, auth)] == [(1, 1)]
    await _use(client, auth, item, 1)
    assert [(r["available"], r["amount"]) for r in await _frequent(client, auth)] == [(0, 3)]


async def test_lent_out_stock_is_not_available(client, sign_up):
    _, auth = await sign_up("freq")
    item = await _item(client, auth, quantity=6)
    await _use(client, auth, item, 1, 1, 1)
    lent = await client.post(f"/api/items/{item}/loans", headers=auth, json={"borrower_label": "鄰居", "quantity": 2})
    assert lent.status_code == 201, lent.text
    assert (await _frequent(client, auth))[0]["available"] == 1


async def test_order_stays_put_while_recording_and_lists_five(client, sign_up):
    _, auth = await sign_up("freq")
    ids = [await _item(client, auth, name) for name in "ABCDEF"]
    for index, item in enumerate(ids):
        await _use(client, auth, item, *[1] * (3 + index))
    assert [row["item_name"] for row in await _frequent(client, auth)] == list("BCDEF")
    await _use(client, auth, ids[1], 1, 1, 1, 1, 1, 1)
    assert [row["item_name"] for row in await _frequent(client, auth)] == list("BCDEF")


async def test_family_use_counts_together_but_viewers_and_outsiders_get_nothing(client, sign_up):
    _, owner = await sign_up("owner")
    editor_name, editor = await sign_up("editor")
    viewer_name, viewer = await sign_up("viewer")
    _, outsider = await sign_up("outsider")
    home = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    for username, role in ((editor_name, "editor"), (viewer_name, "viewer")):
        added = await client.post(f"/api/groups/{home}/members", headers=owner, json={"username": username, "role": role})
        assert added.status_code in (200, 201), added.text
    item = await _item(client, owner, household_id=home)
    await _use(client, owner, item, 1)
    await _use(client, editor, item, 1, 1)
    for auth, expected in ((owner, 1), (editor, 1), (viewer, 0), (outsider, 0)):
        assert len(await _frequent(client, auth)) == expected
