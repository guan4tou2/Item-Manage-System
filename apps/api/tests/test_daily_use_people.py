"""保健品一人一罐：每個人分開估算，備用罐自動接上。"""
from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest

from app.clock import today_taipei
from app.services import daily_use_service as svc
from app.services.daily_use_bottles import Bottle, Change, forecast, shelf_on
from tests.test_daily_use import _item, _later, _path, _user

START = date(2027, 1, 1)
DAD, MOM, KID = (UUID(int=n) for n in (1, 2, 3))


def _on(days):
    return START + timedelta(days=days)


def _shelf(days, *, quantity, changes=(), eaters=((DAD, 2, 60), (MOM, 1, 60), (KID, 1, 60))):
    bottles = [Bottle(who, Decimal(per_day), Decimal(left), START, dry=not left) for who, per_day, left in eaters]
    return shelf_on(_on(days), size=60, bottles=bottles, changes=list(changes), quantity=quantity)


def _state(shelf):
    return [int(b.left) for b in shelf.bottles], shelf.spares, sum(b.empties for b in shelf.bottles)


def test_each_person_empties_their_own_bottle():
    # 三罐合起來看是 45 天，但爸爸第 30 天就沒了
    shelf = _shelf(0, quantity=3)
    ahead = forecast(shelf, [], START)
    assert (ahead.days, ahead.person) == (30, DAD)
    assert _state(_shelf(20, quantity=3)) == ([20, 40, 40], 0, 0)
    assert _state(_shelf(31, quantity=3)) == ([0, 29, 29], 0, 1)
    assert forecast(_shelf(31, quantity=3), [], _on(31)).days == 0


def test_spare_goes_to_whoever_runs_out_first_without_a_tap():
    assert forecast(_shelf(0, quantity=4), [], START).days == 60
    assert _state(_shelf(30, quantity=4)) == ([0, 30, 30], 1, 0)
    assert _state(_shelf(31, quantity=4)) == ([58, 29, 29], 0, 1)


def test_opening_the_next_bottle_takes_away_the_empty_one():
    opened = Change(_on(33), 4, 3, reason="inventory:use", person=DAD)
    assert _state(_shelf(33, quantity=3, changes=[opened])) == ([60, 27, 27], 0, 0)
    # 提早開：爸爸手上那罐當作用完
    early = Change(_on(10), 4, 3, reason="inventory:use", person=MOM)
    assert _state(_shelf(10, quantity=3, changes=[early])) == ([40, 60, 50], 0, 0)


def test_plain_use_is_the_bottle_that_was_nearly_empty():
    used = Change(_on(28), 4, 3, reason="inventory:use")
    assert _state(_shelf(28, quantity=3, changes=[used])) == ([60, 32, 32], 0, 0)
    # 已經推算有空罐：只是把空罐扣掉
    late = Change(_on(35), 4, 3, reason="inventory:use")
    assert _state(_shelf(35, quantity=3, changes=[late])) == ([50, 25, 25], 0, 0)


def test_throwing_away_a_bottle_takes_a_spare():
    waste = Change(_on(28), 4, 3, reason="inventory:expired")
    assert _state(_shelf(28, quantity=3, changes=[waste])) == ([4, 32, 32], 0, 0)


def test_restock_reaches_the_person_who_is_waiting():
    bought = Change(_on(40), 3, 5, reason="inventory:restock")
    assert _state(_shelf(40, quantity=5, changes=[bought])) == ([60, 20, 20], 1, 1)


def test_undo_restores_the_bottle_that_was_open():
    changes = [
        Change(_on(10), 4, 3, reason="inventory:use", person=DAD),
        Change(_on(10), 3, 4, reason="inventory:undo", undo=True),
    ]
    assert _state(_shelf(10, quantity=4, changes=svc._without_undone(changes))) == ([40, 50, 50], 1, 0)


def test_someone_without_a_bottle_gets_a_spare():
    eaters = ((DAD, 2, 30), (MOM, 1, 0))
    assert _state(_shelf(0, quantity=2, eaters=eaters)) == ([30, 60], 0, 0)
    assert _state(_shelf(0, quantity=1, eaters=eaters)) == ([30, 0], 0, 0)


