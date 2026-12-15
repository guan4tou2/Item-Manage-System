from datetime import date, datetime
from uuid import UUID

from sqlalchemy import Date, DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class NotificationSchedule(Base):
    __tablename__ = "notification_schedules"

    user_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Taipei")
    quiet_start: Mapped[int | None]
    quiet_end: Mapped[int | None]
    digest_time: Mapped[int | None]
    digest_channel: Mapped[str] = mapped_column(String(16), default="in_app")
    last_digest_on: Mapped[date | None] = mapped_column(Date)
    enabled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
