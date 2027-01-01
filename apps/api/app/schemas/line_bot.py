from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PushMode = Literal["off", "daily", "weekly"]
PushStatus = Literal["sent", "empty", "unchanged", "quota", "failed"]


class LineBindingCodeRead(BaseModel):
    """綁定碼只在產生當下回傳一次（資料庫僅存摘要）。"""

    code: str
    expires_at: datetime


class LineBindingStatus(BaseModel):
    #: 已設定 channel access token（可推播／回覆）
    configured: bool
    #: 已設定 channel secret（webhook 可用，才能用綁定碼）
    webhook_configured: bool
    linked: bool
    #: 連結是否經綁定碼驗證；手動貼上的 userId 為 False，不能用群組指令
    verified: bool
    bot_basic_id: str | None = None


class LineGroupStatus(BaseModel):
    configured: bool
    webhook_configured: bool
    bot_basic_id: str | None = None
    can_manage: bool
    bound: bool
    line_group_name: str | None = None
    bound_at: datetime | None = None
    push_mode: PushMode | None = None
    #: Asia/Taipei，`HH:MM`
    digest_time: str | None = None
    last_digest_on: date | None = None
    last_push_status: PushStatus | None = None
    last_pushed_at: datetime | None = None


class LineGroupSettingsUpdate(BaseModel):
    push_mode: PushMode | None = None
    digest_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    model_config = ConfigDict(extra="forbid")
