from datetime import timedelta

import pytest

from app.clock import today_taipei
from app.services.expiry_scan import scan


async def login(client, name):
    data = {"username": name, "password": "secret1234"}
    await client.post("/api/auth/register", json={**data, "email": f"{name}@t.io"})
    token = (await client.post("/api/auth/login", json=data)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def auth(client):
    return await login(client, "house")


async def test_record_visibility_recurrence_and_duplicate_resolution(client, auth):
    guest = await login(client, "guest")
    item = (await client.post("/api/items", headers=auth, json={"name": "Filter"})).json()
    path = f"/api/home/items/{item['id']}"
    today = today_taipei()
    data = {"kind": "maintenance", "due_on": today.isoformat(), "interval_days": 60}
    assert (await client.post(path, headers=guest, json=data)).status_code == 404
    rid = (await client.post(path, headers=auth, json=data)).json()
    records = "/api/home/records"
    assert (await client.get(records, headers=guest)).json() == []
    url = f"{records}/{rid}/complete"
    assert (await client.post(url, headers=guest)).status_code == 404
    assert (await client.post(url, headers=auth)).status_code == 204
    assert (await client.post(url, headers=auth)).status_code == 409
    rows = (await client.get(records, headers=auth)).json()
    assert len(rows) == 1 and rows[0]["due_on"] == (today + timedelta(days=60)).isoformat()
    history = (await client.get(f"{records}?item_id={item['id']}", headers=auth)).json()
    assert len(history) == 2 and history[1]["completed_at"]
    await client.delete(f"/api/items/{item['id']}", headers=auth)
    assert (await client.get(records, headers=auth)).json() == []


async def test_opened_and_return(client, auth, db_session):
    item = (await client.post("/api/items", headers=auth, json={"name": "Milk"})).json()
    path = f"/api/home/items/{item['id']}"
    today = today_taipei().isoformat()
    data = {"kind": "opened", "due_on": today}
    assert (await client.post(path, headers=auth, json=data)).status_code == 422
    rid = (await client.post(path, headers=auth, json={**data, "opened_on": today})).json()
    assert (await client.post(f"/api/home/records/{rid}/later", headers=auth)).status_code == 422
    assert (await scan(db_session)).emitted == 1
    assert (await scan(db_session)).emitted == 0
    data["kind"] = "away"
    rid = (await client.post(path, headers=auth, json=data)).json()
    assert (await client.post(path, headers=auth, json=data)).status_code == 409
    for action in ("later", "complete"):
        assert (await client.post(f"/api/home/records/{rid}/{action}", headers=auth)).status_code == 204
    assert (await client.get(f"/api/items/{item['id']}", headers=auth)).json()["quantity"] == 1


async def test_home_checklist(client, auth):
    data = {"title": "Travel", "entries": ["Passport", "Keys"]}
    lid = (await client.post("/api/home/checklists", headers=auth, json=data)).json()
    path = f"/api/lists/{lid}"
    entries = (await client.get(path, headers=auth)).json()["entries"]
    assert [entry["name"] for entry in entries] == data["entries"]
    await client.patch(f"{path}/entries/{entries[0]['id']}", headers=auth, json={"is_done": True})
    assert (await client.get(path, headers=auth)).json()["done_count"] == 1
    assert (await client.post(f"/api/home/checklists/{lid}/reset", headers=auth)).status_code == 204
    assert (await client.get(path, headers=auth)).json()["done_count"] == 0
