from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class Handoff(Base):
    __tablename__ = "handoffs"
    __table_args__ = (
        CheckConstraint("kind IN ('reserve', 'find', 'return', 'child_return')", name="ck_handoffs_kind"),
        CheckConstraint("status IN ('open', 'reported', 'completed', 'cancelled')", name="ck_handoffs_status"),
        CheckConstraint(
            "(kind = 'reserve' AND quantity IS NOT NULL AND quantity > 0 AND expires_at IS NOT NULL) "
            "OR (kind <> 'reserve' AND quantity IS NULL AND expires_at IS NULL)",
            name="ck_handoffs_reservation_fields",
        ),
        Index("ix_handoffs_item_status", "item_id", "status"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    item_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("items.id", ondelete="CASCADE"))
    item_owner_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"))
    household_id: Mapped[UUID | None] = mapped_column(
        GUID(), ForeignKey("groups.id", ondelete="CASCADE"), index=True,
    )
    created_by: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    assignee_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    location_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("locations.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), default="open")
    quantity: Mapped[int | None] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(String(240))
    report_note: Mapped[str | None] = mapped_column(String(240))
    reported_by: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    completed_by: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
