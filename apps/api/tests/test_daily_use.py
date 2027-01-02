from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest

from app.clock import today_taipei
from app.models.daily_use import DailyUse
from app.services import daily_use_service as svc
from app.services.daily_use_bottles import Change
from app.services.daily_use_service import amount_left, first_unfinished

START = date(2027, 1, 1)


def _plan(per_day="2", unit_amount=60, remaining="120"):
    return DailyUse(
        per_day=Decimal(per_day), dose_unit="粒", unit_amount=unit_amount, remaining=Decimal(remaining),
        counted_at=datetime(2027, 1, 1, 4, tzinfo=UTC),
    )


def _on(days):
    return START + timedelta(days=days)


@pytest.mark.parametrize(("days", "expected"), [(0, 120), (1, 118), (59, 2), (60, 0), (400, 0)])
def test_amount_goes_down_every_day_and_stops_at_zero(days, expected):
    assert amount_left(_plan(), [], quantity=2, today=_on(days)) == expected


def test_a_clock_set_back_does_not_add_stock():
    assert amount_left(_plan(), [], quantity=2, today=_on(-3)) == 120


def test_taking_an_empty_bottle_off_the_count_is_not_subtracted_twice():
    # 30 天吃完第一瓶，按「取用 1」：剩下的那一瓶還是滿的
    changes = [Change(_on(30), 2, 1)]
    assert amount_left(_plan(), changes, quantity=1, today=_on(30)) == 60


def test_giving_away_a_full_bottle_caps_what_is_left():
    changes = [Change(_on(1), 2, 1)]
    assert amount_left(_plan(), changes, quantity=1, today=_on(1)) == 60


def test_restocking_adds_new_bottles_even_after_running_out():
    changes = [Change(_on(70), 2, 3)]
    assert amount_left(_plan(), changes, quantity=3, today=_on(75)) == 50


def test_undone_changes_are_ignored():
    restock = [Change(_on(2), 2, 3), Change(_on(2), 3, 2, undo=True)]
    assert amount_left(_plan(), restock, quantity=2, today=_on(2)) == 116
    used = [Change(_on(2), 2, 1), Change(_on(2), 1, 2, undo=True)]
    assert amount_left(_plan(), used, quantity=2, today=_on(2)) == 116


def test_undo_of_something_before_the_count_still_changes_the_amount():
    changes = [Change(_on(0), 2, 1, undo=True)]
    assert amount_left(_plan(), changes, quantity=1, today=_on(0)) == 60


def test_every_other_day_uses_half_a_pill_per_day():
    assert amount_left(_plan("0.5", 1, "10"), [], quantity=10, today=_on(3)) == Decimal("8.5")


def test_unfinished_reports_only_the_first_batch_that_expires_too_early():
    plan = _plan("2", 60, "120")
    left = Decimal(120)
    # 第一瓶 1/10 到期：10 天吃 20 粒，剩 40
    early = first_unfinished(plan, [(1, None), (1, _on(9))], left=left, today=START)
    assert (early.expiry_date, early.amount) == (_on(9), 40)
    # 30 天剛好吃完一瓶：到期當天吃最後一次，來得及
    assert first_unfinished(plan, [(1, _on(29)), (1, _on(59))], left=left, today=START) is None
    late = first_unfinished(plan, [(1, _on(29)), (1, _on(49))], left=left, today=START)
    assert (late.expiry_date, late.amount) == (_on(49), 20)


def test_unfinished_leaves_expired_batches_to_the_expiry_reminder():
    assert first_unfinished(_plan(), [(1, _on(-1)), (1, None)], left=Decimal(120), today=START) is None


