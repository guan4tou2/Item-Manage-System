from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.clock import TAIPEI
from app.models.job_run import JobRun
from app.services import jobs_service
from app.services.jobs_service import JobResult, JobSpec
from scripts import scheduler

NINE = time(9, 0)


def taipei(*parts: int) -> datetime:
    return datetime(*parts, tzinfo=TAIPEI)


def test_daily_slot_before_and_after_the_hour():
    assert scheduler.daily_slot(taipei(2027, 1, 6, 8, 59), NINE) == taipei(2027, 1, 5, 9, 0)
    assert scheduler.daily_slot(taipei(2027, 1, 6, 9, 0), NINE) == taipei(2027, 1, 6, 9, 0)
    assert scheduler.daily_slot(taipei(2027, 1, 6, 23, 30), NINE) == taipei(2027, 1, 6, 9, 0)


def test_weekly_slot_is_the_latest_monday():
    # 2027-01-04 是週一
    assert scheduler.weekly_slot(taipei(2027, 1, 7, 15, 0), NINE) == taipei(2027, 1, 4, 9, 0)
    assert scheduler.weekly_slot(taipei(2027, 1, 4, 8, 0), NINE) == taipei(2026, 12, 28, 9, 0)
    assert scheduler.weekly_slot(taipei(2027, 1, 4, 9, 0), NINE) == taipei(2027, 1, 4, 9, 0)


def test_monthly_slot_crosses_the_year():
    assert scheduler.monthly_slot(taipei(2027, 1, 1, 8, 0), NINE) == taipei(2026, 12, 1, 9, 0)
    assert scheduler.monthly_slot(taipei(2027, 1, 1, 9, 0), NINE) == taipei(2027, 1, 1, 9, 0)
    assert scheduler.monthly_slot(taipei(2027, 3, 31, 23, 0), NINE) == taipei(2027, 3, 1, 9, 0)


def test_interval_slot_floors_to_the_quarter_hour():
    assert scheduler.interval_slot(taipei(2027, 1, 6, 10, 44, 59), 15) == taipei(2027, 1, 6, 10, 30)
    assert scheduler.interval_slot(taipei(2027, 1, 6, 0, 0, 1), 15) == taipei(2027, 1, 6, 0, 0)


def test_slots_use_taipei_wall_clock_for_utc_input():
    # UTC 2027-01-05 17:30 是台北 2027-01-06 01:30：當天 09:00 尚未到，時段仍是前一天
    now = datetime(2027, 1, 5, 17, 30, tzinfo=UTC).astimezone(TAIPEI)
    assert scheduler.daily_slot(now, NINE) == taipei(2027, 1, 5, 9, 0)


@pytest.mark.parametrize(
    ("attempts", "status", "age_minutes", "expected"),
    [
        (0, None, None, True),  # 從未執行
        (0, "succeeded", 24 * 60, True),  # 上次成功在前一個時段
        (1, "succeeded", 5, False),  # 本時段已成功
        (1, "failed", 5, False),  # 剛失敗，等重試間隔
        (1, "failed", 16, True),  # 過了重試間隔
        (3, "failed", 60, False),  # 本時段已達上限
        (0, "running", 5, False),  # 可能仍在執行
        (1, "running", 31, True),  # 前一個行程中斷
    ],
)
def test_should_run(attempts, status, age_minutes, expected):
    now = taipei(2027, 1, 6, 12, 0)
    started = None if age_minutes is None else now - timedelta(minutes=age_minutes)
    assert scheduler.should_run(
        slot=taipei(2027, 1, 6, 9, 0), now=now, attempts=attempts, last_status=status, last_started=started,
    ) is expected


def test_build_plans_reads_the_environment(monkeypatch):
    monkeypatch.setenv("SCHEDULER_DAILY_TIME", "07:30")
    monkeypatch.setenv("SCHEDULER_DIGEST_MINUTES", "0")
    plans = scheduler.build_plans()
    assert [plan.name for plan in plans] == ["expiry-scan", "report.weekly", "report.monthly"]
    assert plans[0].slot(taipei(2027, 1, 6, 8, 0)) == taipei(2027, 1, 6, 7, 30)
    monkeypatch.setenv("SCHEDULER_DAILY_TIME", "9am")
    with pytest.raises(ValueError, match="SCHEDULER_DAILY_TIME"):
        scheduler.build_plans()


def test_every_registered_job_has_a_schedule(monkeypatch):
    monkeypatch.delenv("SCHEDULER_DAILY_TIME", raising=False)
    monkeypatch.delenv("SCHEDULER_DIGEST_MINUTES", raising=False)
    registered = {name for name in jobs_service.JOBS if not name.startswith("test-")}
    assert registered <= {plan.name for plan in scheduler.build_plans()}


