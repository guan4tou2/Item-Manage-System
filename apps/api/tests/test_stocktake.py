from __future__ import annotations

import asyncio
from datetime import timedelta

import pytest

from app.clock import today_taipei


@pytest.fixture
async def auth(client):
    await client.post("/api/auth/register", json={"email": "s@t.io", "username": "s_user", "password": "secret1234"})
    r = await client.post("/api/auth/login", json={"username": "s_user", "password": "secret1234"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_full_stocktake_flow(client, auth):
    # Create items
    a = (await client.post("/api/items", headers=auth, json={"name": "A", "quantity": 10})).json()
    b = (await client.post("/api/items", headers=auth, json={"name": "B", "quantity": 5})).json()

    # Start stocktake
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Q1 盤點"})).json()
    assert st["status"] == "open"
    sid = st["id"]

    # Scan: A actual=8, B actual=5 (match)
    await client.post(f"/api/stocktakes/{sid}/scan", headers=auth, json={"item_id": a["id"], "actual_quantity": 8})
    await client.post(f"/api/stocktakes/{sid}/scan", headers=auth, json={"item_id": b["id"], "actual_quantity": 5})

    # Get detail — discrepancy 1
    detail = (await client.get(f"/api/stocktakes/{sid}", headers=auth)).json()
    assert detail["item_count"] == 2
    assert detail["discrepancy_count"] == 1

    # Complete — applies deltas
    completed = (await client.post(f"/api/stocktakes/{sid}/complete", headers=auth)).json()
    assert completed["status"] == "completed"

    # Verify A now has quantity 8 and a quantity log
    fresh_a = (await client.get(f"/api/items/{a['id']}", headers=auth)).json()
    assert fresh_a["quantity"] == 8
    logs = (await client.get(f"/api/items/{a['id']}/quantity-logs", headers=auth)).json()
    assert any(l["old_quantity"] == 10 and l["new_quantity"] == 8 for l in logs)


async def test_stocktake_cancel(client, auth):
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "cancelled"})).json()
    r = await client.post(f"/api/stocktakes/{st['id']}/cancel", headers=auth)
    assert r.status_code == 200
    assert r.json()["status"] == "cancelled"


async def test_offline_scan_rejects_changed_baseline_and_replay_is_stable(client, auth):
    item = (await client.post("/api/items", headers=auth, json={"name": "Offline", "quantity": 10})).json()
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Offline count"})).json()
    url = f"/api/stocktakes/{st['id']}/scan"
    payload = {"item_id": item["id"], "expected_quantity": 10, "actual_quantity": 8, "note": None}
    await client.patch(f"/api/items/{item['id']}", headers=auth, json={"quantity": 11})
    changed = await client.post(url, headers=auth, json=payload)
    assert changed.status_code == 409
    assert changed.json()["detail"]["code"] == "stocktake_baseline_changed"
    assert (await client.get(f"/api/stocktakes/{st['id']}", headers=auth)).json()["items"] == []
    payload["expected_quantity"] = 11
    first = await client.post(url, headers=auth, json=payload)
    replay = await client.post(url, headers=auth, json=payload)
    assert first.status_code == replay.status_code == 200
    assert first.json() == replay.json()


async def test_offline_recount_requires_current_scan_version(client, auth):
    item = (await client.post("/api/items", headers=auth, json={"name": "Rice", "quantity": 4})).json()
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Kitchen"})).json()
    url = f"/api/stocktakes/{st['id']}/scan"
    first = (await client.post(url, headers=auth, json={"item_id": item["id"], "actual_quantity": 2})).json()
    offline = {"item_id": item["id"], "expected_quantity": 4, "actual_quantity": 3,
               "base_updated_at": item["updated_at"]}
    conflict = await client.post(url, headers=auth, json=offline)
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["current_count"] == 2
    offline["base_scanned_at"] = first["scanned_at"]
    assert (await client.post(url, headers=auth, json=offline)).status_code == 200
    offline["actual_quantity"] = 1
    assert (await client.post(url, headers=auth, json=offline)).status_code == 409


async def test_scan_on_closed_stocktake_409(client, auth):
    item = (await client.post("/api/items", headers=auth, json={"name": "X"})).json()
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "closed"})).json()
    await client.post(f"/api/stocktakes/{st['id']}/cancel", headers=auth)
    r = await client.post(
        f"/api/stocktakes/{st['id']}/scan", headers=auth,
        json={"item_id": item["id"], "actual_quantity": 1},
    )
    assert r.status_code == 409


