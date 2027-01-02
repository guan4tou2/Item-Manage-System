from __future__ import annotations

from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import JSON, CheckConstraint, Date, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID


class Voucher(Base):
    """票券：折價券、超商禮券、會員卡這類「出示條碼就能用」的東西，可以跟家人共用。"""

    __tablename__ = "vouchers"
    __table_args__ = (
        CheckConstraint("uses_total IS NULL OR uses_total >= 1", name="ck_vouchers_uses_total_positive"),
        CheckConstraint("uses_count >= 0", name="ck_vouchers_uses_count_nonneg"),
        CheckConstraint("remind_days IS NULL OR remind_days >= 0", name="ck_vouchers_remind_days_nonneg"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    #: 看得到的家庭；空的是只有自己
    household_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("groups.id", ondelete="SET NULL"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    store: Mapped[str | None] = mapped_column(String(60))
    #: `[{"value": "...", "format": "code128"}]`；超商禮券常常有兩、三段條碼
    codes: Mapped[list[dict[str, str]]] = mapped_column(JSON, default=list)
    #: 截圖或照片原圖
    image_id: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("images.id", ondelete="SET NULL"), index=True)
    note: Mapped[str | None] = mapped_column(String(500))
    expires_on: Mapped[date | None] = mapped_column(Date, index=True)
    #: 提早幾天提醒（當天一定再提醒一次）；空的是不提醒。預設值在 schema：
    #: 欄位若有 default，明確存 None 會被換成預設值
    remind_days: Mapped[int | None] = mapped_column(Integer)
    #: 上次提醒時還剩幾天；改了到期日或提醒天數就清掉
    reminded_days: Mapped[int | None] = mapped_column(Integer)
    #: 總共可以用幾次；空的是不限次數（會員卡）
    uses_total: Mapped[int | None] = mapped_column(Integer)
    uses_count: Mapped[int] = mapped_column(Integer, default=0)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_by: Mapped[UUID | None] = mapped_column(GUID(), ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)