@pytest.fixture
def scheduled(test_engine, monkeypatch):
    """把排程器的 SessionLocal 指向測試資料庫，並註冊一個可控制的 job。"""
    maker = async_sessionmaker(test_engine, expire_on_commit=False, class_=AsyncSession)
    monkeypatch.setattr(scheduler, "SessionLocal", maker)
    state = {"calls": 0, "fail": False}

    async def run(session, today):
        state["calls"] += 1
        if state["fail"]:
            raise RuntimeError("boom")
        return JobResult(processed=1, emitted=1)

    monkeypatch.setitem(jobs_service.JOBS, "test-sched", JobSpec("test-sched", run))
    plan = scheduler.Plan("test-sched", "每日 09:00", lambda now: scheduler.daily_slot(now, NINE))
    return maker, state, plan


def _in_current_slot() -> datetime:
    """目前時段開始後一分鐘：固定模擬時間，測試執行中跨越 09:00 也不會換到下一個時段。"""
    return scheduler.daily_slot(datetime.now(UTC).astimezone(TAIPEI), NINE) + timedelta(minutes=1)


async def _count(maker) -> int:
    async with maker() as session:
        return await session.scalar(
            select(func.count()).select_from(JobRun).where(JobRun.job_name == "test-sched")
        )


async def test_due_job_runs_once_per_slot_and_records_job_runs(scheduled):
    maker, state, plan = scheduled
    now = _in_current_slot()

    first = await scheduler.run_due_jobs([plan], now)
    again = await scheduler.run_due_jobs([plan], now + timedelta(minutes=1))

    assert [row.status for row in first] == ["succeeded"]
    assert first[0].result == {"processed": 1, "emitted": 1, "errors": []}
    assert again == []
    assert state["calls"] == 1
    assert await _count(maker) == 1


async def test_missed_slot_is_caught_up_after_downtime(scheduled):
    maker, state, plan = scheduled
    # 最後一次成功在三天前（主機關機）；開機後第一輪就補跑，且只跑一次
    async with maker() as session:
        session.add(JobRun(
            job_name="test-sched", status="succeeded",
            started_at=datetime.now(UTC) - timedelta(days=3), finished_at=datetime.now(UTC) - timedelta(days=3),
        ))
        await session.commit()

    now = _in_current_slot()
    rows = await scheduler.run_due_jobs([plan], now)
    rows += await scheduler.run_due_jobs([plan], now + timedelta(minutes=1))

    assert len(rows) == 1
    assert state["calls"] == 1


async def test_failed_job_is_retried_after_the_delay_up_to_the_limit(scheduled):
    maker, state, plan = scheduled
    state["fail"] = True
    base = _in_current_slot()

    async def attempt(at: datetime, started: datetime) -> int:
        rows = await scheduler.run_due_jobs([plan], at)
        for row in rows:  # run_job 以真實時間記錄；改成模擬時間
            async with maker() as session:
                stored = await session.get(JobRun, row.id)
                stored.started_at = started.astimezone(UTC)
                await session.commit()
        return len(rows)

    assert await attempt(base, base) == 1
    assert await attempt(base + timedelta(minutes=5), base) == 0  # 未到重試間隔
    assert await attempt(base + timedelta(minutes=16), base + timedelta(minutes=16)) == 1
    assert await attempt(base + timedelta(minutes=32), base + timedelta(minutes=32)) == 1
    assert await attempt(base + timedelta(minutes=60), base) == 0  # 已達上限
    assert state["calls"] == scheduler.MAX_ATTEMPTS


async def test_running_row_blocks_a_concurrent_run(scheduled):
    maker, state, plan = scheduled
    now = datetime.now(UTC)
    async with maker() as session:
        session.add(JobRun(job_name="test-sched", status="running", started_at=now - timedelta(minutes=2)))
        await session.commit()

    assert await scheduler.run_due_jobs([plan], now) == []
    assert state["calls"] == 0


async def test_unregistered_plan_is_skipped(scheduled):
    _maker, _state, _plan = scheduled
    ghost = scheduler.Plan("test-ghost", "每日", lambda now: scheduler.daily_slot(now, NINE))
    assert await scheduler.run_due_jobs([ghost], datetime.now(UTC)) == []


async def test_webhook_retries_use_the_route_service(scheduled):
    assert await scheduler.retry_webhooks() == {"processed": 0, "succeeded": 0, "remaining": 0}
