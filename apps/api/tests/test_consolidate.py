import asyncio
import json
from uuid import uuid4

import pytest


async def _auth(client, name):
    password = "secret1234"
    assert (await client.post("/api/auth/register", json={
        "email": f"{name}@example.com", "username": name, "password": password,
    })).status_code == 201
    response = await client.post("/api/auth/login", json={"username": name, "password": password})
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def _item(client, auth, name, **extra):
    response = await client.post("/api/items", headers=auth, json={"name": name, **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _path(item_id):
    return f"/api/consolidate/items/{item_id}"


@pytest.mark.parametrize("test_engine", ["consolidation.db"], indirect=True)
async def test_merge_is_atomic_keeps_history_search_and_undo(client):
    owner = await _auth(client, "merge_owner")
    other = await _auth(client, "merge_stranger")
    source = await _item(client, owner, "Porridge oats", barcode="12345678", quantity=3, notes="Old lot")
    target = await _item(client, owner, "Rolled oats", barcode="12345678", quantity=5)
    stranger = await _item(client, other, "Porridge oats", barcode="12345678", quantity=20)
    alias = await client.post(f"{_path(source)}/aliases", headers=owner, json={"name": "Ｏａｔｍｅａｌ"})
    assert alias.status_code == 201
    q = await client.get("/api/items", headers=owner, params={"q": "oatmeal"})
    assert [row["id"] for row in q.json()["items"]] == [source]

    pairs = (await client.get("/api/consolidate/duplicates", headers=owner)).json()
    assert {pairs[0]["first"]["id"], pairs[0]["second"]["id"]} == {source, target}
    assert len(pairs) == 1 and stranger not in json.dumps(pairs)
    await client.patch(f"/api/items/{source}", headers=owner, json={"quantity": 4})
    body = {"source_id": source, "request_id": str(uuid4())}
    assert (await client.post(f"{_path(target)}/merge", headers=other, json=body)).status_code == 404
    first, retry = await asyncio.gather(
        client.post(f"{_path(target)}/merge", headers=owner, json=body),
        client.post(f"{_path(target)}/merge", headers=owner, json=body),
    )
    assert first.status_code == retry.status_code == 200
    assert first.json() == retry.json()
    assert first.json()["can_undo"]
    assert (await client.get(f"/api/items/{target}", headers=owner)).json()["quantity"] == 9
    assert (await client.get(f"/api/items/{source}", headers=owner)).status_code == 404
    assert (await client.post(f"/api/items/{source}/restore", headers=owner)).status_code == 404
    for query in ("oatmeal", "Porridge oats"):
        results = await client.get("/api/items", headers=owner, params={"q": query})
        assert [row["id"] for row in results.json()["items"]] == [target]

    event = f"{_path(target)}/merges/{first.json()['id']}"
    history = await client.get(f"{event}/history", headers=owner)
    assert history.json()["note"] == "Old lot"
    assert {(row["old_quantity"], row["new_quantity"]) for row in history.json()["quantity_logs"]} == {(3, 4), (4, 0)}
    assert (await client.get(f"{event}/history", headers=other)).status_code == 404
    undone = await client.post(f"{event}/undo", headers=owner)
    assert undone.status_code == 200 and undone.json()["reversed_at"]
    assert (await client.get(f"/api/items/{target}", headers=owner)).json()["quantity"] == 5
    assert (await client.get(f"/api/items/{source}", headers=owner)).json()["quantity"] == 4


async def test_merge_blocks_loan_and_undo_blocks_a_later_stock_change(client):
    owner = await _auth(client, "merge_guard")
    source = await _item(client, owner, "Bottle", quantity=3)
    target = await _item(client, owner, "Bottle", quantity=4)
    loan = await client.post(f"/api/items/{source}/loans", headers=owner, json={"borrower_label": "Neighbor", "quantity": 1})
    assert loan.status_code == 201, loan.text
    body = {"source_id": source, "request_id": str(uuid4())}
    blocked = await client.post(f"{_path(target)}/merge", headers=owner, json=body)
    assert blocked.status_code == 409 and blocked.json()["detail"] == "quantity_reserved_by_loans"
    returned = await client.post(f"/api/items/{source}/loans/{loan.json()['id']}/return", headers=owner)
    assert returned.status_code == 200
    merged = await client.post(f"{_path(target)}/merge", headers=owner, json=body)
    assert merged.status_code == 200, merged.text
    await client.patch(f"/api/items/{target}", headers=owner, json={"quantity": 6})
    refused = await client.post(f"{_path(target)}/merges/{merged.json()['id']}/undo", headers=owner)
    assert refused.status_code == 409 and refused.json()["detail"] == "merge_changed"
    assert (await client.get(f"/api/items/{target}", headers=owner)).json()["quantity"] == 6


async def test_fractional_stock_rescale_exact_deduction_and_backup(client):
    owner = await _auth(client, "portion_owner")
    target = await _auth(client, "portion_restore")
    bottle = await _item(client, owner, "Vinegar", unit="bottle", quantity=3, min_quantity=1, target_quantity=4, cost="6.00")
    changed = await client.patch(f"{_path(bottle)}/measure", headers=owner, json={
        "label": "bottle", "factor": 2, "rescale_to_unit": "half-bottle",
    })
    assert changed.status_code == 204, changed.text
    row = (await client.get(f"/api/items/{bottle}", headers=owner)).json()
    assert (row["quantity"], row["unit"], row["min_quantity"], row["target_quantity"], row["pack_size"], row["cost"]) == (
        6, "half-bottle", 2, 8, 2, "3.00",
    )
    request = {"amount": "0.5", "reason": "use", "request_id": str(uuid4())}
    used = await client.post(f"{_path(bottle)}/portion", headers=owner, json=request)
    replay = await client.post(f"{_path(bottle)}/portion", headers=owner, json={**request, "amount": "0.50"})
    assert used.json() == replay.json() and used.json()["quantity"] == 5 and used.json()["delta"] == -1
    too_small = await client.post(f"{_path(bottle)}/portion", headers=owner, json={
        **request, "request_id": str(uuid4()), "amount": "0.2",
    })
    assert too_small.status_code == 422 and too_small.json()["detail"] == "portion_below_precision"
    returned = await client.post(f"/api/inventory/items/{bottle}/undo/{used.json()['id']}", headers=owner)
    assert returned.json()["quantity"] == 6

    rice = await _item(client, owner, "Rice", quantity=5000, unit="g")
    configured = await client.patch(f"{_path(rice)}/measure", headers=owner, json={"label": "kg", "factor": 1000})
    assert configured.status_code == 204
    added = await client.post(f"{_path(rice)}/aliases", headers=owner, json={"name": "白米"})
    assert added.status_code == 201
    used = await client.post(f"{_path(rice)}/portion", headers=owner, json={
        "amount": "2.5", "reason": "use", "request_id": str(uuid4()),
    })
    assert used.json()["quantity"] == 2500 and used.json()["delta"] == -2500

    document = (await client.get("/api/backup/export", headers=owner)).json()
    assert document["format_version"] == 6
    restored = await client.post("/api/backup/import", headers=target, files={
        "file": ("food-units.json", json.dumps(document), "application/json"),
    }, data={"dry_run": "false"})
    assert restored.json()["errors"] == []
    results = await client.get("/api/items", headers=target, params={"q": "白米"})
    row = results.json()["items"][0]
    assert row["quantity"] == 2500 and row["unit"] == "g"
    configuration = (await client.get(_path(row["id"]), headers=target)).json()
    assert configuration["measure_label"] == "kg" and configuration["measure_factor"] == 1000