async def test_stocktake_tracked_positive_delta_creates_batch(client, auth):
    item = (
        await client.post("/api/items", headers=auth, json={"name": "T", "quantity": 5})
    ).json()
    setup = await client.post(f"/api/items/{item['id']}/batches", headers=auth, json={})
    assert setup.status_code == 201

    st = (
        await client.post("/api/stocktakes", headers=auth, json={"name": "批次盤點"})
    ).json()
    await client.post(
        f"/api/stocktakes/{st['id']}/scan",
        headers=auth,
        json={"item_id": item["id"], "actual_quantity": 8},
    )
    done = await client.post(f"/api/stocktakes/{st['id']}/complete", headers=auth)
    assert done.status_code == 200

    fresh = (await client.get(f"/api/items/{item['id']}", headers=auth)).json()
    assert fresh["quantity"] == 8

    batches = (
        await client.get(f"/api/items/{item['id']}/batches", headers=auth)
    ).json()
    assert len(batches) == 2
    added = next(b for b in batches if b["note"] and b["note"].startswith("stocktake:"))
    assert added["quantity"] == 3
    assert added["expiry_date"] is None
    assert sum(b["quantity"] for b in batches if not b["is_depleted"]) == 8

    logs = (
        await client.get(f"/api/items/{item['id']}/quantity-logs", headers=auth)
    ).json()
    assert any(
        "stocktake:" in (l.get("reason") or "")
        and l["old_quantity"] == 5
        and l["new_quantity"] == 8
        for l in logs
    )


async def test_stocktake_tracked_negative_delta_consumes_fefo(client, auth):
    item = (
        await client.post("/api/items", headers=auth, json={"name": "F", "quantity": 0})
    ).json()
    early = (
        await client.post(
            f"/api/items/{item['id']}/batches",
            headers=auth,
            json={
                "quantity": 2,
                "expiry_date": (today_taipei() + timedelta(days=3)).isoformat(),
            },
        )
    ).json()
    late = (
        await client.post(
            f"/api/items/{item['id']}/batches",
            headers=auth,
            json={
                "quantity": 3,
                "expiry_date": (today_taipei() + timedelta(days=30)).isoformat(),
            },
        )
    ).json()

    st = (
        await client.post("/api/stocktakes", headers=auth, json={"name": "批次盤點2"})
    ).json()
    await client.post(
        f"/api/stocktakes/{st['id']}/scan",
        headers=auth,
        json={"item_id": item["id"], "actual_quantity": 2},
    )
    done = await client.post(f"/api/stocktakes/{st['id']}/complete", headers=auth)
    assert done.status_code == 200

    fresh = (await client.get(f"/api/items/{item['id']}", headers=auth)).json()
    assert fresh["quantity"] == 2

    batches = (
        await client.get(f"/api/items/{item['id']}/batches", headers=auth)
    ).json()
    by_id = {b["id"]: b for b in batches}
    assert by_id[early["id"]]["is_depleted"] is True
    assert by_id[early["id"]]["quantity"] == 0
    assert by_id[late["id"]]["quantity"] == 2
    assert sum(b["quantity"] for b in batches if not b["is_depleted"]) == 2

    logs = (
        await client.get(f"/api/items/{item['id']}/quantity-logs", headers=auth)
    ).json()
    assert any(
        "stocktake:" in (l.get("reason") or "")
        and l["old_quantity"] == 5
        and l["new_quantity"] == 2
        for l in logs
    )


@pytest.mark.parametrize("tracked", [False, True])
async def test_completion_preserves_stock_received_after_scan(client, auth, tracked):
    item = (await client.post("/api/items", headers=auth, json={"name": "A", "quantity": 10})).json()
    item_url = f"/api/items/{item['id']}"
    if tracked:
        assert (await client.post(f"{item_url}/batches", headers=auth, json={})).status_code == 201
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Count"})).json()
    url = f"/api/stocktakes/{st['id']}"
    scan = await client.post(f"{url}/scan", headers=auth, json={"item_id": item["id"], "actual_quantity": 8})
    assert scan.json()["expected_quantity"] == 10

    if tracked:
        received = await client.post(f"{item_url}/batches", headers=auth, json={"quantity": 5})
        assert received.status_code == 201
    else:
        received = await client.patch(item_url, headers=auth, json={"quantity": 15})
        assert received.status_code == 200

    assert (await client.post(f"{url}/complete", headers=auth)).status_code == 200
    assert (await client.get(item_url, headers=auth)).json()["quantity"] == 13
    logs = (await client.get(f"{item_url}/quantity-logs", headers=auth)).json()
    assert (logs[0]["old_quantity"], logs[0]["new_quantity"]) == (15, 13)
    if tracked:
        batches = (await client.get(f"{item_url}/batches", headers=auth)).json()
        assert sum(b["quantity"] for b in batches) == 13


