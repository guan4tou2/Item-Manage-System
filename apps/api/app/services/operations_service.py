"""Read-only installation status. Never return names, paths, or notification contents."""
from datetime import UTC, datetime, timedelta
from pathlib import Path
import shutil

from pydantic import AwareDatetime, BaseModel, ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import _utcnow
from app.models.favorite_audit_token import AuditLog
from app.models.image import Image
from app.models.notification import Notification
from app.models.user import User
from app.repositories import job_runs_repository
from app.services import jobs_service


class Receipt(BaseModel):
    at: AwareDatetime
    created_at: AwareDatetime | None
    restored: bool = False


class BackupState(BaseModel):
    verified: Receipt | None
    failed_at: datetime | None
    unreadable: bool


class RunState(BaseModel):
    name: str
    status: str | None
    started_at: datetime | None
    stale: bool
    hours: int
    errors: int


class OperationsOverview(BaseModel):
    checked_at: datetime
    backup: BackupState
    runs: list[RunState]
    total_bytes: int | None
    free_bytes: int | None
    files: int
    media_bytes: int
    notices_24h: int
    tested_at: datetime | None
    tested_channels: dict[str, bool]


def read_backups(root: Path) -> BackupState:
    state = BackupState(verified=None, failed_at=None, unreadable=False)
    for kind in ("verified", "failed"):
        path = root / ".ims-status" / f"{kind}.json"
        try:
            receipt = Receipt.model_validate_json(path.read_bytes())
            if kind == "verified":
                if not receipt.created_at or receipt.created_at > receipt.at:
                    state.unreadable = True
                else:
                    state.verified = receipt
            elif not state.verified or receipt.at > state.verified.at:
                state.failed_at = receipt.at
        except FileNotFoundError:
            continue
        except (OSError, ValidationError):
            state.unreadable = True
    return state


def utc(stamp: datetime) -> datetime:
    return stamp.astimezone(UTC) if stamp.tzinfo else stamp.replace(tzinfo=UTC)


async def overview(session: AsyncSession, user: User) -> OperationsOverview:
    now = _utcnow()
    root = Path(get_settings().media_dir)
    try:
        disk = shutil.disk_usage(root)
    except OSError:
        disk = None
    files, media_bytes = (await session.execute(select(
        func.count(Image.id), func.coalesce(func.sum(Image.size_bytes), 0),
    ))).one()
    notices = await session.scalar(select(func.count(Notification.id)).where(
        Notification.created_at >= now - timedelta(days=1),
    ))
    last_test = await session.scalar(select(AuditLog).where(
        AuditLog.user_id == user.id, AuditLog.action == "notification.test_delivery",
    ).order_by(AuditLog.created_at.desc()).limit(1))
    tests = (last_test.meta or {}).get("channels", {}) if last_test else {}
    runs = []
    for name, spec in sorted(jobs_service.JOBS.items()):
        last = await job_runs_repository.latest(session, name)
        runs.append(RunState(
            name=name, status=last.status if last else None,
            started_at=utc(last.started_at) if last else None,
            stale=jobs_service.is_stale(last, spec.stale_after_hours),
            hours=spec.stale_after_hours, errors=len((last.result or {}).get("errors") or []) if last else 0,
        ))
    return OperationsOverview(
        checked_at=now, backup=read_backups(root), runs=runs,
        total_bytes=disk.total if disk else None, free_bytes=disk.free if disk else None,
        files=files, media_bytes=media_bytes, notices_24h=notices or 0,
        tested_at=utc(last_test.created_at) if last_test else None,
        tested_channels={key: value for key, value in tests.items()
                         if key in ("email", "line", "telegram", "web_push") and isinstance(value, bool)},
    )
