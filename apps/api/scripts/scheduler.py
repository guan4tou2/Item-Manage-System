"""內建排程器：在 Asia/Taipei 時區定時執行已註冊的 job，不需要管理員 PAT。

由 Compose 的 `scheduler` 服務以 API image 執行：
  python scripts/scheduler.py                 # 常駐迴圈
  python scripts/scheduler.py --once          # 檢查一輪到期的 job 後結束
  python scripts/scheduler.py --run JOB_NAME  # 立即執行一個 job（等同管理員呼叫 run 端點）
  python scripts/scheduler.py --list          # 列出排程與上次執行

設計重點：
- 與 `POST /api/jobs/{job_name}/run` 走同一條路徑 `jobs_service.run_job`，因此會寫入
  `job_runs`、設定頁看得到上次執行、冪等語義也相同。
- 不在記憶體保存「下次何時執行」：每一輪都以 `job_runs` 判斷目前時段是否已執行過，
  所以容器重啟、主機關機後開機都會自動補跑最近一個錯過的時段；手動或外部 cron
  已經執行過的時段也不會重複執行。
- Webhook 重送不是註冊 job（route 也不寫 `job_runs`），直接呼叫同一個
  `webhooks_service.process_due_retries`；它只處理已到期的投遞，天生可補跑。
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import os
import signal
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from pathlib import Path

from sqlalchemy import func, select

import app.main  # noqa: F401 — 與 API 相同的 import 圖：載入所有 model、設定日誌
from app.clock import TAIPEI
from app.db.session import SessionLocal, engine
from app.models.job_run import JobRun
from app.repositories import job_runs_repository
from app.services import (  # noqa: F401 — import 觸發 job 註冊（與 routes/jobs.py 相同）
    expiry_scan,
    jobs_service,
    line_group_push,
    notification_schedule_service,
    reports_service,
    webhooks_service,
)

logger = logging.getLogger("ims.scheduler")

#: 每輪檢查間隔（秒）
TICK_SECONDS = 30
#: `running` 超過這段時間視為前一個行程已中斷，可重新執行
RUNNING_GRACE = timedelta(minutes=30)
#: 失敗後至少隔這麼久才重試
RETRY_AFTER = timedelta(minutes=15)
#: 同一個時段最多執行幾次（含第一次）
MAX_ATTEMPTS = 3
HEARTBEAT = Path(tempfile.gettempdir()) / "ims-scheduler-heartbeat"

Slot = Callable[[datetime], datetime]


@dataclass(frozen=True)
class Plan:
    """一個 job 的排程：`slot(now)` 回傳不晚於 `now` 的最近一個排定時刻。"""

    name: str
    describe: str
    slot: Slot


def daily_slot(now: datetime, at: time) -> datetime:
    slot = now.replace(hour=at.hour, minute=at.minute, second=0, microsecond=0)
    return slot if slot <= now else slot - timedelta(days=1)


def weekly_slot(now: datetime, at: time, weekday: int = 0) -> datetime:
    slot = daily_slot(now, at)
    return slot - timedelta(days=(slot.weekday() - weekday) % 7)


def monthly_slot(now: datetime, at: time) -> datetime:
    slot = now.replace(day=1, hour=at.hour, minute=at.minute, second=0, microsecond=0)
    if slot > now:
        slot = (slot - timedelta(days=1)).replace(day=1)
    return slot


def interval_slot(now: datetime, minutes: int) -> datetime:
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    elapsed = int((now - midnight).total_seconds() // 60)
    return midnight + timedelta(minutes=elapsed - elapsed % minutes)


def _env_flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def _env_minutes(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    value = int(raw)
    if value < 0 or value > 1440:
        raise ValueError(f"{name} 必須介於 0 與 1440 之間")
    return value


def _env_time(name: str, default: str) -> time:
    raw = os.environ.get(name, "").strip() or default
    try:
        hour, minute = raw.split(":")
        return time(int(hour), int(minute))
    except ValueError as exc:
        raise ValueError(f"{name} 必須是 HH:MM（Asia/Taipei），目前為 {raw!r}") from exc


def build_plans() -> list[Plan]:
    """依環境變數建立排程表。新增 job 時在這裡加一列。"""
    at = _env_time("SCHEDULER_DAILY_TIME", "09:00")
    label = at.strftime("%H:%M")
    plans = [
        Plan("expiry-scan", f"每日 {label}", lambda now: daily_slot(now, at)),
        Plan("report.weekly", f"每週一 {label}", lambda now: weekly_slot(now, at)),
        Plan("report.monthly", f"每月 1 日 {label}", lambda now: monthly_slot(now, at)),
    ]
    digest = _env_minutes("SCHEDULER_DIGEST_MINUTES", 15)
    if digest:
        plans.append(
            Plan("notification-digest", f"每 {digest} 分鐘", lambda now: interval_slot(now, digest))
        )
        # Phase 55：LINE 家庭群組摘要。每個群組自己的推播時刻由 job 內部判斷，
        # 這裡只需定期檢查；沒有綁定群組或未到時間時 job 不會送出任何訊息。
        plans.append(
            Plan("line-group-digest", f"每 {digest} 分鐘", lambda now: interval_slot(now, digest))
        )
    return plans


def _aware(stamp: datetime) -> datetime:
    # SQLite 回傳 naive；一律視為 UTC（與 jobs_service.is_stale 相同）
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=UTC)


def should_run(
    *, slot: datetime, now: datetime, attempts: int, last_status: str | None, last_started: datetime | None
) -> bool:
    """`attempts`＝此時段開始後已有幾筆 `job_runs`；`last_*`＝該 job 最新一筆（不限時段）。"""
    if last_started is not None and last_status == "running" and now - last_started < RUNNING_GRACE:
        return False  # 可能仍在執行（例如管理員剛手動觸發）
    if attempts == 0:
        return True
    if last_status == "succeeded":
        return False
    if attempts >= MAX_ATTEMPTS:
        return False
    return last_started is None or now - last_started >= RETRY_AFTER


async def is_due(session, plan: Plan, now: datetime) -> bool:
    slot = plan.slot(now.astimezone(TAIPEI))
    attempts = await session.scalar(
        select(func.count()).select_from(JobRun).where(
            JobRun.job_name == plan.name, JobRun.started_at >= slot.astimezone(UTC)
        )
    )
    last = await job_runs_repository.latest(session, plan.name)
    return should_run(
        slot=slot,
        now=now,
        attempts=attempts or 0,
        last_status=last.status if last else None,
        last_started=_aware(last.started_at) if last else None,
    )


async def run_due_jobs(plans: list[Plan], now: datetime) -> list[JobRun]:
    """檢查每個排程，執行到期者；單一 job 的例外不影響其他 job。"""
    finished: list[JobRun] = []
    for plan in plans:
        if plan.name not in jobs_service.JOBS:
            continue
        try:
            async with SessionLocal() as session:
                if not await is_due(session, plan, now):
                    continue
                row = await jobs_service.run_job(session, plan.name)
        except Exception:  # noqa: BLE001 — 例如資料庫暫時無法連線；下一輪再試
            logger.exception("排程 %s 無法執行", plan.name)
            continue
        logger.info("job %s %s：%s", row.job_name, row.status, row.result)
        finished.append(row)
    return finished


async def retry_webhooks() -> dict[str, int] | None:
    try:
        async with SessionLocal() as session:
            outcome = await webhooks_service.process_due_retries(session)
    except Exception:  # noqa: BLE001
        logger.exception("webhook 重送失敗")
        return None
    if outcome.get("processed"):
        logger.info("webhook 重送：%s", outcome)
    return outcome


def _warn_unscheduled(plans: list[Plan]) -> None:
    planned = {plan.name for plan in plans}
    for name in sorted(set(jobs_service.JOBS) - planned):
        logger.warning("job %s 已註冊但沒有排程；請在 scripts/scheduler.py 的 build_plans 加入", name)
    for name in sorted(planned - set(jobs_service.JOBS)):
        logger.warning("排程 %s 沒有對應的已註冊 job，已略過", name)


async def serve() -> None:
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, stop.set)
        except NotImplementedError:  # Windows 開發環境
            pass

    enabled = _env_flag("SCHEDULER_ENABLED", True)
    plans = build_plans() if enabled else []
    webhook_every = _env_minutes("SCHEDULER_WEBHOOK_RETRY_MINUTES", 5) if enabled else 0
    if enabled:
        _warn_unscheduled(plans)
        logger.info(
            "排程器啟動（Asia/Taipei）：%s；webhook 重送 %s",
            "、".join(f"{plan.name}＝{plan.describe}" for plan in plans),
            f"每 {webhook_every} 分鐘" if webhook_every else "停用",
        )
    else:
        logger.info("SCHEDULER_ENABLED=false：排程器待命，不執行任何 job")

    next_webhook = datetime.now(UTC)
    while not stop.is_set():
        HEARTBEAT.touch()
        now = datetime.now(UTC)
        if enabled:
            await run_due_jobs(plans, now)
            if webhook_every and now >= next_webhook:
                await retry_webhooks()
                next_webhook = now + timedelta(minutes=webhook_every)
        try:
            await asyncio.wait_for(stop.wait(), timeout=TICK_SECONDS)
        except TimeoutError:
            pass
    logger.info("排程器停止")


async def show(plans: list[Plan]) -> None:
    now = datetime.now(UTC)
    async with SessionLocal() as session:
        for plan in plans:
            last = await job_runs_repository.latest(session, plan.name)
            slot = plan.slot(now.astimezone(TAIPEI))
            due = await is_due(session, plan, now)
            print(
                f"{plan.name:<22} {plan.describe:<14} 目前時段 {slot:%Y-%m-%d %H:%M} "
                f"上次 {_aware(last.started_at).astimezone(TAIPEI):%Y-%m-%d %H:%M} {last.status}"
                if last
                else f"{plan.name:<22} {plan.describe:<14} 目前時段 {slot:%Y-%m-%d %H:%M} 尚未執行",
                "（到期）" if due else "",
            )


async def main() -> int:
    parser = argparse.ArgumentParser(description="IMS 內建排程器")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="檢查一輪到期的 job 後結束")
    mode.add_argument("--run", metavar="JOB_NAME", help="立即執行一個已註冊的 job")
    mode.add_argument("--list", action="store_true", help="列出排程與上次執行")
    args = parser.parse_args()
    try:
        if args.run:
            try:
                async with SessionLocal() as session:
                    row = await jobs_service.run_job(session, args.run)
            except jobs_service.UnknownJobError:
                print(f"未知的 job：{args.run}；可用：{'、'.join(sorted(jobs_service.JOBS))}")
                return 2
            print(f"{row.job_name} {row.status} {row.result}")
            return 0 if row.status == "succeeded" else 1
        if args.list:
            await show(build_plans())
            return 0
        if args.once:
            rows = await run_due_jobs(build_plans(), datetime.now(UTC))
            await retry_webhooks()
            for row in rows:
                print(f"{row.job_name} {row.status} {row.result}")
            return 0 if all(row.status == "succeeded" for row in rows) else 1
        await serve()
        return 0
    finally:
        await engine.dispose()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