async def test_failed_completion_can_be_recounted_and_retried(client, auth):
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Count"})).json()
    url = f"/api/stocktakes/{st['id']}"
    items = []
    for name in ("A", "B"):
        item = (await client.post("/api/items", headers=auth, json={"name": name, "quantity": 5})).json()
        items.append(item["id"])
    # Completion locks items in id order. Make sure a valid batch adjustment is staged first.
    tracked, short = sorted(items)
    tracked_url = f"/api/items/{tracked}"
    assert (await client.post(f"{tracked_url}/batches", headers=auth, json={})).status_code == 201
    for item_id in (tracked, short):
        result = await client.post(f"{url}/scan", headers=auth, json={"item_id": item_id, "actual_quantity": 2})
        assert result.status_code == 200
    assert (await client.patch(f"/api/items/{short}", headers=auth, json={"quantity": 1})).status_code == 200

    conflict = await client.post(f"{url}/complete", headers=auth)
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == {"code": "stocktake_insufficient_quantity", "item_id": short}
    assert (await client.get(url, headers=auth)).json()["status"] == "open"
    assert (await client.get(tracked_url, headers=auth)).json()["quantity"] == 5
    batches = (await client.get(f"{tracked_url}/batches", headers=auth)).json()
    assert [batch["quantity"] for batch in batches] == [5]
    assert (await client.get(f"{tracked_url}/quantity-logs", headers=auth)).json() == []

    recount = await client.post(f"{url}/scan", headers=auth, json={"item_id": short, "actual_quantity": 1})
    assert recount.json()["expected_quantity"] == 1
    assert (await client.post(f"{url}/complete", headers=auth)).status_code == 200
    assert (await client.post(f"{url}/complete", headers=auth)).status_code == 409
    assert (await client.get(tracked_url, headers=auth)).json()["quantity"] == 2
    logs = (await client.get(f"{tracked_url}/quantity-logs", headers=auth)).json()
    assert [(log["old_quantity"], log["new_quantity"]) for log in logs] == [(5, 2)]


async def test_deleted_scanned_item_reports_conflict_and_session_can_be_cancelled(client, auth):
    item = (await client.post("/api/items", headers=auth, json={"name": "A", "quantity": 5})).json()
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Count"})).json()
    url = f"/api/stocktakes/{st['id']}"
    assert (await client.post(f"{url}/scan", headers=auth, json={"item_id": item["id"], "actual_quantity": 4})).status_code == 200
    assert (await client.delete(f"/api/items/{item['id']}", headers=auth)).status_code == 204
    conflict = await client.post(f"{url}/complete", headers=auth)
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == {"code": "stocktake_item_unavailable", "item_id": item["id"]}
    assert (await client.post(f"{url}/cancel", headers=auth)).json()["status"] == "cancelled"


@pytest.mark.parametrize("test_engine", ["parallel.db"], indirect=True)
async def test_concurrent_completions_apply_the_count_once(client, auth):
    item = (await client.post("/api/items", headers=auth, json={"name": "A", "quantity": 5})).json()
    st = (await client.post("/api/stocktakes", headers=auth, json={"name": "Count"})).json()
    url = f"/api/stocktakes/{st['id']}"
    scan = await client.post(f"{url}/scan", headers=auth, json={"item_id": item["id"], "actual_quantity": 4})
    assert scan.status_code == 200

    results = await asyncio.gather(*(client.post(f"{url}/complete", headers=auth) for _ in range(2)))
    assert sorted(result.status_code for result in results) == [200, 409]
    item_url = f"/api/items/{item['id']}"
    assert (await client.get(item_url, headers=auth)).json()["quantity"] == 4
    logs = (await client.get(f"{item_url}/quantity-logs", headers=auth)).json()
    assert [(log["old_quantity"], log["new_quantity"]) for log in logs] == [(5, 4)]


async def test_overlapping_stocktakes_require_a_new_count(client, auth):
    item = (await client.post("/api/items", headers=auth, json={"name": "A", "quantity": 10})).json()
    item_url = f"/api/items/{item['id']}"
    counts = []
    for name in ("Morning", "Shelf"):
        st = (await client.post("/api/stocktakes", headers=auth, json={"name": name})).json()
        url = f"/api/stocktakes/{st['id']}"
        scan = await client.post(f"{url}/scan", headers=auth, json={"item_id": item["id"], "actual_quantity": 8})
        assert scan.json()["expected_quantity"] == 10
        counts.append(url)

    first, second = counts
    assert (await client.post(f"{first}/complete", headers=auth)).status_code == 200
    conflict = await client.post(f"{second}/complete", headers=auth)
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == {"code": "stocktake_recount_required", "item_id": item["id"]}
    assert (await client.get(item_url, headers=auth)).json()["quantity"] == 8

    recount = await client.post(f"{second}/scan", headers=auth, json={"item_id": item["id"], "actual_quantity": 7})
    assert recount.json()["expected_quantity"] == 8
    receipt = await client.patch(item_url, headers=auth, json={"quantity": 13})
    assert receipt.status_code == 200
    assert (await client.post(f"{second}/complete", headers=auth)).status_code == 200
    assert (await client.get(item_url, headers=auth)).json()["quantity"] == 12
