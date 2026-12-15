import json
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest


async def login(client, name):
    data = {"username": name, "password": "secret1234"}
    await client.post("/api/auth/register", json={**data, "email": f"{name}@t.io"})
    token = (await client.post("/api/auth/login", json=data)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def auth(client):
    return await login(client, "residents")


async def create(client, auth, route="/api/items", **kwargs):
    result = await client.post(route, headers=auth, json=kwargs)
    assert result.is_success, result.text
    return result.json()["id"]


async def test_multiple_loans_reserved_until_return(client, auth):
    item = await create(client, auth, name="chairs", quantity=4)
    path = f"/api/items/{item}/loans"
    lid = await create(client, auth, path, borrower_label="A", quantity=3)
    await create(client, auth, path, borrower_label="B")
    assert (await client.post(path, headers=auth, json={"borrower_label": "C"})).status_code == 409
    assert (await client.patch(f"/api/items/{item}", headers=auth, json={"quantity": 3})).status_code == 409
    result = (await client.post(f"{path}/{lid}/return?quantity=2", headers=auth)).json()
    assert result["returned_quantity"] == 2 and not result["returned_at"]
    assert (await client.post(f"{path}/{lid}/return?quantity=2", headers=auth)).status_code == 409
    assert (await client.patch(f"/api/items/{item}", headers=auth, json={"quantity": 2})).is_success
    assert (await client.post(f"{path}/{lid}/return", headers=auth)).json()["returned_at"]


async def test_asset_file_conflict_and_backup(client, auth):
    guest = await login(client, "guest")
    item = await create(client, auth, name="heater")
    supply = await create(client, auth, name="adapter")
    path = f"/api/living/assets/{item}"
    data = {"serial": "01234", "linked": [supply], "events": [{"day": "2026-01-01", "kind": "repair"}]}
    payload = {"data": data, "version": 0}
    assert (await client.put(path, headers=auth, json=payload)).status_code == 204
    assert (await client.put(path, headers=auth, json=payload)).status_code == 409
    assert (await client.get(path, headers=guest)).status_code == 404
    assert (await client.get(path, headers=auth)).json()["version"] == 1
    doc = (await client.get("/api/backup/export", headers=auth)).json()
    response = await client.post("/api/backup/import", headers=guest,
        files={"file": ("backup.json", json.dumps(doc), "application/json")},
        data={"mode": "replace", "dry_run": "false", "confirm": "REPLACE"})
    assert response.is_success, response.text
    items = (await client.get("/api/items", headers=guest)).json()["items"]
    ids = {i["name"]: i["id"] for i in items}
    restored = (await client.get("/api/living/assets/" + ids["heater"], headers=guest)).json()["data"]
    assert restored["serial"] == "01234" and restored["linked"] == [ids["adapter"]]
    assert restored["events"][0]["kind"] == "repair"


async def test_search_and_unpack_scope(client, auth):
    guest = await login(client, "guest")
    src = await create(client, auth, "/api/locations", name="Blue box")
    sub = await create(client, auth, "/api/locations", name="Envelope", parent_id=src)
    item = await create(client, auth, name="Blue polo", location_id=src)
    keep = await create(client, auth, name="Photo", location_id=sub)
    search = "/api/living/search?q=blue"
    assert {r["kind"] for r in (await client.get(search, headers=auth)).json()} == {"item", "place"}
    assert not (await client.get(search, headers=guest)).json()
    path = f"/api/living/unpack/{src}"
    assert (await client.post(path, headers=guest, json={"destination": None})).status_code == 404
    assert (await client.post(path, headers=auth, json={"destination": None})).json() == 1
    assert (await client.get(f"/api/items/{item}", headers=auth)).json()["location"] is None
    assert (await client.get(f"/api/items/{keep}", headers=auth)).json()["location"]["id"] == sub


async def test_review_undo_and_low_event(client, auth, monkeypatch):
    item = await create(client, auth, name="milk", quantity=3, min_quantity=3)
    webhook = AsyncMock()
    monkeypatch.setattr("app.services.webhooks_service.dispatch", webhook)
    path = f"/api/inventory/items/{item}"
    command = {"reason": "use", "request_id": str(uuid4())}
    for _ in range(2):
        assert (await client.post(path + "/adjust", headers=auth, json=command)).is_success
    assert len([c for c in webhook.await_args_list if c.args[2] == "inventory.low"]) == 1
    rows = (await client.get("/api/living/review", headers=auth)).json()
    assert {r["kind"] for r in rows} == {"low", "undo"}
    movement = next(r["movement"] for r in rows if r["kind"] == "undo")
    assert (await client.post(path + "/undo/" + movement, headers=auth)).is_success
    assert (await client.get("/api/living/review", headers=auth)).json() == []

async def test_search_alias_location_and_net_stock(client, auth):
    place = await create(client, auth, "/api/locations", name="study")
    item = await create(client, auth, name="chairs", quantity=5, location_id=place)
    await create(client, auth, f"/api/items/{item}/loans", borrower_label="A", quantity=2)
    alias = await client.post(f"/api/consolidate/items/{item}/aliases", headers=auth, json={"name": "seats"})
    assert alias.is_success, alias.text
    search = (await client.get("/api/living/search?q=Seats", headers=auth)).json()
    assert len(search) == 1 and search[0]["available"] == 3 and search[0]["context"] == "study"
    guest = await login(client, "visitor")
    assert not (await client.get("/api/living/search?q=seats", headers=guest)).json()
    path = f"/api/living/availability/{item}"
    assert (await client.get(path, headers=guest)).status_code == 404
    assert (await client.get(path, headers=auth)).json()["on_loan"] == 2


async def test_linked_maintenance_counts_once_with_rollback(client, auth):
    guest = await login(client, "guest")
    machine = await create(client, auth, name="Air cleaner")
    part = await create(client, auth, name="Filter", quantity=2)
    payload = {"version": 0, "data": {"linked": [part], "purchase_total": 12300,
                                     "compatibility": "AA", "contact": "service"}}
    assert (await client.put(f"/api/living/assets/{machine}", headers=auth, json=payload)).is_success
    response = await client.post(f"/api/home/items/{machine}", headers=auth,
        json={"kind": "maintenance", "due_on": "2026-01-20", "interval_days": 60})
    record = response.json()
    path = f"/api/home/maintenance/{record}/use"
    body = {"supply_id": part, "amount": 1}
    assert (await client.post(path, headers=guest, json=body)).status_code == 404
    assert (await client.post(path, headers=auth, json=dict(body, amount=3))).is_client_error
    check = (await client.get("/api/home/records", headers=auth)).json()
    assert len(check) == 1 and check[0]["id"] == record and check[0]["can_use_supply"]
    assert (await client.post(path, headers=auth, json=body)).status_code == 204
    assert (await client.post(path, headers=auth, json=body)).status_code == 409
    check = (await client.get("/api/home/records", headers=auth)).json()
    assert len(check) == 1 and check[0]["id"] != record
    assert (await client.get(f"/api/items/{part}", headers=auth)).json()["quantity"] == 1


async def test_checklist_schedules_private_review(client, auth):
    item = await create(client, auth, name="Go bag")
    body = {"title": "Recheck supplies", "entries": ["Water", "Radio"],
            "review": {"item_id": item, "due_on": "2027-03-01", "interval_days": 90}}
    other = await login(client, "other")
    assert (await client.post("/api/home/checklists", headers=other, json=body)).status_code == 404
    assert (await client.post("/api/home/checklists", headers=auth, json=body)).is_success
    row, = (await client.get("/api/home/records", headers=auth)).json()
    assert row["note"] == body["title"] and row["interval_days"] == 90
