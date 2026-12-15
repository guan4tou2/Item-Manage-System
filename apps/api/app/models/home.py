from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class HomeRecord(Base):
    __tablename__ = "home_records"
    __table_args__ = (
        CheckConstraint(
            "opening_quantity IS NULL OR (opening_quantity > 0 AND remaining_quantity IS NOT NULL AND remaining_quantity BETWEEN 0 AND opening_quantity)",
            name="ck_home_record_opening_quantity",
        ),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    item_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("items.id", ondelete="CASCADE"), index=True)
    batch_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("item_batches.id", ondelete="SET NULL"), index=True)
    opening_quantity: Mapped[int | None]
    remaining_quantity: Mapped[int | None]
    storage_zone: Mapped[str | None] = mapped_column(String(12))
    assignee_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    created_by: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    last_user_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    completed_by: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    completion_note: Mapped[str | None] = mapped_column(String(240))
    kind: Mapped[str] = mapped_column(String(20))
    note: Mapped[str] = mapped_column(String(240), default="")
    opened_on: Mapped[date | None] = mapped_column(Date)
    due_on: Mapped[date] = mapped_column(Date, index=True)
    interval_days: Mapped[int | None]
    notified_on: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
