from pydantic import BaseModel, EmailStr, Field

from app.schemas.types import TrimmedStr
from app.schemas.user import UserPublic


class RegisterRequest(BaseModel):
    email: EmailStr
    username: TrimmedStr = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=128)
    #: Phase 54：註冊邀請；invite 模式下除了第一個帳號以外都必填。
    invite_token: str | None = Field(default=None, max_length=128)


class LoginRequest(BaseModel):
    username: TrimmedStr
    password: str


class PasswordRecoveryRequest(BaseModel):
    email: EmailStr


class PasswordResetRequest(BaseModel):
    token: str
    password: str = Field(min_length=8, max_length=128)


class BootstrapAdminStatus(BaseModel):
    #: 站台目前沒有任何管理員，登入者可以呼叫 POST /api/auth/bootstrap-admin。
    available: bool


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic


class AccessTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
