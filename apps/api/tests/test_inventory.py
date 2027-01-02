from __future__ import annotations

import asyncio
from uuid import uuid4

import pytest


async def _user(client, username):
    await client.post("/api/auth/register", json={
        "email": f"{username}@example.com", "username": username, "password": "secret1234",
    })
    response = await client.post("/api/auth/login", json={"username": username, "password": "secret1234"})
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _adjustment(reason, **extra):
    return {"request_id": str(uuid4()), "reason": reason, **extra}


@pytest.mark.parametrize("test_engine", ["inventory.db"], indirect=True)
async def test_same_request_is_applied_once_even_concurrently(client):
    auth = await _user(client, "inventory_race")
    created = await client.post("/api/items", headers=auth, json={
        "name": "Drink", "quantity": 5, "unit": "bottle", "pack_size": 3, "target_quantity": 12,
    })
    assert created.status_code == 201, created.text
    item_id = created.json()["id"]
    path = f"/api/inventory/items/{item_id}/adjust"
    body = _adjustment("restock", amount=2, measure="pack")
    first, second = await asyncio.gather(*(client.post(path, headers=auth, json=body) for _ in range(2)))
    assert first.status_code == second.status_code == 200, (first.text, second.text)
    assert first.json() == second.json()
    assert first.json()["delta"] == 6
    assert (await client.get(f"/api/items/{item_id}", headers=auth)).json()["quantity"] == 11

    conflict = await client.post(path, headers=auth, json={**body, "amount": 3})
    assert conflict.status_code == 409
    filled = await client.post(path, headers=auth, json=_adjustment("fill"))
    assert filled.json()["quantity"] == 12


async def test_fefo_undo_restores_original_batches_and_reverses_statistics(client):
    auth = await _user(client, "inventory_batches")
    item = await client.post("/api/items", headers=auth, json={"name": "Milk", "min_quantity": 2})
    item_id = item.json()["id"]
    batch_path = f"/api/items/{item_id}/batches"
    early = await client.post(batch_path, headers=auth, json={"quantity": 2, "expiry_date": "2027-01-01"})
    late = await client.post(batch_path, headers=auth, json={"quantity": 2, "expiry_date": "2027-02-01"})
    assert early.status_code == late.status_code == 201, (early.text, late.text)
    path = f"/api/inventory/items/{item_id}"
    used = await client.post(f"{path}/adjust", headers=auth, json=_adjustment("use", amount=2))
    assert used.json()["quantity"] == 2
    discarded = await client.post(f"{path}/adjust", headers=auth, json=_adjustment("expired"))
    assert discarded.json()["quantity"] == 1
    assert [batch["quantity"] for batch in (await client.get(batch_path, headers=auth)).json()] == [1, 0]

    report = await client.get("/api/inventory/insights", headers=auth, params={"item_id": item_id})
    assert report.json()[0]["consumed"] == 2
    assert report.json()[0]["expired"] == 1
    assert report.json()[0]["estimated_days_left"] == 15.0

    undo_path = f"{path}/undo/{used.json()['id']}"
    undone = await client.post(undo_path, headers=auth)
    retry = await client.post(undo_path, headers=auth)
    assert undone.json() == retry.json()
    assert undone.json()["quantity"] == 3
    batches = (await client.get(batch_path, headers=auth)).json()
    assert {batch["id"]: batch["quantity"] for batch in batches} == {
        early.json()["id"]: 2, late.json()["id"]: 1,
    }
    report = (await client.get("/api/inventory/insights", headers=auth, params={"item_id": item_id})).json()
    assert report[0]["consumed"] == 0
    assert report[0]["estimated_days_left"] is None
    notifications = (await client.get("/api/notifications", headers=auth)).json()["items"]
    # RO-11: the creation alert (1 < 2) and the crossing alert (2 → 1) were both withdrawn
    # when stock came back to 3, which is not below the threshold of 2.
    assert sum(notification["type"] == "low_stock" for notification in notifications) == 0


async def test_private_activity_and_adjustments_are_unavailable_to_other_users(client):
    auth = await _user(client, "inventory_owner")
    other = await _user(client, "inventory_stranger")
    item = await client.post("/api/items", headers=auth, json={"name": "Private stock", "quantity": 3})
    item_id = item.json()["id"]
    path = f"/api/inventory/items/{item_id}/adjust"
    assert (await client.post(path, headers=other, json=_adjustment("use"))).status_code == 404
    assert (await client.post(path, headers=auth, json=_adjustment("use"))).status_code == 200
    for headers in (auth, other):
        assert (await client.get("/api/inventory/activity", headers=headers)).json() == []
    assert (await client.get("/api/inventory/insights", headers=other, params={"item_id": item_id})).status_code == 404


