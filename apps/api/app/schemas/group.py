from __future__ import annotations
from datetime import datetime
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.types import TrimmedStr

#: Stored membership roles. `owner` is never stored — it is derived from
#: `groups.owner_id` (single source of truth, checked before the role).
MemberRole = Literal["admin", "editor", "viewer"]
#: Effective role of a member: the stored role, or `owner` for the group owner.
EffectiveRole = Literal["owner", "admin", "editor", "viewer"]


class GroupCreate(BaseModel):
    name: TrimmedStr = Field(min_length=1, max_length=100)


class GroupUpdate(BaseModel):
    name: Optional[TrimmedStr] = Field(default=None, min_length=1, max_length=100)
    model_config = ConfigDict(extra="forbid")


class GroupMemberRead(BaseModel):
    user_id: UUID
    username: str
    joined_at: datetime
    expires_at: datetime | None = None
    role: EffectiveRole


class GroupSummary(BaseModel):
    id: UUID
    name: str
    owner_id: UUID
    owner_username: str
    is_owner: bool
    member_count: int
    created_at: datetime
    updated_at: datetime
    my_role: EffectiveRole


class GroupDetail(GroupSummary):
    members: list[GroupMemberRead]


class GroupAddMember(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    role: MemberRole = "editor"


class GroupMemberRoleUpdate(BaseModel):
    role: MemberRole
    model_config = ConfigDict(extra="forbid")


class GroupInviteCreate(BaseModel):
    role: MemberRole = "viewer"
    viewer_hours: int | None = Field(default=None, ge=1, le=168)

    @model_validator(mode="after")
    def validate_viewer_hours(self) -> "GroupInviteCreate":
        if self.viewer_hours is not None and self.role != "viewer":
            raise ValueError("temporary access is only available for viewers")
        return self


class GroupInviteRead(BaseModel):
    token: str
    expires_at: datetime
    #: 沒有帳號的人也可以用這條連結建立帳號（邀請制網站，由網站管理員產生時）。
    can_sign_up: bool = False


class GroupInviteAccept(BaseModel):
    token: str = Field(min_length=32, max_length=128)


class GroupInvitePreview(BaseModel):
    """邀請連結的內容：接受前（含登入前）讓受邀者知道是誰邀請加入哪個家庭群組。"""

    group_id: UUID
    group_name: str
    owner_username: str
    member_count: int
    role: MemberRole
    viewer_hours: int | None = None
    expires_at: datetime
    #: 這條連結也能用來建立帳號。
    can_sign_up: bool = False


class GroupOwnershipTransfer(BaseModel):
    user_id: UUID
