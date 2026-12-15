from asyncio import gather
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import update

from app.db.base import _utcnow
from app.models.handoff import Handoff
from app.services.handoff_service import reserved_quantities


async def _user(client, name):
    response = await client.post("/api/auth/register", json={
        "username": name, "email": f"{name}@test.io", "password": "testpass1234",
    })
    assert response.status_code == 201
    body = response.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body["user"]["id"]


async def _family(client):
    owner, _ = await _user(client, "handoff_owner")
    editor, _ = await _user(client, "handoff_editor")
    child, child_id = await _user(client, "handoff_child")
    outsider, _ = await _user(client, "handoff_outside")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    for username, role in [("handoff_editor", "editor"), ("handoff_child", "viewer")]:
        response = await client.post(f"/api/groups/{group}/members", headers=owner, json={
            "username": username, "role": role,
        })
        assert response.status_code == 201
    loc = (await client.post("/api/locations", headers=owner, json={"name": "Hall shelf"})).json()["id"]
    item = (await client.post("/api/items", headers=owner, json={
        "name": "Umbrellas", "quantity": 5, "household_id": group, "location_id": loc,
    })).json()["id"]
    return owner, editor, child, child_id, outsider, item


def _reserve(quantity):
    return {"kind": "reserve", "quantity": quantity, "hours": 1, "request_id": str(uuid4())}


async def test_reservations_protect_consumption_borrowing_and_allow_one_claim(client, db_session):
    owner, editor, child, _, outsider, item = await _family(client)
    path = f"/api/handoff/items/{item}"
    reserve = _reserve(3)
    created = await client.post(path, headers=editor, json=reserve)
    assert created.status_code == 201, created.text
    assert created.json()["actions"] == ["claim", "cancel"]
    assert (await client.post(path, headers=editor, json=reserve)).json()["id"] == reserve["request_id"]
    assert (await client.get(path, headers=owner)).json()["available"] == 2
    assert await reserved_quantities(db_session, [UUID(item)]) == {UUID(item): 3}
    assert (await client.get(path, headers=outsider)).status_code == 404
    assert (await client.post(path, headers=child, json=_reserve(1))).status_code == 403
    assert (await client.post(path, headers=owner, json=_reserve(3))).json()["detail"] == "handoff_insufficient_stock"

    consume = await client.post(f"/api/inventory/items/{item}/adjust", headers=editor, json={
        "request_id": str(uuid4()), "reason": "use", "amount": 3,
    })
    assert consume.status_code == 409 and consume.json()["detail"] == "quantity_reserved_by_handoff"
    borrow = await client.post(f"/api/items/{item}/loans", headers=owner, json={
        "borrower_label": "Neighbor", "quantity": 3,
    })
    assert borrow.status_code == 409 and borrow.json()["detail"] == "quantity_reserved_by_handoff"

    claim = f"{path}/{reserve['request_id']}"
    denied = await client.patch(claim, headers=owner, json={"action": "claim"})
    assert denied.status_code == 403
    assert (await client.patch(claim, headers=editor, json={"action": "claim"})).json()["status"] == "completed"
    assert (await client.patch(claim, headers=editor, json={"action": "claim"})).json()["status"] == "completed"
    detail = (await client.get(path, headers=owner)).json()
    assert detail["available"] == 2 and detail["reserved"] == 0
    assert [(row["kind"], row["quantity"]) for row in detail["movements"]] == [("use", 3)]
    bought = await client.post(f"/api/inventory/items/{item}/adjust", headers=owner, json={
        "request_id": str(uuid4()), "reason": "restock", "amount": 2,
    })
    assert bought.status_code == 200
    activity = (await client.get("/api/handoff", headers=editor)).json()["movements"]
    assert [(row["kind"], row["quantity"]) for row in activity] == [("buy", 2), ("use", 3)]


async def test_expiry_releases_reservation_and_excludes_old_shared_activity(client, db_session):
    owner, editor, _, _, _, item = await _family(client)
    path = f"/api/handoff/items/{item}"
    reserve = _reserve(4)
    assert (await client.post(path, headers=owner, json=reserve)).status_code == 201
    await db_session.execute(update(Handoff).where(Handoff.id == UUID(reserve["request_id"])).values(
        expires_at=_utcnow() - timedelta(seconds=1),
    ))
    await db_session.commit()
    detail = (await client.get(path, headers=editor)).json()
    assert detail["available"] == 5 and detail["work"] == []
    assert detail["history"][0]["status"] == "expired"
    assert (await client.patch(f"{path}/{reserve['request_id']}", headers=owner, json={"action": "claim"})).status_code == 409
    assert (await client.patch(f"/api/items/{item}", headers=owner, json={"household_id": None})).status_code == 200
    assert (await client.get("/api/handoff", headers=editor)).json() == {"work": [], "history": [], "movements": []}


async def test_child_report_parent_confirmation_and_find_assistance(client):
    owner, editor, child, child_id, outsider, item = await _family(client)
    path = f"/api/handoff/items/{item}"
    task_id = str(uuid4())
    response = await client.post(path, headers=owner, json={
        "request_id": task_id, "kind": "child_return", "assignee_id": child_id,
    })
    assert response.status_code == 201 and response.json()["location_name"] == "Hall shelf"
    action = f"{path}/{task_id}"
    assert (await client.patch(action, headers=editor, json={"action": "report"})).status_code == 403
    assert (await client.patch(action, headers=outsider, json={"action": "report"})).status_code == 404
    assert (await client.patch(action, headers=child, json={
        "action": "report", "note": "On the shelf",
    })).json()["status"] == "reported"
    assert (await client.patch(action, headers=child, json={"action": "confirm"})).status_code == 403
    assert (await client.patch(action, headers=editor, json={"action": "confirm"})).status_code == 403
    confirmed = await client.patch(action, headers=owner, json={"action": "confirm"})
    assert confirmed.json()["status"] == "completed" and confirmed.json()["report_note"] == "On the shelf"

    find = {"request_id": str(uuid4()), "kind": "find", "note": "Please check the shelf"}
    assert (await client.post(path, headers=child, json=find)).status_code == 201
    action = f"{path}/{find['request_id']}"
    assert (await client.patch(action, headers=editor, json={"action": "report"})).status_code == 422
    assert (await client.patch(action, headers=editor, json={
        "action": "report", "note": "Behind the bags",
    })).json()["reported_by_name"] == "handoff_editor"
    assert (await client.patch(action, headers=child, json={"action": "confirm"})).json()["status"] == "completed"


@pytest.mark.parametrize("test_engine", ["handoff-race.sqlite"], indirect=True)
async def test_reservation_concurrency_cannot_overbook(client):
    owner, editor, _, _, _, item = await _family(client)
    path = f"/api/handoff/items/{item}"
    results = await gather(
        client.post(path, headers=owner, json=_reserve(3)),
        client.post(path, headers=editor, json=_reserve(3)),
    )
    assert sorted(response.status_code for response in results) == [201, 409]
    assert (await client.get(path, headers=owner)).json()["available"] == 2
