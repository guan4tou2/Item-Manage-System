from datetime import datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class HouseholdAdvance(Base):
    __tablename__ = "household_advances"

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    household_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    receipt_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("shopping_events.id", ondelete="CASCADE"), unique=True)
    payer_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    payer_name: Mapped[str] = mapped_column(String(64))
    creator_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    request_id: Mapped[UUID] = mapped_column(GUID())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class HouseholdShare(Base):
    __tablename__ = "household_shares"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_household_share_positive"),
        UniqueConstraint("advance_id", "member_id", name="uq_household_share_member"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    advance_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("household_advances.id", ondelete="CASCADE"), index=True)
    member_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    member_name: Mapped[str] = mapped_column(String(64))
    is_payer: Mapped[bool]
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))


class HouseholdPayment(Base):
    __tablename__ = "household_payments"
    __table_args__ = (
        CheckConstraint("amount <> 0", name="ck_household_payment_nonzero"),
        UniqueConstraint("share_id", "request_id", name="uq_household_payment_request"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    share_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("household_shares.id", ondelete="CASCADE"), index=True)
    actor_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    actor_name: Mapped[str] = mapped_column(String(64))
    request_id: Mapped[UUID] = mapped_column(GUID())
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
