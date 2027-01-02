from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.schemas.types import TrimmedStr

ProviderName = Literal["line", "google"]


class AuthOptions(BaseModel):
    """登入／註冊頁需要的公開資訊。"""

    providers: list[ProviderName]
    registration_mode: Literal["open", "invite"]
    #: 現在註冊是否需要邀請（invite 模式且已有帳號）。
    invite_required: bool


class OAuthStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    invite_token: str | None = Field(default=None, max_length=128)
    #: 完成後要回到的站內路徑；不是站內相對路徑就忽略。
    next: str | None = Field(default=None, max_length=512)


class IdentityLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: 有密碼的帳號必填
    current_password: str | None = Field(default=None, max_length=128)


class OAuthStartResponse(BaseModel):
    authorization_url: str


class OAuthPending(BaseModel):
    provider: ProviderName
    display_name: str | None
    suggested_email: str | None


class OAuthCompleteRequest(BaseModel):
    email: EmailStr
    username: TrimmedStr = Field(min_length=3, max_length=64)


class IdentityRead(BaseModel):
    provider: ProviderName
    display_name: str | None
    email: str | None
    created_at: datetime
    last_login_at: datetime | None


class LoginMethods(BaseModel):
    has_password: bool
    identities: list[IdentityRead]
    #: 站台目前啟用的供應商（決定能不能新增連結）。
    providers: list[ProviderName]


class InitialPasswordRequest(BaseModel):
    new_password: str = Field(min_length=8, max_length=128)
