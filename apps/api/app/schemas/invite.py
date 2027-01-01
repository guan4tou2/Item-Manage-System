from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.group import MemberRole

InviteStatus = Literal["active", "expired", "used_up", "revoked"]


class InviteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=100)
    expires_in_days: int = Field(default=7, ge=1, le=30)
    max_uses: int = Field(default=1, ge=1, le=50)
    #: 選填：註冊後自動加入的家庭群組（建立者必須是該群組的擁有者或 admin）。
    group_id: UUID | None = None
    group_role: MemberRole = "editor"


class InviteRead(BaseModel):
    id: UUID
    token_prefix: str
    note: str | None
    status: InviteStatus
    expires_at: datetime
    max_uses: int
    use_count: int
    group_id: UUID | None
    group_name: str | None
    group_role: MemberRole | None
    created_by_username: str | None
    created_at: datetime
    last_used_at: datetime | None
    revoked_at: datetime | None


class InviteCreated(InviteRead):
    token: str  # 只在建立當下回傳一次


class InviteCheckRequest(BaseModel):
    token: str = Field(max_length=128)


class InviteCheckResponse(BaseModel):
    valid: bool
    group_name: str | None = None
    expires_at: datetime | None = None
