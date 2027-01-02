from __future__ import annotations
from datetime import datetime
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


TokenAccess = Literal["full", "assistant_read", "assistant_write"]


class ApiTokenCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    access: TokenAccess = Field(default_factory=lambda: "full")
    #: `full` 必填（有密碼的帳號）：這種權杖改密碼後仍然有效
    current_password: str | None = Field(default=None, max_length=128)


class ApiTokenRead(BaseModel):
    id: UUID
    name: str
    access: TokenAccess
    last_used_at: Optional[datetime]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ApiTokenCreated(ApiTokenRead):
    token: str  # returned only once at creation
