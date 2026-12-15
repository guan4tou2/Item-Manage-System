from datetime import timedelta
from uuid import uuid4

from app.clock import today_taipei
from app.services.expiry_scan import scan


async def sign_in(client, username):
    data = {"username": username, "password": "secret1234"}
    assert (await client.post("/api/auth/register", json={**data, "email": f"{username}@test.io"})).status_code == 201
    return (await client.post("/api/auth/login", json=data)).json()["access_token"]


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def group_with_member(client, owner, member_name, role):
    group = await client.post("/api/groups", headers=owner, json={"name": "Home"})
    assert group.status_code == 201
    group_id = group.json()["id"]
    membership = await client.post(f"/api/groups/{group_id}/members", headers=owner, json={
        "username": member_name, "role": role,
    })
    assert membership.status_code == 201
    return group_id, membership.json()["user_id"]


async def create_item(client, owner, **data):
    response = await client.post("/api/items", headers=owner, json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def batch(client, owner, item_id, quantity, expiry, **extra):
    response = await client.post(f"/api/items/{item_id}/batches", headers=owner, json={
        "quantity": quantity, "expiry_date": expiry.isoformat(), **extra,
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_partial_opening_changes_fefo_and_undo_restores_reminder(client, db_session):
    headers = auth(await sign_in(client, "food_owner"))
    item_id = await create_item(client, headers, name="Milk", unit="bottle")
    today = today_taipei()
    early = await batch(client, headers, item_id, 3, today + timedelta(days=4))
    late = await batch(client, headers, item_id, 5, today + timedelta(days=30))
    record_url = f"/api/home/items/{item_id}"
    opened = {
        "kind": "opened", "opened_on": today.isoformat(), "due_on": today.isoformat(),
        "batch_id": late, "opening_quantity": 2,
    }
    assert (await client.post(record_url, headers=headers, json={**opened, "batch_id": None})).status_code == 422
    opening = await client.post(record_url, headers=headers, json=opened)
    assert opening.status_code == 201
    opening_id = opening.json()
    assert (await client.post(record_url, headers=headers, json={**opened, "opening_quantity": 4})).status_code == 409
    food = (await client.get(f"{record_url}/food", headers=headers)).json()
    assert [(row["batch_id"], row["opening_id"], row["quantity"]) for row in food] == [
        (late, opening_id, 2), (early, None, 3), (late, None, 3),
    ]
    storage = await client.post(record_url, headers=headers, json={
        "kind": "storage", "due_on": today.isoformat(), "batch_id": late, "storage_zone": "chilled",
    })
    assert storage.status_code == 201
    food = (await client.get(f"{record_url}/food", headers=headers)).json()
    assert {row["storage_zone"] for row in food if row["batch_id"] == late} == {"chilled"}
    adjust_url = f"/api/inventory/items/{item_id}"
    used = await client.post(f"{adjust_url}/adjust", headers=headers, json={
        "request_id": str(uuid4()), "reason": "use", "amount": 3,
    })
    assert used.status_code == 200
    food = (await client.get(f"{record_url}/food", headers=headers)).json()
    assert [(row["batch_id"], row["quantity"]) for row in food] == [(early, 2), (late, 3)]
    history_url = f"/api/home/records?item_id={item_id}"
    opening_row = next(row for row in (await client.get(history_url, headers=headers)).json() if row["id"] == opening_id)
    assert opening_row["completed_at"] and opening_row["remaining_quantity"] == 0
    # Only the printed early-batch digest remains; the consumed opening's due notice was closed.
    await scan(db_session, today)
    notices = (await client.get("/api/notifications", headers=headers)).json()["items"]
    assert not any("家庭提醒已到期" in notice["title"] for notice in notices)
    undone = await client.post(f"{adjust_url}/undo/{used.json()['id']}", headers=headers)
    assert undone.status_code == 200
    opening_row = next(row for row in (await client.get(history_url, headers=headers)).json() if row["id"] == opening_id)
    assert opening_row["completed_at"] is None and opening_row["remaining_quantity"] == 2

    untracked = await client.post(f"/api/items/{item_id}/batches/disable", headers=headers)
    assert untracked.status_code == 200
    portions = (await client.get(f"{record_url}/food", headers=headers)).json()
    assert sum(row["quantity"] for row in portions) == 8
    assert all(row["storage_zone"] is None and row["batch_id"] is None for row in portions)
    history = (await client.get(history_url, headers=headers)).json()
    assert next(row for row in history if row["id"] == storage.json())["storage_zone"] == "chilled"


async def test_monthly_waste_snapshots_batch_cost_without_exposing_private_prices(client):
    owner = auth(await sign_in(client, "priced_owner"))
    guest = auth(await sign_in(client, "priced_guest"))
    group_id, _ = await group_with_member(client, owner, "priced_guest", "viewer")
    item_id = await create_item(client, owner, name="Tomato", household_id=group_id, hide_cost=True, hide_notes=True)
    today = today_taipei()
    batch_id = await batch(client, owner, item_id, 4, today, unit_cost="12.50", note="Private purchase note")
    guest_batches = (await client.get(f"/api/items/{item_id}/batches", headers=guest)).json()
    assert guest_batches[0]["unit_cost"] is None and guest_batches[0]["note"] is None
    movement = await client.post(f"/api/inventory/items/{item_id}/adjust", headers=owner, json={
        "request_id": str(uuid4()), "reason": "expired", "amount": 2,
    })
    assert movement.status_code == 200
    changed = await client.patch(f"/api/items/{item_id}/batches/{batch_id}", headers=owner, json={"unit_cost": "50.00"})
    assert changed.status_code == 200
    report = (await client.get("/api/home/food", headers=owner)).json()
    assert report["total_known_cost"] == "25.00"
    assert report["waste"][0]["cost"] == "25.00" and report["waste"][0]["quantity"] == 2
    shared = (await client.get("/api/home/food", headers=guest)).json()
    assert shared["total_known_cost"] is None and shared["waste"][0]["cost"] is None
    assert shared["waste"][0]["quantity"] == 2
    undone = await client.post(f"/api/inventory/items/{item_id}/undo/{movement.json()['id']}", headers=owner)
    assert undone.status_code == 200
    assert (await client.get("/api/home/food", headers=owner)).json()["waste"] == []


async def test_assigned_viewer_can_report_and_away_defaults_to_last_user(client, db_session):
    owner = auth(await sign_in(client, "chores_owner"))
    editor = auth(await sign_in(client, "chores_editor"))
    viewer = auth(await sign_in(client, "chores_viewer"))
    stranger = auth(await sign_in(client, "chores_stranger"))
    group_id, editor_id = await group_with_member(client, owner, "chores_editor", "editor")
    added = await client.post(f"/api/groups/{group_id}/members", headers=owner, json={
        "username": "chores_viewer", "role": "viewer",
    })
    assert added.status_code == 201
    viewer_id = added.json()["user_id"]
    item_id = await create_item(client, owner, name="Reusable container", household_id=group_id, quantity=3)
    movement = await client.post(f"/api/inventory/items/{item_id}/adjust", headers=editor, json={
        "request_id": str(uuid4()), "reason": "use",
    })
    assert movement.status_code == 200
    record_url = f"/api/home/items/{item_id}"
    today = today_taipei().isoformat()
    away = await client.post(record_url, headers=owner, json={"kind": "away", "due_on": today})
    assert away.status_code == 201
    rows = (await client.get("/api/home/records", headers=owner)).json()
    assert rows[0]["assignee_id"] == editor_id
    assert rows[0]["last_user_name"] == "chores_editor"
    record = await client.post(record_url, headers=owner, json={
        "kind": "maintenance", "due_on": today, "assignee_id": viewer_id,
    })
    assert record.status_code == 201
    record_id = record.json()
    endpoint = f"/api/home/records/{record_id}"
    assert (await client.post(f"{endpoint}/report", headers=stranger, json={"note": "x"})).status_code == 404
    assert (await client.post(f"{endpoint}/complete", headers=viewer)).status_code == 403
    assert (await scan(db_session)).emitted >= 1
    notices = (await client.get("/api/notifications", headers=viewer)).json()["items"]
    assert any("指派" in notice["title"] for notice in notices)
    assert any("家庭提醒已到期" in notice["title"] for notice in notices)
    assert (await client.post(f"{endpoint}/report", headers=viewer, json={"note": "Cleaned"})).status_code == 204
    records = (await client.get(f"/api/home/records?item_id={item_id}", headers=owner)).json()
    outcome = next(row for row in records if row["id"] == record_id)
    assert outcome["completion_note"] == "Cleaned" and outcome["completed_by_name"] == "chores_viewer"
    assert not outcome["can_report"] and outcome["completed_at"] is not None
    notices = (await client.get("/api/notifications", headers=owner)).json()["items"]
    assert any("已回報" in notice["title"] for notice in notices)


async def test_meals_use_available_ingredients_and_leave_expired_food_out(client):
    owner = auth(await sign_in(client, "recipe_owner"))
    today = today_taipei()
    await create_item(client, owner, name="Eggs", quantity=3)
    tomato_id = await create_item(client, owner, name="Tomato")
    await batch(client, owner, tomato_id, 2, today - timedelta(days=1))
    overview = (await client.get("/api/home/food", headers=owner)).json()
    assert overview["recipes"] == []
    assert [part["item_id"] for part in overview["expired"]] == [tomato_id]
    await batch(client, owner, tomato_id, 1, today)
    overview = (await client.get("/api/home/food", headers=owner)).json()
    assert [row["key"] for row in overview["recipes"]] == ["tomato_eggs"]
    assert [part["item_id"] for part in overview["priority"]] == [tomato_id]


async def test_backup_restores_opening_batch_binding_and_archived_storage(client):
    import json

    source = auth(await sign_in(client, "food_backup_source"))
    target = auth(await sign_in(client, "food_backup_target"))
    item_id = await create_item(client, source, name="Milk", unit="bottle")
    today = today_taipei()
    expiry = today + timedelta(days=10)
    active_batch = await batch(client, source, item_id, 4, expiry)
    old_batch = await batch(client, source, item_id, 2, expiry)
    uri = f"/api/home/items/{item_id}"
    for batch_id, zone in ((active_batch, "chilled"), (old_batch, "frozen")):
        moved = await client.post(uri, headers=source, json={
            "kind": "storage", "due_on": today.isoformat(), "storage_zone": zone, "batch_id": batch_id,
        })
        assert moved.status_code == 201
    removed = await client.delete(f"/api/items/{item_id}/batches/{old_batch}", headers=source)
    assert removed.status_code == 204
    opened = await client.post(uri, headers=source, json={
        "kind": "opened", "due_on": today.isoformat(), "opened_on": today.isoformat(),
        "batch_id": active_batch, "opening_quantity": 2,
    })
    assert opened.status_code == 201
    used = await client.post(f"/api/items/{item_id}/batches/{active_batch}/consume", headers=source, json={"quantity": 1})
    assert used.status_code == 200

    document = (await client.get("/api/backup/export", headers=source)).json()
    assert {row["kind"] for row in document["home_records"]} == {"storage", "storage_history", "opened"}
    restored = await client.post(
        "/api/backup/import", headers=target,
        files={"file": ("food-backup.json", json.dumps(document), "application/json")},
        data={"dry_run": "false"},
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["errors"] == []

    target_doc = (await client.get("/api/backup/export", headers=target)).json()
    restored_item = next(row["id"] for row in target_doc["items"] if row["name"] == "Milk")
    rows = (await client.get(f"/api/home/items/{restored_item}/food", headers=target)).json()
    assert [(row["quantity"], row["storage_zone"]) for row in rows] == [(1, "chilled"), (2, "chilled")]
    restored_batch = rows[0]["batch_id"]
    assert restored_batch is not None and restored_batch != active_batch
    restored_opening = next(row for row in target_doc["home_records"] if row["kind"] == "opened")
    assert restored_opening["opening_quantity"] == 2 and restored_opening["remaining_quantity"] == 1
    assert restored_opening["batch_id"] == restored_batch
    restored_storage = next(row for row in target_doc["home_records"] if row["kind"] == "storage_history")
    assert restored_storage["storage_zone"] == "frozen" and restored_storage["completed_at"]
