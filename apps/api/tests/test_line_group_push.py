"""Phase 55：LINE 群組摘要推播——可見範圍、排程、額度與 fail-soft（LINE API 全部 mock）。"""
from __future__ import annotations

from datetime import datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import delete, select

from app.clock import TAIPEI
from app.models.group import Group
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.line_bot import LineGroupLink
from app.models.shopping import ShoppingEntry
from app.services import jobs_service, line_group_push
from tests.line_helpers import (  # noqa: F401 — fixtures
    bind_group_via_code,
    line_calls_fixture,
    line_env_fixture,
    link_via_code,
    make_group,
    register,
)

#: 2027-01-04 是週一
MONDAY_10 = datetime(2027, 1, 4, 10, 0, tzinfo=TAIPEI)


def at(days: int = 0, hour: int = 10, minute: int = 0) -> datetime:
    return (MONDAY_10 + timedelta(days=days)).replace(hour=hour, minute=minute)


@pytest.fixture
async def bound(client, line_calls, db_session):
    owner, owner_id = await register(client, "push_owner")
    group_id = await make_group(client, owner, "林家")
    await link_via_code(client, owner, "Uowner")
    await bind_group_via_code(client, owner, group_id, "Cfam", "Uowner")
    gid, oid = UUID(group_id), UUID(owner_id)
    milk = Item(
        owner_id=oid, household_id=gid, name="鮮奶", quantity=1, unit="瓶", min_quantity=2,
        cost=120, notes="備註不外流", description="描述不外流",
    )
    secret = Item(owner_id=oid, household_id=None, name="私人藥品", quantity=0, min_quantity=5)
    db_session.add_all([milk, secret])
    await db_session.flush()
    db_session.add_all([
        ItemBatch(item_id=milk.id, quantity=1, expiry_date=MONDAY_10.date() + timedelta(days=3)),
        ItemBatch(item_id=secret.id, quantity=1, expiry_date=MONDAY_10.date() + timedelta(days=1)),
        ShoppingEntry(household_id=gid, item_name="雞蛋", unit="盒", requested_quantity=2, status="open"),
        ShoppingEntry(owner_id=oid, item_name="私人禮物", unit="個", requested_quantity=1, status="open"),
    ])
    await db_session.commit()
    return {"owner": owner, "group_id": group_id, "gid": gid, "oid": oid, "calls": line_calls}


async def _link(session) -> LineGroupLink:
    session.expire_all()
    return await session.scalar(select(LineGroupLink))


async def _run(session, now: datetime) -> jobs_service.JobResult:
    return await line_group_push.run_group_digest(session, now.date(), now=now)


async def test_digest_contains_only_household_shared_data(bound, db_session):
    group = await db_session.get(Group, bound["gid"])
    text, _ = await line_group_push.build_digest(db_session, group, MONDAY_10.date())
    assert text.startswith("【林家】家庭物品摘要 1/4")
    assert "即將到期（1）\n・鮮奶 ×1 瓶：1/7 到期" in text
    assert "低庫存（1）\n・鮮奶：剩 1 瓶（提醒數量 2）" in text
    assert "待採買（1）\n・雞蛋 ×2 盒" in text
    for leak in ("私人", "120", "備註不外流", "描述不外流"):
        assert leak not in text


async def test_digest_is_none_when_nothing_to_report(client, line_calls, db_session):
    owner, _ = await register(client, "empty_owner")
    group_id = await make_group(client, owner, "空家")
    group = await db_session.get(Group, UUID(group_id))
    assert await line_group_push.build_digest(db_session, group, MONDAY_10.date()) is None


async def test_digest_sections_are_capped(bound, db_session):
    db_session.add_all([
        Item(owner_id=bound["oid"], household_id=bound["gid"], name=f"電池{n}", quantity=0, min_quantity=1)
        for n in range(12)
    ])
    await db_session.commit()
    group = await db_session.get(Group, bound["gid"])
    text, _ = await line_group_push.build_digest(db_session, group, MONDAY_10.date())
    assert "低庫存（13）" in text and "…另有 8 項" in text
    assert text.count("・電池") + text.count("・鮮奶：剩") == line_group_push.SECTION_LINES


async def test_job_pushes_once_per_day_after_digest_time(bound, db_session):
    calls = bound["calls"]
    # 09:00 前不送
    result = await _run(db_session, at(hour=8, minute=59))
    assert (result.processed, result.emitted, calls.pushes) == (1, 0, [])
    # 到點送出：對象是綁定的 LINE 群組
    result = await _run(db_session, at(hour=9, minute=0))
    assert (result.processed, result.emitted, result.errors) == (1, 1, [])
    assert [to for to, _ in calls.pushes] == ["Cfam"]
    assert "私人" not in calls.pushes[0][1]
    link = await _link(db_session)
    assert link.last_push_status == "sent" and link.last_digest_on == MONDAY_10.date()
    assert link.last_pushed_at is not None and link.last_push_hash
    # 同一天重跑（cron 每 15 分鐘）不重送
    for minute in (15, 30, 45):
        assert (await _run(db_session, at(hour=9, minute=minute))).emitted == 0
    assert len(calls.pushes) == 1


