from datetime import timedelta
import json
from uuid import UUID

from sqlalchemy import update

from app.clock import TAIPEI, today_taipei
from app.db.base import _utcnow
from app.models.item import Item
from app.models.stocktake import Stocktake, StocktakeItem


async def _auth(client, username):
    data = {"username": username, "password": "secret1234"}
    assert (await client.post("/api/auth/register", json={**data, "email": username + "@example.com"})).status_code == 201
    logged_in = await client.post("/api/auth/login", json=data)
    return {"Authorization": f"Bearer {logged_in.json()['access_token']}"}


async def _create(client, headers, endpoint, **data):
    response = await client.post(f"/api/{endpoint}", headers=headers, json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _complete(client, headers, session_id):
    response = await client.post(f"/api/stocktakes/{session_id}/complete", headers=headers)
    assert response.status_code == 200, response.text


def _verification(item_id):
    return f"/api/inventory-review/items/{item_id}/verification"


async def test_only_completed_physical_stocktakes_verify_and_scope_is_owner_only(client, db_session):
    owner = await _auth(client, "review_owner")
    other = await _auth(client, "review_other")
    item = await _create(client, owner, "items", name="Kettle", quantity=2)
    never = await client.get(_verification(item), headers=owner)
    assert never.json()["state"] == "never"
    assert (await client.get(_verification(item), headers=other)).status_code == 404

    stocktake = await _create(client, owner, "stocktakes", name="Pantry")
    scan = await client.post(f"/api/stocktakes/{stocktake}/scan", headers=owner, json={"item_id": item, "actual_quantity": 2})
    assert scan.status_code == 200 and scan.json()["count_source"] == "online"
    assert scan.json()["counted_at"] == scan.json()["scanned_at"]
    assert (await client.get(_verification(item), headers=owner)).json()["state"] == "never"
    await _complete(client, owner, stocktake)
    recent = (await client.get(_verification(item), headers=owner)).json()
    assert recent["state"] == "recent" and recent["source"] == "online"
    assert recent["counted_on"] == today_taipei().isoformat()
    assert recent["at"] == scan.json()["counted_at"]
    changed = await client.patch(f"/api/items/{item}", headers=owner, json={"quantity": 3})
    assert changed.status_code == 200
    assert (await client.get(_verification(item), headers=owner)).json() == recent

    cancelled = await _create(client, owner, "stocktakes", name="Unfinished")
    assert (await client.post(f"/api/stocktakes/{cancelled}/scan", headers=owner, json={
        "item_id": item, "actual_quantity": 2,
    })).status_code == 200
    assert (await client.post(f"/api/stocktakes/{cancelled}/cancel", headers=owner)).status_code == 200
    assert (await client.get(_verification(item), headers=owner)).json() == recent

    # Rows with old formats may only have a formal submission timestamp.
    earlier = _utcnow() - timedelta(days=90)
    await db_session.execute(update(Stocktake).where(Stocktake.id == UUID(stocktake)).values(
        started_at=earlier - timedelta(days=1), completed_at=earlier + timedelta(hours=1),
    ))
    await db_session.execute(update(StocktakeItem).where(StocktakeItem.stocktake_id == UUID(stocktake)).values(
        scanned_at=earlier, counted_at=None, count_source=None,
    ))
    await db_session.commit()
    legacy = (await client.get(_verification(item), headers=owner)).json()
    assert legacy["state"] == "stale" and legacy["source"] == "recorded" and legacy["days_since"] == 90
    recent_broad = (await client.get(_verification(item), headers=owner, params={"stale_days": 180})).json()
    assert recent_broad["state"] == "recent"


async def test_offline_capture_survives_retry_and_personal_backup(client, db_session):
    owner = await _auth(client, "review_offline")
    target = await _auth(client, "review_restorer")
    item = await _create(client, owner, "items", name="Pantry rice", quantity=4)
    stocktake = await _create(client, owner, "stocktakes", name="Offline Pantry")
    captured = _utcnow() - timedelta(days=2)
    await db_session.execute(update(Stocktake).where(Stocktake.id == UUID(stocktake)).values(
        started_at=captured - timedelta(days=2),
    ))
    await db_session.commit()
    body = {"item_id": item, "actual_quantity": 4, "expected_quantity": 4, "counted_at": captured.astimezone(TAIPEI).isoformat()}
    endpoint = f"/api/stocktakes/{stocktake}/scan"
    scan = await client.post(endpoint, headers=owner, json=body)
    assert scan.status_code == 200 and scan.json()["count_source"] == "offline"
    assert (await client.post(endpoint, headers=owner, json=body)).json() == scan.json()
    await _complete(client, owner, stocktake)
    verification = (await client.get(_verification(item), headers=owner)).json()
    assert verification["source"] == "offline" and verification["days_since"] == 2
    assert verification["at"] < verification["recorded_at"]

    doc = (await client.get("/api/backup/export", headers=owner)).json()
    count = doc["stocktakes"][0]["items"][0]
    assert count["count_source"] == "offline" and count["counted_at"][:10] == captured.date().isoformat()
    restored = await client.post("/api/backup/import", headers=target, files={
        "file": ("review.json", json.dumps(doc), "application/json"),
    }, data={"dry_run": "false"})
    assert restored.status_code == 200 and restored.json()["errors"] == []
    state = (await client.get("/api/inventory-review", headers=target)).json()
    assert state["items"][0]["verification"] == verification


async def test_review_filters_diagnose_without_mutating_items_or_leaking_foreign_rows(client, db_session):
    owner = await _auth(client, "review_integrity")
    outsider = await _auth(client, "review_outsider")
    a = await _create(client, owner, "items", name="Boxes", quantity=2, barcode="12345678", min_quantity=5, target_quantity=2)
    b = await _create(client, owner, "items", name="Pantry Boxes", quantity=1, barcode="12345678")
    c = await _create(client, outsider, "items", name="Unrelated", quantity=3, barcode="12345678")
    zero = await _create(client, owner, "items", name="Empty but valid", quantity=0)
    category = await _create(client, outsider, "categories", name="Other household's classification")
    await db_session.execute(update(Item).where(Item.id == UUID(zero)).values(category_id=category))
    await db_session.commit()
    batch = await client.post(f"/api/items/{b}/batches", headers=owner, json={"quantity": 3})
    assert batch.status_code == 201
    await db_session.execute(update(Item).where(Item.id == UUID(b)).values(quantity=1))
    await db_session.commit()

    response = await client.get("/api/inventory-review", headers=owner, params={"issue": "quantity_anomaly"})
    assert response.status_code == 200, response.text
    review = response.json()
    assert review["total"] == 2 and review["counts"]["duplicate_barcode"] == 2
    assert {item["id"]: item["quantity_anomalies"] for item in review["items"]} == {
        a: ["stock_settings"], b: ["batch_mismatch"],
    }
    broken = (await client.get("/api/inventory-review", headers=owner, params={"issue": "broken_links"})).json()
    assert broken["total"] == 1 and broken["items"][0]["broken_links"] == ["category"]
    assert "missing_category" not in broken["items"][0]["issues"]
    assert broken["items"][0]["id"] == zero
    duplicates = (await client.get("/api/inventory-review", headers=owner, params={"issue": "duplicate_barcode", "per_page": 1, "page": 2})).json()
    assert len(duplicates["items"]) == 1 and duplicates["items"][0]["id"] != c
    invisible = (await client.get("/api/inventory-review", headers=outsider, params={"issue": "duplicate_barcode"})).json()
    assert invisible["total"] == 0
    assert (await client.get(f"/api/items/{b}", headers=owner)).json()["quantity"] == 1


async def test_online_household_scan_with_version_guard_records_server_capture(client):
    owner = await _auth(client, "review_shared_owner")
    household = await _create(client, owner, "groups", name="Household")
    item = await _create(client, owner, "items", name="Shared tea", quantity=3, household_id=household)
    stocktake = await _create(client, owner, "stocktakes", name="Shared count", household_id=household)
    capture = await client.post(f"/api/stocktakes/{stocktake}/scan", headers=owner, json={
        "item_id": item, "actual_quantity": 3, "expected_quantity": 3,
    })
    assert capture.status_code == 200, capture.text
    assert capture.json()["count_source"] == "online"
    assert capture.json()["counted_at"] == capture.json()["scanned_at"]
    await _complete(client, owner, stocktake)
    assert (await client.get(_verification(item), headers=owner)).json()["source"] == "online"