@pytest.mark.parametrize("days", [0, 1, 29, 30, 31, 59, 60, 61, 200, 4000])
@pytest.mark.parametrize("quantity", [0, 1, 3, 4, 9])
def test_bottles_always_add_up_to_the_quantity(days, quantity):
    shelf = _shelf(days, quantity=max(quantity, 3))
    assert shelf.held + shelf.spares == max(quantity, 3)
    assert all(b.left >= 0 for b in shelf.bottles)
    # 沒有紀錄的變動：備用罐不會變成負數
    assert shelf_on(_on(days), size=60, bottles=shelf.bottles, changes=[], quantity=quantity).spares >= 0


def test_portion_bigger_than_a_bottle_still_ends():
    assert forecast(_shelf(0, quantity=3, eaters=((DAD, 90, 60),)), [], START).days == 2


def test_spare_that_expires_before_it_can_be_finished():
    shelf = _shelf(0, quantity=2, eaters=((MOM, 1, 60),))
    ahead = forecast(shelf, [(1, _on(200)), (1, _on(69))], START)
    assert ahead.expiry is None  # 先到期的先用，來得及
    # 第 60 天才開第二罐，第 109 天到期：吃 50 天，剩 10
    late = forecast(shelf, [(1, _on(100)), (1, _on(109))], START)
    assert (late.expiry, late.unfinished) == (_on(109), 10)


FAMILY = {
    "dose_unit": "粒", "unit_amount": 60,
    "people": [
        {"name": "爸爸", "per_day": 2, "remaining": 60},
        {"name": "媽媽", "per_day": 1, "remaining": 60},
        {"name": "小孩", "per_day": 1, "remaining": 60},
    ],
}


async def _adjust(client, auth, item, **body):
    return await client.post(f"/api/inventory/items/{item}/adjust", headers=auth, json={
        "request_id": str(uuid4()), "reason": "use", **body,
    })


async def test_people_spares_and_opening_the_next_bottle(client, monkeypatch):
    auth = await _user(client, "people_owner")
    item = await _item(client, auth, quantity=4)
    saved = await client.put(_path(item), headers=auth, json=FAMILY)
    assert saved.status_code == 200, saved.text
    plan, today = saved.json(), today_taipei()
    assert [(p["name"], p["days_left"]) for p in plan["people"]] == [("爸爸", 30), ("媽媽", 60), ("小孩", 60)]
    assert (plan["spares"], plan["days_left"], plan["remaining"], plan["per_day"]) == (1, 60, 240, 4)
    dad = plan["people"][0]["id"]

    opened = await _adjust(client, auth, item, daily_use_person_id=dad)
    assert opened.status_code == 200 and opened.json()["quantity"] == 3, opened.text
    after = (await client.get(_path(item), headers=auth)).json()
    assert (after["spares"], after["people"][0]["can_open"], after["first_out"]) == (0, False, "爸爸")
    again = await _adjust(client, auth, item, daily_use_person_id=dad)
    assert again.status_code == 409 and again.json()["detail"] == "no_spare_bottle"

    undone = await client.post(f"/api/inventory/items/{item}/undo/{opened.json()['id']}", headers=auth)
    assert undone.status_code == 200
    assert (await client.get(_path(item), headers=auth)).json()["spares"] == 1

    _later(monkeypatch, 33)
    later = (await client.get(_path(item), headers=auth)).json()
    assert (later["people"][0]["previous_finished"], later["people"][0]["remaining"]) == (True, 54)
    assert later["runs_out_on"] == str(today + timedelta(days=60))
    assert (await client.get(f"/api/items/{item}", headers=auth)).json()["quantity"] == 4


async def test_switching_between_shared_and_own_bottles(client):
    auth = await _user(client, "people_switch")
    item = await _item(client, auth, quantity=3)
    await client.put(_path(item), headers=auth, json=FAMILY)
    shared = {"dose_unit": "粒", "unit_amount": 60, "per_day": 4, "remaining": 180}
    back = (await client.put(_path(item), headers=auth, json=shared)).json()
    assert (back["people"], back["spares"], back["days_left"]) == ([], None, 45)
    await client.put(_path(item), headers=auth, json=FAMILY)
    assert (await client.delete(_path(item), headers=auth)).status_code == 204
    assert (await client.get(_path(item), headers=auth)).json() is None