async def _user(client, username):
    await client.post("/api/auth/register", json={
        "email": f"{username}@example.com", "username": username, "password": "secret1234",
    })
    response = await client.post("/api/auth/login", json={"username": username, "password": "secret1234"})
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def _item(client, auth, name="魚油", **extra):
    response = await client.post("/api/items", headers=auth, json={"name": name, "quantity": 2, "unit": "瓶", **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


USE = {"per_day": 2, "dose_unit": "粒", "unit_amount": 60, "remaining": 90}


def _path(item_id):
    return f"/api/items/{item_id}/daily-use"


def _later(monkeypatch, days):
    day = today_taipei() + timedelta(days=days)
    monkeypatch.setattr(svc, "today_taipei", lambda: day)
    return day


async def test_set_read_correct_and_remove(client, monkeypatch):
    auth = await _user(client, "daily_owner")
    item = await _item(client, auth)
    assert (await client.get(_path(item), headers=auth)).json() is None
    saved = await client.put(_path(item), headers=auth, json=USE)
    assert saved.status_code == 200, saved.text
    today = today_taipei()
    assert saved.json() == {
        "per_day": 2, "dose_unit": "粒", "unit_amount": 60, "remaining": 90, "days_left": 45,
        "runs_out_on": str(today + timedelta(days=45)), "counted_on": str(today), "unfinished": None,
        "people": [], "spares": None, "first_out": None,
    }
    _later(monkeypatch, 10)
    later = (await client.get(_path(item), headers=auth)).json()
    assert (later["remaining"], later["days_left"], later["runs_out_on"]) == (70, 35, str(today + timedelta(days=45)))
    # 估算不會動到物品數量
    assert (await client.get(f"/api/items/{item}", headers=auth)).json()["quantity"] == 2

    assert (await client.delete(_path(item), headers=auth)).status_code == 204
    assert (await client.delete(_path(item), headers=auth)).status_code == 204
    assert (await client.get(_path(item), headers=auth)).json() is None


async def test_restock_and_undo_follow_the_quantity_log(client):
    auth = await _user(client, "daily_stock")
    item = await _item(client, auth)
    await client.put(_path(item), headers=auth, json=USE)
    stock = f"/api/inventory/items/{item}"
    added = await client.post(f"{stock}/adjust", headers=auth, json={"request_id": str(uuid4()), "reason": "restock"})
    assert (await client.get(_path(item), headers=auth)).json()["remaining"] == 150
    await client.post(f"{stock}/undo/{added.json()['id']}", headers=auth)
    assert (await client.get(_path(item), headers=auth)).json()["remaining"] == 90
    await client.patch(f"/api/items/{item}", headers=auth, json={"quantity": 1})
    assert (await client.get(_path(item), headers=auth)).json()["remaining"] == 60


@pytest.mark.parametrize("change", [
    {"per_day": 0}, {"per_day": -1}, {"per_day": 0.001}, {"dose_unit": "  "}, {"unit_amount": 0},
    {"remaining": -1}, {"remaining": 121}, {"extra": 1},
])
async def test_rejects_values_that_make_no_sense(client, change):
    auth = await _user(client, "daily_invalid")
    item = await _item(client, auth)
    assert (await client.put(_path(item), headers=auth, json={**USE, **change})).status_code == 422


async def test_warns_about_the_bottle_that_expires_first(client):
    auth = await _user(client, "daily_expiry")
    soon = str(today_taipei() + timedelta(days=9))
    item = await _item(client, auth, quantity=1, track_batches=True, expiry_date=soon)
    saved = await client.put(_path(item), headers=auth, json={**USE, "remaining": 60})
    assert saved.json()["unfinished"] == {"expiry_date": soon, "amount": 40}


async def test_running_out_lists_the_most_urgent_first(client, monkeypatch):
    auth = await _user(client, "daily_list")
    for name, remaining in (("維他命", 20), ("益生菌", 6), ("鈣片", 120)):
        await client.put(_path(await _item(client, auth, name)), headers=auth, json={**USE, "remaining": remaining})
    empty = await _item(client, auth, "葉黃素")
    await client.put(_path(empty), headers=auth, json=USE)
    await client.patch(f"/api/items/{empty}", headers=auth, json={"quantity": 0})
    deleted = await _item(client, auth, "已丟掉")
    await client.put(_path(deleted), headers=auth, json={**USE, "remaining": 2})
    await client.delete(f"/api/items/{deleted}", headers=auth)

    async def names(**params):
        rows = (await client.get("/api/daily-use/running-out", headers=auth, params=params)).json()
        return [(row["item_name"], row["days_left"]) for row in rows]

    assert await names() == [("益生菌", 3), ("維他命", 10)]
    assert await names(days=5) == [("益生菌", 3)]
    _later(monkeypatch, 5)
    assert await names() == [("益生菌", 0), ("維他命", 5)]
    other = await _user(client, "daily_other")
    assert (await client.get("/api/daily-use/running-out", headers=other)).json() == []


async def test_family_can_see_but_only_editors_can_change(client):
    owner = await _user(client, "daily_home")
    viewer = await _user(client, "daily_viewer")
    stranger = await _user(client, "daily_stranger")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Home"})).json()["id"]
    added = await client.post(f"/api/groups/{group}/members", headers=owner, json={
        "username": "daily_viewer", "role": "viewer",
    })
    assert added.status_code == 201, added.text
    item = await _item(client, owner, household_id=group)
    await client.put(_path(item), headers=owner, json={**USE, "remaining": 10})
    assert (await client.get(_path(item), headers=viewer)).json()["days_left"] == 5
    assert len((await client.get("/api/daily-use/running-out", headers=viewer)).json()) == 1
    assert (await client.put(_path(item), headers=viewer, json=USE)).status_code in (403, 404)
    assert (await client.delete(_path(item), headers=viewer)).status_code in (403, 404)
    for method in ("get", "delete"):
        assert (await getattr(client, method)(_path(item), headers=stranger)).status_code == 404


async def test_rescaling_the_stock_unit_keeps_the_estimate(client):
    auth = await _user(client, "daily_rescale")

    async def rescale(factor, unit):
        item = await _item(client, auth, f"rescale {factor}", quantity=1)
        await client.put(_path(item), headers=auth, json={**USE, "remaining": 40})
        changed = await client.patch(f"/api/consolidate/items/{item}/measure", headers=auth, json={
            "label": "瓶", "factor": factor, "rescale_to_unit": unit,
        })
        assert changed.status_code == 204, changed.text
        return (await client.get(_path(item), headers=auth)).json()

    kept = await rescale(60, "粒")
    assert (kept["unit_amount"], kept["remaining"], kept["days_left"]) == (1, 40, 20)
    # 1 瓶 60 粒分成 7 份除不盡，設定就不再成立
    assert await rescale(7, "份") is None


async def test_backup_keeps_the_daily_use(client):
    source, target = await _user(client, "daily_backup"), await _user(client, "daily_restore")
    item = await _item(client, source)
    await client.put(_path(item), headers=source, json=USE)
    await client.post(f"/api/inventory/items/{item}/adjust", headers=source, json={
        "request_id": str(uuid4()), "reason": "restock",
    })
    exported = await client.get("/api/backup/export", headers=source)
    assert exported.status_code == 200, exported.text
    restored = await client.post(
        "/api/backup/import", headers=target, data={"mode": "create_only", "dry_run": "false"},
        files={"file": ("backup.json", exported.content, "application/json")},
    )
    assert restored.status_code == 200, restored.text
    row = (await client.get("/api/daily-use/running-out", headers=target, params={"days": 365})).json()
    assert [(r["item_name"], r["per_day"], r["remaining"]) for r in row] == [("魚油", 2, 150)]
