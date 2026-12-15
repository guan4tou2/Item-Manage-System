from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.favorite_audit_token import JSONType
from app.models.user import GUID


class InventoryMovement(Base):
    __tablename__ = "inventory_movements"
    __table_args__ = (UniqueConstraint("item_id", "actor_id", "request_id"),)

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    item_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("items.id", ondelete="CASCADE"), index=True)
    actor_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    household_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("groups.id", ondelete="SET NULL"), index=True)
    request_id: Mapped[UUID | None] = mapped_column(GUID())
    request_payload: Mapped[dict | None] = mapped_column(JSONType)
    reason: Mapped[str] = mapped_column(String(32))
    delta: Mapped[int] = mapped_column(Integer)
    quantity: Mapped[int] = mapped_column(Integer)
    tracked: Mapped[bool] = mapped_column(Boolean)
    batches: Mapped[dict[str, int]] = mapped_column(JSONType)
    openings: Mapped[dict[str, int]] = mapped_column(JSONType, default=dict, server_default="{}")
    waste_cost: Mapped[Decimal | None] = mapped_column(Numeric(24, 2))
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reversal_of: Mapped[UUID | None] = mapped_column(GUID(), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
