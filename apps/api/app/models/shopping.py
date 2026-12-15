from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


ACTIVE_SHOPPING = "status NOT IN ('received', 'cancelled')"


class ShoppingEntry(Base):
    __tablename__ = "shopping_entries"
    __table_args__ = (
        CheckConstraint("(owner_id IS NULL) <> (household_id IS NULL)", name="ck_shopping_scope"),
        CheckConstraint(
            "requested_quantity > 0 AND received_quantity >= 0 AND received_quantity <= requested_quantity",
            name="ck_shopping_quantities",
        ),
        CheckConstraint(
            "status IN ('open', 'claimed', 'shopping', 'deferred', 'purchased', 'partial', 'received', 'cancelled')",
            name="ck_shopping_status",
        ),
        Index(
            "uq_shopping_active_personal_item", "item_id", "owner_id", unique=True,
            postgresql_where=text(ACTIVE_SHOPPING + " AND owner_id IS NOT NULL"),
            sqlite_where=text(ACTIVE_SHOPPING + " AND owner_id IS NOT NULL"),
        ),
        Index(
            "uq_shopping_active_household_item", "item_id", "household_id", unique=True,
            postgresql_where=text(ACTIVE_SHOPPING + " AND household_id IS NOT NULL"),
            sqlite_where=text(ACTIVE_SHOPPING + " AND household_id IS NOT NULL"),
        ),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    item_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("items.id", ondelete="SET NULL"), index=True)
    owner_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    household_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    item_name: Mapped[str] = mapped_column(String(200))
    unit: Mapped[str] = mapped_column(String(32))
    requested_quantity: Mapped[int] = mapped_column(Integer)
    received_quantity: Mapped[int] = mapped_column(Integer, default=0)
    pending_quantity: Mapped[int | None] = mapped_column(Integer)
    pending_expiry_date: Mapped[date | None] = mapped_column(Date)
    pending_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    pending_currency: Mapped[str | None] = mapped_column(String(3))
    pending_draft_id: Mapped[UUID | None] = mapped_column(
        GUID(), ForeignKey("ai_draft_items.id", ondelete="SET NULL"), unique=True,
    )
    store: Mapped[str | None] = mapped_column(String(100))
    pack_size: Mapped[int | None] = mapped_column(Integer)
    unlisted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    out_of_stock: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    status: Mapped[str] = mapped_column(String(16), default="open")
    assignee_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class ShoppingEvent(Base):
    __tablename__ = "shopping_events"
    __table_args__ = (UniqueConstraint("entry_id", "request_id", name="uq_shopping_event_request"),)

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    entry_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("shopping_entries.id", ondelete="CASCADE"), index=True,
    )
    request_id: Mapped[UUID] = mapped_column(GUID())
    actor_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    actor_name: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(20))
    signature: Mapped[str] = mapped_column(String(64))
    quantity: Mapped[int | None] = mapped_column(Integer)
    expiry_date: Mapped[date | None] = mapped_column(Date)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    currency: Mapped[str | None] = mapped_column(String(3))
    store: Mapped[str | None] = mapped_column(String(100))
    note: Mapped[str | None] = mapped_column(String(200))
    unit: Mapped[str | None] = mapped_column(String(32))
    related_event_id: Mapped[UUID | None] = mapped_column(GUID(), index=True)
    movement_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("inventory_movements.id", ondelete="SET NULL"))
    receipt_id: Mapped[UUID | None] = mapped_column(GUID())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

class ShoppingBudget(Base):
    __tablename__ = "shopping_budgets"
    __table_args__ = (
        CheckConstraint("(owner_id IS NULL) <> (household_id IS NULL)", name="ck_shopping_budget_scope"),
        CheckConstraint("amount >= 0", name="ck_shopping_budget_amount"),
        UniqueConstraint("scope_key", "month", "currency", name="uq_shopping_budget_scope_month_currency"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"))
    household_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("groups.id", ondelete="CASCADE"))
    scope_key: Mapped[UUID] = mapped_column(GUID())
    month: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(String(3))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
