from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class DailyUse(Base):
    """每天固定用多少（保健品、飼料、隱形眼鏡）。只用來估算何時用完，不會改動庫存數量。"""

    __tablename__ = "item_daily_uses"
    __table_args__ = (
        CheckConstraint("per_day > 0", name="ck_item_daily_uses_per_day_positive"),
        CheckConstraint("unit_amount >= 1", name="ck_item_daily_uses_unit_amount_positive"),
        CheckConstraint("remaining >= 0", name="ck_item_daily_uses_remaining_nonneg"),
    )

    item_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("items.id", ondelete="CASCADE"), primary_key=True)
    #: 全家每天合計用量，以 `dose_unit` 計
    per_day: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    dose_unit: Mapped[str] = mapped_column(String(32))
    #: 庫存的 1 個單位（例如 1 瓶）有多少 `dose_unit`
    unit_amount: Mapped[int] = mapped_column(Integer)
    #: 在 `counted_at` 那天還有多少；之後用天數與數量紀錄往後推
    remaining: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    counted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    #: 已提醒「快用完」的日期；剩的量回到門檻以上就清掉，下次快用完會再提醒
    notified_on: Mapped[date | None] = mapped_column(Date)
