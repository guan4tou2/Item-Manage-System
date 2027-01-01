"""Phase 55：LINE webhook、綁定碼與群組綁定。

- `LineBindingCode`：短效、單次使用的綁定碼（只存 SHA-256 摘要）。`kind="user"`
  把傳送者的 LINE userId 連到 `user_id`；`kind="group"` 把訊息所在的 LINE 群組
  連到 `group_id`。
- `LineGroupLink`：LINE 群組 ↔ IMS 家庭群組（雙向各自唯一）＋每群推播設定。
- `LineWebhookEvent`：已處理的 `webhookEventId`，用於重送去重。
"""
from __future__ import annotations

import uuid
from datetime import date, datetime
from uuid import UUID

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, _utcnow
from app.models.user import GUID

#: 推播模式：關閉／每日摘要／每週摘要（週一）
PUSH_MODES = ("off", "daily", "weekly")
#: 預設摘要時間（Asia/Taipei，當日分鐘數）＝ 09:00
DEFAULT_DIGEST_MINUTES = 9 * 60


class LineBindingCode(Base):
    __tablename__ = "line_binding_codes"
    __table_args__ = (
        UniqueConstraint("code_digest", name="uq_line_binding_codes_digest"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    code_digest: Mapped[str] = mapped_column(String(64), nullable=False)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    #: 產生者；`kind="user"` 時即為要綁定的帳號
    user_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    group_id: Mapped[UUID | None] = mapped_column(
        GUID(), ForeignKey("groups.id", ondelete="CASCADE"), nullable=True, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False
    )


class LineGroupLink(Base):
    __tablename__ = "line_group_links"
    __table_args__ = (
        UniqueConstraint("group_id", name="uq_line_group_links_group"),
        UniqueConstraint("line_group_id", name="uq_line_group_links_line_group"),
    )

    id: Mapped[UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    group_id: Mapped[UUID] = mapped_column(
        GUID(), ForeignKey("groups.id", ondelete="CASCADE"), nullable=False
    )
    line_group_id: Mapped[str] = mapped_column(String(64), nullable=False)
    line_group_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    bound_by: Mapped[UUID | None] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    push_mode: Mapped[str] = mapped_column(
        String(8), nullable=False, default="daily", server_default="daily"
    )
    digest_time: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=DEFAULT_DIGEST_MINUTES,
        server_default=text(str(DEFAULT_DIGEST_MINUTES)),
    )
    #: 已處理（含略過）的摘要日，確保每個摘要日最多處理一次
    last_digest_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    #: 最近一次處理結果：sent／empty／unchanged／quota／failed
    last_push_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    last_pushed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: 最近一次實際送出的內容摘要（相同內容一週內不重送，節省訊息額度）
    last_push_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False
    )


class LineWebhookEvent(Base):
    __tablename__ = "line_webhook_events"

    webhook_event_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False, index=True
    )
