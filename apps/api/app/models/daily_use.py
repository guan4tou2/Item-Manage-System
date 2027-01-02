from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class DailyUse(Base):
    """每天固定用多少（保健品、飼料、隱形眼鏡）。只用來估算何時用完，不會改動庫存數量。

    沒有 `DailyUsePerson` 時是大家用同一份；有的話是一人一罐，`per_day`、`remaining` 只存合計。
    """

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


class DailyUsePerson(Base):
    """一人一罐：誰在吃、一天多少、他開封中的那一罐還剩多少（都以 `DailyUse.counted_at` 那天為準）。"""

    __tablename__ = "item_daily_use_people"
    __table_args__ = (
        CheckConstraint("per_day > 0", name="ck_item_daily_use_people_per_day_positive"),
        CheckConstraint("remaining >= 0", name="ck_item_daily_use_people_remaining_nonneg"),
        CheckConstraint("empties >= 0", name="ck_item_daily_use_people_empties_nonneg"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    item_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("item_daily_uses.item_id", ondelete="CASCADE"), index=True,
    )
    position: Mapped[int] = mapped_column(Integer)
    #: 自由填寫；家人不一定有帳號，也可以是「爸爸、媽媽」
    name: Mapped[str] = mapped_column(String(40))
    per_day: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    remaining: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    #: 吃完了但還算在庫存數量裡的空罐
    empties: Mapped[int] = mapped_column(Integer, default=0)