@pytest.mark.parametrize("change", [
    {"unit_amount": 1}, {"people": []}, {"people": [{"name": " ", "per_day": 1, "remaining": 1}]},
    {"people": [{"name": "爸爸", "per_day": 0, "remaining": 1}]},
    {"people": [{"name": "爸爸", "per_day": 1, "remaining": 1}] * 2},
    {"people": [{"name": f"{n}", "per_day": 1, "remaining": 1} for n in range(3)]},
    {"people": [{"name": "爸爸", "per_day": 1, "remaining": 61}]},
])
async def test_rejects_people_that_make_no_sense(client, change):
    auth = await _user(client, "people_invalid")
    item = await _item(client, auth, quantity=2)
    assert (await client.put(_path(item), headers=auth, json={**FAMILY, **change})).status_code == 422


async def test_opening_needs_exactly_one_known_bottle(client):
    auth = await _user(client, "people_guard")
    item = await _item(client, auth, quantity=5)
    dad = (await client.put(_path(item), headers=auth, json=FAMILY)).json()["people"][0]["id"]
    assert (await _adjust(client, auth, item, daily_use_person_id=dad, amount=2)).status_code == 422
    assert (await _adjust(client, auth, item, daily_use_person_id=dad, reason="restock")).status_code == 422
    assert (await _adjust(client, auth, item, daily_use_person_id=str(uuid4()))).status_code == 409
    other = await _item(client, auth, "鈣片")
    assert (await _adjust(client, auth, other, daily_use_person_id=dad)).status_code == 409


async def test_backup_and_rescale_keep_what_everyone_has(client, monkeypatch):
    source, target = await _user(client, "people_backup"), await _user(client, "people_restore")
    item = await _item(client, source, quantity=4)
    await client.put(_path(item), headers=source, json=FAMILY)
    exported = await client.get("/api/backup/export", headers=source)
    restored = await client.post(
        "/api/backup/import", headers=target, data={"mode": "create_only", "dry_run": "false"},
        files={"file": ("backup.json", exported.content, "application/json")},
    )
    assert restored.status_code == 200, restored.text
    (row,) = (await client.get("/api/daily-use/running-out", headers=target, params={"days": 365})).json()
    assert ([p["name"] for p in row["people"]], row["spares"], row["days_left"]) == (["爸爸", "媽媽", "小孩"], 1, 60)
    # 取代還原會先清掉舊資料
    replaced = await client.post(
        "/api/backup/import", headers=target, data={"mode": "replace", "dry_run": "false", "confirm": "REPLACE"},
        files={"file": ("backup.json", exported.content, "application/json")},
    )
    assert replaced.status_code == 200, replaced.text
    assert (await client.get("/api/daily-use/names", headers=target)).json() == ["媽媽", "小孩", "爸爸"]

    changed = await client.patch(f"/api/consolidate/items/{item}/measure", headers=source, json={
        "label": "瓶", "factor": 60, "rescale_to_unit": "粒",
    })
    assert changed.status_code == 204, changed.text
    plan = (await client.get(_path(item), headers=source)).json()
    assert (plan["people"], plan["remaining"], plan["per_day"]) == ([], 240, 4)


async def test_notice_names_the_person_and_waits_while_there_is_a_spare(client, db_session):
    auth = await _user(client, "people_notice")
    low = {**FAMILY, "people": [{"name": "爸爸", "per_day": 2, "remaining": 10}]}
    with_spare = await _item(client, auth, "葉黃素", quantity=2)
    await client.put(_path(with_spare), headers=auth, json=low)
    last = await _item(client, auth, "魚油", quantity=1)
    await client.put(_path(last), headers=auth, json=low)
    assert await svc.notify_running_out(db_session, today_taipei()) == (1, 1)
    rows = (await client.get("/api/notifications", headers=auth)).json()["items"]
    (notice,) = [row for row in rows if row["type"] == "running_out"]
    assert notice["title"] == "「魚油」快用完了"
    assert notice["body"].startswith("爸爸的約剩 5 天") and notice["body"].endswith("沒有備用的了")


async def test_names_are_only_from_items_i_can_see(client):
    mine, stranger = await _user(client, "people_names"), await _user(client, "people_stranger")
    item = await _item(client, mine, quantity=3)
    await client.put(_path(item), headers=mine, json=FAMILY)
    assert (await client.get("/api/daily-use/names", headers=mine)).json() == ["媽媽", "小孩", "爸爸"]
    assert (await client.get("/api/daily-use/names", headers=stranger)).json() == []
