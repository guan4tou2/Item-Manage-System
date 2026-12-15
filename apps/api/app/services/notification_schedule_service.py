from __future__ import annotations

from collections import Counter
import logging
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import _utcnow
from app.models.notification import Notification
from app.models.notification_schedule import NotificationSchedule
from app.models.user import User
from app.schemas.notification_schedule import NotificationScheduleRead, NotificationScheduleWrite
from app.services import jobs_service, notification_prefs

logger = logging.getLogger(__name__)

DIGEST_TYPE = "notification.daily_digest"
IMPORTANT = frozenset({"expired", "loan_overdue", "system.delivery_test"})


def _minutes(value: str | None) -> int | None:
    if value is None:
        return None
    hours, minutes = value.split(":")
    return int(hours) * 60 + int(minutes)


def _HHMM(value: int | None) -> str | None:
    return None if value is None else f"{value // 60:02d}:{value % 60:02d}"


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _quiet(schedule: NotificationSchedule, local_now: datetime) -> bool:
    if schedule.quiet_start is None or schedule.quiet_end is None:
        return False
    minute = local_now.hour * 60 + local_now.minute
    if schedule.quiet_start < schedule.quiet_end:
        return schedule.quiet_start <= minute < schedule.quiet_end
    return minute >= schedule.quiet_start or minute < schedule.quiet_end


async def external_allowed(
    session: AsyncSession, user_id: UUID, notification_type: str, *, now: datetime | None = None,
) -> bool:
    if notification_type in IMPORTANT or notification_prefs.resolve_emit_type(notification_type) in notification_prefs.LOCKED_TYPES:
        return True
    schedule = await session.get(NotificationSchedule, user_id)
    if schedule is None or schedule.quiet_start is None:
        return True
    return not _quiet(schedule, (now or _utcnow()).astimezone(ZoneInfo(schedule.timezone)))


async def _channels(session: AsyncSession, user_id: UUID) -> list[str]:
    availability = await notification_prefs.channel_availability(session, user_id)
    settings = get_settings()
    configured = {
        "in_app": True,
        "email": bool(settings.smtp_host and settings.smtp_from),
        "line": bool(settings.line_channel_access_token),
        "telegram": bool(settings.telegram_bot_token),
        "web_push": bool(settings.vapid_private_key and settings.vapid_public_key),
    }
    return [key for key in notification_prefs.CHANNELS if availability[key] and configured[key]]


async def read(session: AsyncSession, user_id: UUID) -> NotificationScheduleRead:
    schedule = await session.get(NotificationSchedule, user_id)
    return NotificationScheduleRead(
        timezone=schedule.timezone if schedule else "Asia/Taipei",
        quiet_start=_HHMM(schedule.quiet_start) if schedule else None,
        quiet_end=_HHMM(schedule.quiet_end) if schedule else None,
        digest_time=_HHMM(schedule.digest_time) if schedule else None,
        digest_channel=schedule.digest_channel if schedule else "in_app",
        last_digest_on=schedule.last_digest_on if schedule else None,
        available_channels=await _channels(session, user_id),
    )


async def save(session: AsyncSession, user_id: UUID, body: NotificationScheduleWrite) -> NotificationScheduleRead:
    if body.digest_time and body.digest_channel not in await _channels(session, user_id):
        raise HTTPException(422, "digest_channel_unavailable")
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(User.__table__).where(User.id == user_id).values(updated_at=User.updated_at))
    await session.scalar(select(User.id).where(User.id == user_id).with_for_update())
    schedule = await session.scalar(
        select(NotificationSchedule).where(NotificationSchedule.user_id == user_id)
        .with_for_update().execution_options(populate_existing=True),
    )
    if schedule is None:
        schedule = NotificationSchedule(user_id=user_id)
        session.add(schedule)
    if schedule.digest_time is None and body.digest_time is not None:
        schedule.enabled_at = _utcnow()
    schedule.timezone = body.timezone
    schedule.quiet_start = _minutes(body.quiet_start)
    schedule.quiet_end = _minutes(body.quiet_end)
    schedule.digest_time = _minutes(body.digest_time)
    schedule.digest_channel = body.digest_channel
    await session.commit()
    return await read(session, user_id)