@pytest.mark.parametrize("test_engine", ["relocation.db"], indirect=True)
async def test_stock_relocation_conserves_quantity_and_coalesces_destination(client):
    auth = await _user(client, "relocate_owner")
    stranger = await _user(client, "relocate_stranger")

    async def create_location(name, headers):
        response = await client.post("/api/locations", headers=headers, json={"name": name})
        assert response.status_code == 201, response.text
        return response.json()["id"]

    source_location = await create_location("Pantry", auth)
    other_location = await create_location("Cupboard", auth)
    destination = await create_location("Kitchen", auth)
    stranger_location = await create_location("Other kitchen", stranger)

    async def create_stock(location_id, quantity, headers=auth, unit="bottle"):
        response = await client.post("/api/items", headers=headers, json={
            "name": "Stock", "quantity": quantity, "barcode": "12345678",
            "unit": unit, "pack_size": 4, "location_id": location_id,
        })
        assert response.status_code == 201, response.text
        return response.json()["id"]

    first_item = await create_stock(source_location, 6)
    second_item = await create_stock(other_location, 5)
    await create_stock(destination, 20, unit="litre")
    await create_stock(stranger_location, 100, headers=stranger)
    first_path = f"/api/inventory/items/{first_item}"
    second_path = f"/api/inventory/items/{second_item}"
    first_body = {"request_id": str(uuid4()), "location_id": destination, "amount": 3}
    second_body = {"request_id": str(uuid4()), "location_id": destination, "amount": 2}
    denied = await client.post(f"{first_path}/relocate", headers=auth, json={
        "request_id": str(uuid4()), "location_id": stranger_location, "amount": 1,
    })
    assert denied.status_code == 404
    first, retry, second = await asyncio.gather(
        client.post(f"{first_path}/relocate", headers=auth, json=first_body),
        client.post(f"{first_path}/relocate", headers=auth, json=first_body),
        client.post(f"{second_path}/relocate", headers=auth, json=second_body),
    )
    assert first.status_code == retry.status_code == second.status_code == 200, (first.text, retry.text, second.text)
    assert first.json() == retry.json()
    assert first.json()["destination_id"] == second.json()["destination_id"]

    result = (await client.get(f"{first_path}/locations", headers=auth)).json()
    assert result["can_relocate"]
    assert result["total"] == 11
    assert {position["location_id"]: position["quantity"] for position in result["positions"]} == {
        source_location: 3, other_location: 3, destination: 5,
    }
    large = await client.post(f"{first_path}/relocate", headers=auth, json={
        "request_id": str(uuid4()), "location_id": destination, "amount": 4,
    })
    assert large.status_code == 409
    assert (await client.get(f"{first_path}/locations", headers=auth)).json() == result


async def test_household_viewer_sees_stock_activity_but_cannot_adjust(client):
    owner = await _user(client, "home_stock_owner")
    editor = await _user(client, "home_stock_editor")
    viewer = await _user(client, "home_stock_viewer")
    group = await client.post("/api/groups", headers=owner, json={"name": "Home"})
    assert group.status_code == 201, group.text
    household_id = group.json()["id"]
    for username, role in (("home_stock_editor", "editor"), ("home_stock_viewer", "viewer")):
        member = await client.post(f"/api/groups/{household_id}/members", headers=owner, json={
            "username": username, "role": role,
        })
        assert member.status_code == 201, member.text
    created = await client.post("/api/items", headers=owner, json={
        "name": "Household drink", "household_id": household_id, "quantity": 3,
    })
    assert created.status_code == 201, created.text
    item_id = created.json()["id"]
    batch_path = f"/api/items/{item_id}/batches"
    batch = await client.post(batch_path, headers=owner, json={"quantity": 3})
    assert batch.status_code == 201
    assert len((await client.get(batch_path, headers=viewer)).json()) == 1
    denied = await client.post(f"/api/inventory/items/{item_id}/adjust", headers=viewer, json=_adjustment("use"))
    assert denied.status_code in (403, 404)
    used = await client.post(f"/api/inventory/items/{item_id}/adjust", headers=editor, json=_adjustment("use"))
    assert used.status_code == 200, used.text
    events = (await client.get("/api/inventory/activity", headers=viewer)).json()
    assert len(events) == 1 and events[0]["actor_name"] == "home_stock_editor" and events[0]["delta"] == -1
    assert not (await client.get(f"/api/inventory/items/{item_id}/locations", headers=viewer)).json()["can_relocate"]
