"""共用物品的提醒：家人都收得到、只收自己看得到的、不重複，而且可以自己關掉。"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select, update

from app.clock import today_taipei
from app.models.daily_use import DailyUse
from app.models.group import GroupMember
from app.models.loan import ItemLoan
from app.models.user import User
from app.services import expiry_scan
from tests.test_household_access import _user

DAY = timedelta(days=1)


@pytest.fixture
async def family(client):
    """擁有者、編輯者、檢視者、限時訪客，以及不在家庭裡的人。"""
    people = {}
    for name in ("mom", "dad", "grandma", "guest", "neighbour"):
        people[name], _ = await _user(client, name)
    group = (await client.post("/api/groups", headers=people["mom"], json={"name": "我們家"})).json()["id"]
    for name, role in (("dad", "editor"), ("grandma", "viewer")):
        added = await client.post(
            f"/api/groups/{group}/members", headers=people["mom"], json={"username": name, "role": role},
        )
        assert added.status_code == 201, added.text
    invite = (await client.post(
        f"/api/groups/{group}/invitation", headers=people["mom"], json={"role": "viewer", "viewer_hours": 24},
    )).json()["token"]
    joined = await client.post("/api/groups/join", headers=people["guest"], json={"token": invite})
    assert joined.status_code == 200, joined.text
    people["group"] = group
    return people


async def _item(client, headers, **body):
    created = await client.post("/api/items", headers=headers, json=body)
    assert created.status_code == 201, created.text
    return created.json()["id"]


async def _notices(client, headers, type_):
    rows = (await client.get("/api/notifications", headers=headers)).json()["items"]
    return [row for row in rows if row["type"] == type_]


async def _who(client, family, type_):
    return {
        name for name in ("mom", "dad", "grandma", "guest", "neighbour")
        if await _notices(client, family[name], type_)
    }


async def test_low_stock_reaches_the_family_and_is_withdrawn_for_everyone(client, family):
    mom, dad = family["mom"], family["dad"]
    item = await _item(client, mom, name="米", quantity=3, min_quantity=2, household_id=family["group"])
    private = await _item(client, mom, name="日記", quantity=3, min_quantity=2, household_id=None)
    for target in (item, private):
        assert (await client.patch(f"/api/items/{target}", headers=mom, json={"quantity": 1})).status_code == 200

    assert await _who(client, family, "low_stock") == {"mom", "dad", "grandma"}
    assert len(await _notices(client, mom, "low_stock")) == 2
    (notice,) = await _notices(client, dad, "low_stock")
    assert (notice["title"], notice["link"]) == ("「米」庫存不足", f"/items/{item}")

    assert (await client.patch(f"/api/items/{item}", headers=dad, json={"quantity": 5})).status_code == 200
    assert await _who(client, family, "low_stock") == {"mom"}  # 只剩私人物品那一則


async def test_quick_use_and_new_low_item_also_reach_the_family(client, family):
    used = await _item(client, family["mom"], name="蛋", quantity=2, min_quantity=2, household_id=family["group"])
    response = await client.post(
        f"/api/inventory/items/{used}/adjust", headers=family["dad"], json={"request_id": str(uuid4()), "amount": 1, "reason": "use"},
    )
    assert response.status_code in (200, 201), response.text
    await _item(client, family["dad"], name="鹽", quantity=0, min_quantity=1, household_id=family["group"])
    for name in ("mom", "dad", "grandma"):
        titles = sorted(row["title"] for row in await _notices(client, family[name], "low_stock"))
        assert titles == ["「蛋」庫存不足", "「鹽」庫存不足"]


async def test_each_person_can_turn_it_off_for_themselves(client, family):
    saved = await client.put("/api/notifications/preferences", headers=family["dad"], json={
        "updates": [{"type": "low_stock", "channel": "in_app", "enabled": False}],
    })
    assert saved.status_code == 200, saved.text
    await _item(client, family["mom"], name="鹽", quantity=0, min_quantity=1, household_id=family["group"])
    assert await _who(client, family, "low_stock") == {"mom", "grandma"}


async def test_notices_disappear_when_the_item_is_no_longer_shared(client, family):
    mom, dad = family["mom"], family["dad"]
    first = await _item(client, mom, name="米", quantity=0, min_quantity=1, household_id=family["group"])
    second = await _item(client, mom, name="鹽", quantity=0, min_quantity=1, household_id=family["group"])
    await _item(client, mom, name="糖", quantity=0, min_quantity=1, household_id=family["group"])
    assert len(await _notices(client, dad, "low_stock")) == 3

    assert (await client.patch(f"/api/items/{first}", headers=mom, json={"household_id": None})).status_code == 200
    assert len(await _notices(client, dad, "low_stock")) == 2
    bulk = await client.patch(
        "/api/items/bulk", headers=mom, json={"item_ids": [second], "household_id": None},
    )
    assert bulk.status_code == 200, bulk.text
    assert [row["title"] for row in await _notices(client, dad, "low_stock")] == ["「糖」庫存不足"]

    members = (await client.get(f"/api/groups/{family['group']}", headers=mom)).json()["members"]
    dad_id = next(row["user_id"] for row in members if row["username"] == "dad")
    left = await client.delete(f"/api/groups/{family['group']}/members/{dad_id}", headers=dad)
    assert left.status_code == 204
    assert await _notices(client, dad, "low_stock") == []
    assert len(await _notices(client, mom, "low_stock")) == 3


async def test_expiry_digest_counts_only_what_each_person_can_see(client, db_session, family):
    mom, dad, group = family["mom"], family["dad"], family["group"]
    today = today_taipei()
    soon = {"track_batches": True, "quantity": 1, "expiry_date": str(today + 90 * DAY)}
    await _item(client, mom, name="牛奶", household_id=group, **soon)
    await _item(client, mom, name="藥膏", household_id=None, **soon)
    await _item(client, dad, name="優格", household_id=group, **soon)

    day = today + 85 * DAY
    result = await expiry_scan.scan(db_session, today=day)
    assert (result.emitted, result.errors) == (3, [])
    assert await _who(client, family, "expiring_soon") == {"mom", "dad", "grandma"}
    for name, count in (("mom", 3), ("dad", 2), ("grandma", 2)):
        (notice,) = await _notices(client, family[name], "expiring_soon")
        assert notice["title"] == f"{count} 件物品即將到期"
        assert ("藥膏" in notice["body"]) is False or name == "mom"

    assert (await expiry_scan.scan(db_session, today=day)).emitted == 0


async def test_expired_milk_is_reported_to_the_family_at_once(client, family):
    await _item(
        client, family["mom"], name="牛奶", household_id=family["group"],
        track_batches=True, quantity=1, expiry_date=str(today_taipei() - DAY),
    )
    assert await _who(client, family, "expired") == {"mom", "dad", "grandma"}


async def _lend(client, headers, item, **body):
    response = await client.post(f"/api/items/{item}/loans", headers=headers, json={"quantity": 1, **body})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_overdue_loan_reminds_family_and_borrower_weekly_then_stops(client, db_session, family):
    mom, today = family["mom"], today_taipei()
    drill = await _item(client, mom, name="電鑽", quantity=1, household_id=family["group"])
    loan = await _lend(client, mom, drill, borrower_username="neighbour", expected_return=str(today))

    async def sent(offset):
        return (await expiry_scan.scan(db_session, today=today + offset * DAY)).emitted

    assert await sent(0) == 0  # 當天還不算逾期
    assert await sent(1) == 4
    assert await _who(client, family, "loan_overdue") == {"mom", "dad", "grandma", "neighbour"}
    (notice,) = await _notices(client, family["dad"], "loan_overdue")
    assert notice["title"] == "「電鑽」逾期未還"
    assert "借給neighbour" in notice["body"] and notice["link"] == f"/items/{drill}"
    (reminder,) = await _notices(client, family["neighbour"], "loan_overdue")
    assert reminder["title"] == "借來的「電鑽」該還了" and reminder["link"] is None

    assert [await sent(day) for day in (1, 2, 7, 8, 15, 22, 29, 36, 43)] == [0, 0, 0, 4, 4, 4, 4, 0, 0]

    assert (await client.post(f"/api/items/{drill}/loans/{loan}/return", headers=mom)).status_code == 200
    assert await _who(client, family, "loan_overdue") == {"neighbour"}


async def test_several_overdue_loans_become_one_notice(client, db_session, family):
    mom, today = family["mom"], today_taipei()
    for name, days in (("梯子", 1), ("電鑽", 0)):
        item = await _item(client, mom, name=name, quantity=1, household_id=None)
        await _lend(client, mom, item, borrower_label="小舅", expected_return=str(today + days * DAY))
    assert (await expiry_scan.scan(db_session, today=today + 5 * DAY)).emitted == 1
    (notice,) = await _notices(client, mom, "loan_overdue")
    assert notice["title"] == "2 件借出的物品逾期未還"
    assert notice["body"].startswith("最久：「電鑽」借給小舅")
    assert notice["link"] == "/items?loan=overdue"


async def test_overdue_scan_does_not_touch_the_loan_edit_time(client, db_session, family):
    item = await _item(client, family["mom"], name="書", quantity=1)
    await _lend(client, family["mom"], item, borrower_label="小舅", expected_return=str(today_taipei()))
    before = await db_session.scalar(select(ItemLoan.updated_at))
    await expiry_scan.scan(db_session, today=today_taipei() + DAY)
    db_session.expire_all()
    assert await db_session.scalar(select(ItemLoan.updated_at)) == before


async def test_lending_and_returning_tell_the_others_not_the_person_doing_it(client, family):
    mom, dad = family["mom"], family["dad"]
    tent = await _item(client, mom, name="帳篷", quantity=2, household_id=family["group"])
    loan = await _lend(
        client, dad, tent, borrower_username="neighbour", quantity=2, expected_return=str(today_taipei() + DAY),
    )
    assert await _who(client, family, "loan_open") == {"mom", "neighbour"}
    (told,) = await _notices(client, mom, "loan_open")
    assert told["title"] == "dad 把「帳篷」借給neighbour" and told["link"] == f"/items/{tent}"
    (borrower,) = await _notices(client, family["neighbour"], "loan_open")
    assert borrower["title"] == "dad 把「帳篷」借給你" and borrower["link"] is None

    path = f"/api/items/{tent}/loans/{loan}/return"
    assert (await client.post(path, headers=mom, params={"quantity": 1})).status_code == 200
    (part,) = await _notices(client, family["neighbour"], "loan_returned")
    assert (part["title"], part["body"]) == ("「帳篷」已歸還一部分", "還有 1 件未還")
    assert await _who(client, family, "loan_returned") == {"neighbour"}


async def _vitamins(client, db_session, family, *, days_ago):
    """一瓶 60 粒、每天 2 粒，`days_ago` 天前數過是滿的。"""
    item = await _item(client, family["mom"], name="魚油", quantity=1, household_id=family["group"])
    saved = await client.put(f"/api/items/{item}/daily-use", headers=family["mom"], json={
        "per_day": 2, "dose_unit": "粒", "unit_amount": 60, "remaining": 60,
    })
    assert saved.status_code == 200, saved.text
    await db_session.execute(update(DailyUse).values(counted_at=datetime.now(UTC) - days_ago * DAY))
    await db_session.commit()
    return item


async def test_running_out_is_reported_once_until_restocked(client, db_session, family):
    item = await _vitamins(client, db_session, family, days_ago=0)
    today = today_taipei()

    async def sent(offset):
        return (await expiry_scan.scan(db_session, today=today + offset * DAY)).emitted

    assert await sent(22) == 0
    assert await sent(23) == 3
    assert await _who(client, family, "running_out") == {"mom", "dad", "grandma"}
    (notice,) = await _notices(client, family["dad"], "running_out")
    assert notice["title"] == "「魚油」快用完了" and notice["body"].startswith("約剩 7 天（")
    assert [await sent(24), await sent(40)] == [0, 0]

    restock = await client.post(
        f"/api/inventory/items/{item}/adjust", headers=family["dad"], json={"request_id": str(uuid4()), "amount": 2, "reason": "restock"},
    )
    assert restock.status_code in (200, 201), restock.text
    assert await sent(24) == 0
    assert await _who(client, family, "running_out") == set()
    assert await sent(83) == 3


async def test_running_out_items_are_suggested_for_restocking(client, db_session, family):
    item = await _vitamins(client, db_session, family, days_ago=20)
    await _item(client, family["mom"], name="鹽", quantity=0, min_quantity=1, household_id=family["group"])
    for name in ("mom", "dad", "grandma"):
        rows = (await client.get("/api/shopping", headers=family[name])).json()["suggestions"]
        assert [(row["item_name"], row["days_left"], row["suggested_quantity"]) for row in rows] == [
            ("鹽", None, 1), ("魚油", 10, 1),
        ]
    assert (await client.get("/api/shopping", headers=family["neighbour"])).json()["suggestions"] == []
    added = await client.post("/api/shopping", headers=family["dad"], json={
        "item_id": item, "request_id": str(uuid4()), "only_if_low": False,
    })
    assert added.status_code in (200, 201), added.text


async def test_inactive_and_expired_members_are_left_out(client, db_session, family):
    await db_session.execute(update(User).where(User.username == "dad").values(is_active=False))
    await db_session.execute(update(GroupMember).where(GroupMember.expires_at.is_not(None)).values(
        expires_at=datetime.now(UTC) - DAY,
    ))
    await db_session.commit()
    await _item(client, family["mom"], name="鹽", quantity=0, min_quantity=1, household_id=family["group"])
    await db_session.execute(update(User).where(User.username == "dad").values(is_active=True))
    await db_session.commit()
    assert await _who(client, family, "low_stock") == {"mom", "grandma"}