async def test_unchanged_content_is_not_resent_until_a_week_passes(bound, db_session):
    calls = bound["calls"]
    # 拿掉有到期日的批次，內容才不會因為「到期 → 已過期」而自然改變。
    await db_session.execute(delete(ItemBatch))
    await db_session.commit()
    assert (await _run(db_session, at(0))).emitted == 1
    # 隔天內容相同 → 略過（省額度、不洗版）
    assert (await _run(db_session, at(1))).emitted == 0
    assert (await _link(db_session)).last_push_status == "unchanged"
    # 內容有變 → 送出
    db_session.add(ShoppingEntry(household_id=bound["gid"], item_name="牙膏", unit="條", requested_quantity=1, status="open"))
    await db_session.commit()
    assert (await _run(db_session, at(2))).emitted == 1
    assert "牙膏" in calls.pushes[-1][1]
    # 之後一直沒變：滿一週才再提醒一次
    for day in (3, 4, 5, 6, 7, 8):
        assert (await _run(db_session, at(day))).emitted == 0, day
    assert (await _run(db_session, at(9))).emitted == 1
    assert len(calls.pushes) == 3


async def test_empty_digest_is_not_pushed(client, line_calls, db_session):
    owner, _ = await register(client, "quiet_owner")
    group_id = await make_group(client, owner, "安靜家")
    await link_via_code(client, owner, "Uowner")
    await bind_group_via_code(client, owner, group_id, "Cquiet", "Uowner")
    result = await _run(db_session, at(0))
    assert (result.processed, result.emitted, line_calls.pushes) == (1, 0, [])
    assert (await _link(db_session)).last_push_status == "empty"


async def test_push_mode_off_and_weekly(client, bound, db_session):
    calls, path = bound["calls"], f"/api/groups/{bound['group_id']}/line"
    await client.patch(path, headers=bound["owner"], json={"push_mode": "off"})
    result = await _run(db_session, at(0))
    assert (result.processed, calls.pushes) == (0, [])

    await client.patch(path, headers=bound["owner"], json={"push_mode": "weekly", "digest_time": "18:30"})
    assert (await _run(db_session, at(0, hour=18, minute=29))).emitted == 0
    assert (await _run(db_session, at(0, hour=18, minute=30))).emitted == 1  # 週一
    for day in range(1, 7):  # 週二到週日
        assert (await _run(db_session, at(day, hour=20))).emitted == 0
    # 下週一內容相同但已滿一週 → 再送
    assert (await _run(db_session, at(7, hour=20))).emitted == 1
    assert len(calls.pushes) == 2


async def test_quota_guard_skips_when_group_would_exceed_remaining(bound, db_session):
    calls = bound["calls"]
    calls.remaining, calls.members = 3, 4  # 4 人群組推一次要 4 則，只剩 3 則
    result = await _run(db_session, at(0))
    assert (result.emitted, result.errors, calls.pushes) == (0, [], [])
    assert (await _link(db_session)).last_push_status == "quota"
    # 隔天額度足夠 → 送出
    calls.remaining = 4
    assert (await _run(db_session, at(1))).emitted == 1
    # 額度查不到（無上限方案或 API 失敗）→ 不擋
    calls.remaining = None
    db_session.add(ShoppingEntry(household_id=bound["gid"], item_name="牙刷", unit="支", requested_quantity=1, status="open"))
    await db_session.commit()
    assert (await _run(db_session, at(2))).emitted == 1


async def test_push_failure_is_fail_soft_and_not_retried_same_day(bound, db_session):
    calls = bound["calls"]
    calls.push_ok = False
    result = await _run(db_session, at(0))
    assert result.emitted == 0 and result.errors == ["RuntimeError"]
    assert (await _link(db_session)).last_push_status == "failed"
    calls.push_ok = True
    assert (await _run(db_session, at(0, hour=11))).emitted == 0  # 當天不重試
    assert (await _run(db_session, at(1))).emitted == 1


async def test_one_group_failure_does_not_block_others(client, bound, db_session, monkeypatch):
    from app.services import line_api

    owner = bound["owner"]
    second = await make_group(client, owner, "第二家")
    await bind_group_via_code(client, owner, second, "Csecond", "Uowner")
    db_session.add(Item(owner_id=bound["oid"], household_id=UUID(second), name="燈泡", quantity=0, min_quantity=1))
    await db_session.commit()
    sent = []

    async def push_text(to, text):
        if to == "Cfam":
            raise RuntimeError("network")
        sent.append(to)
        return True

    monkeypatch.setattr(line_api, "push_text", push_text)
    result = await _run(db_session, at(0))
    assert result.processed == 2 and result.emitted == 1 and len(result.errors) == 1
    assert sent == ["Csecond"]


async def test_job_is_noop_without_access_token(client, db_session, monkeypatch):
    calls = []

    async def push_text(to, text):
        calls.append(to)
        return True

    from app.services import line_api

    monkeypatch.setattr(line_api, "push_text", push_text)
    result = await _run(db_session, at(0))
    assert (result.processed, result.emitted, calls) == (0, 0, [])


async def test_job_is_registered_and_runnable_by_admin(client, bound, db_session):
    assert line_group_push.JOB_NAME in jobs_service.JOBS
    promoted = await client.post("/api/auth/bootstrap-admin", headers=bound["owner"])
    assert promoted.status_code == 200, promoted.text
    response = await client.post("/api/jobs/line-group-digest/run", headers=bound["owner"])
    assert response.status_code == 200
    assert response.json()["job"] == "line-group-digest"
    status = await client.get("/api/jobs/line-group-digest/status", headers=bound["owner"])
    assert status.json()["last_run"]["status"] == "succeeded"