def _digest_slot(schedule: NotificationSchedule, now: datetime) -> tuple[date, datetime, datetime] | None:
    if schedule.digest_time is None:
        return None
    zone = ZoneInfo(schedule.timezone)
    local = now.astimezone(zone)
    if _quiet(schedule, local):
        return None
    at = time(schedule.digest_time // 60, schedule.digest_time % 60)
    day = local.date() if local.time() >= at else local.date() - timedelta(days=1)
    if schedule.last_digest_on is not None and day <= schedule.last_digest_on:
        return None
    end = datetime.combine(day, at, zone).astimezone(UTC)
    start = datetime.combine(day - timedelta(days=1), at, zone).astimezone(UTC)
    enabled_at = _utc(schedule.enabled_at)
    if end <= enabled_at:
        return None
    return day, max(start, enabled_at), end


def _content(summary: Counter, language: str) -> tuple[str, str]:
    total = sum(summary.values())
    if language == "en":
        title = f"Daily digest · {total} unread"
        labels = {"items": "Inventory", "collab": "Household", "system": "System", "other": "Other"}
    else:
        title = f"每日摘要 · {total} 則未讀"
        labels = {"items": "庫存", "collab": "家庭", "system": "系統", "other": "其他"}
    return title, " · ".join(f"{labels[key]} {summary[key]}" for key in labels if summary[key])


async def _run_for_user(session: AsyncSession, user_id: UUID, now: datetime) -> bool:
    user = await session.get(User, user_id)
    if user is None or not user.is_active:
        return False
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(
            update(NotificationSchedule).where(NotificationSchedule.user_id == user_id)
            .values(last_digest_on=NotificationSchedule.last_digest_on),
        )
    schedule = await session.scalar(
        select(NotificationSchedule).where(NotificationSchedule.user_id == user_id)
        .with_for_update().execution_options(populate_existing=True),
    )
    slot = _digest_slot(schedule, now) if schedule is not None else None
    if slot is None:
        return False
    label, start, end = slot
    channel = schedule.digest_channel
    rows = await session.execute(
        select(Notification.type, func.count(Notification.id))
        .where(Notification.user_id == user.id, Notification.read_at.is_(None),
               Notification.created_at >= start, Notification.created_at < end,
               Notification.type != DIGEST_TYPE, Notification.type != "system.delivery_test")
        .group_by(Notification.type),
    )
    summary = Counter()
    groups = dict(notification_prefs.TYPES)
    for kind, count in rows:
        if await notification_prefs.is_enabled(session, user_id, type=kind, channel=channel):
            summary[groups.get(notification_prefs.resolve_emit_type(kind), "other")] += count
    schedule.last_digest_on = label
    if not summary:
        await session.commit()
        return False
    title, body = _content(summary, (user.preferences or {}).get("language", "zh-TW"))
    if channel == "in_app":
        session.add(Notification(user_id=user_id, type=DIGEST_TYPE, title=title, body=body, link="/notifications"))
        await session.commit()
        return True

    # Claim the scheduled slot before dispatch to avoid sending duplicate external digests.
    await session.commit()
    from app.services.external_notifications import deliver_all

    result = await deliver_all(
        session, user_id=user_id, type=DIGEST_TYPE, title=title, body=body, link="/notifications",
        exclude=frozenset(set(notification_prefs.CHANNELS) - {channel}),
    )
    if not result.get(channel):
        raise RuntimeError(f"digest delivery failed on {channel}")
    return True


async def run_digest(session: AsyncSession, _today: date, *, now: datetime | None = None) -> jobs_service.JobResult:
    now = now or _utcnow()
    users = list(await session.scalars(select(NotificationSchedule.user_id).where(NotificationSchedule.digest_time.is_not(None))))
    outcome = jobs_service.JobResult()
    for user_id in users:
        outcome.processed += 1
        try:
            if await _run_for_user(session, user_id, now):
                outcome.emitted += 1
        except Exception as error:
            logger.exception("daily digest failed for user %s", user_id)
            outcome.errors.append(type(error).__name__)
        finally:
            await session.rollback()
    return outcome


jobs_service.register(jobs_service.JobSpec(name="notification-digest", run=run_digest))
