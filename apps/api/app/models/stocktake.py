from __future__ import annotations
import uuid
from datetime import datetime
from typing import Optional
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class Stocktake(Base):
    __tablename__ = "stocktakes"
    __table_args__ = (
        CheckConstraint(
            "status IN ('open','completed','cancelled')",
            name="ck_stocktakes_status_valid",
        ),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    household_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    assignments: Mapped[dict[str, str]] = mapped_column(JSON, default=dict, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="open")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class StocktakeItem(Base):
    __tablename__ = "stocktake_items"
    __table_args__ = (
        UniqueConstraint("stocktake_id", "item_id", name="uq_stocktake_items_st_item"),
        CheckConstraint(
            "(count_source IS NULL AND counted_at IS NULL) OR "
            "(count_source IS NOT NULL AND count_source = 'recorded' AND counted_at IS NULL) OR "
            "(count_source IS NOT NULL AND count_source IN ('online', 'offline') AND counted_at IS NOT NULL)",
            name="ck_stocktake_items_count_time",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stocktake_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("stocktakes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    item_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    counted_by_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    expected_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    actual_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    counted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    count_source: Mapped[str | None] = mapped_column(String(12))
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
