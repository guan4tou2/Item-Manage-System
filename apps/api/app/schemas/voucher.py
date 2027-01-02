from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, Field

from app.schemas.types import TrimmedStr

#: 名稱與網頁產生條碼的函式庫（bwip-js）相同；`text` 是沒有條碼、只念號碼的
CodeFormat = Literal[
    "code128", "code39", "code93", "rationalizedCodabar", "ean13", "ean8", "upca",
    "interleaved2of5", "qrcode", "datamatrix", "pdf417", "azteccode", "text",
]
MAX_CODES = 6
MAX_USES = 999
MAX_REMIND_DAYS = 60


def _blank_to_none(value: object) -> object:
    return (value.strip() or None) if isinstance(value, str) else value


OptionalText = BeforeValidator(_blank_to_none)


class VoucherCode(BaseModel):
    value: Annotated[TrimmedStr, Field(min_length=1, max_length=1000)]
    format: CodeFormat = "code128"


class VoucherCreate(BaseModel):
    name: Annotated[TrimmedStr, Field(min_length=1, max_length=100)]
    store: Annotated[Annotated[str, Field(max_length=60)] | None, OptionalText] = None
    codes: list[VoucherCode] = Field(default_factory=list, max_length=MAX_CODES)
    image_id: UUID | None = None
    note: Annotated[Annotated[str, Field(max_length=500)] | None, OptionalText] = None
    expires_on: date | None = None
    #: 提早幾天提醒；0 只在當天提醒，null 不提醒
    remind_days: int | None = Field(default=7, ge=0, le=MAX_REMIND_DAYS)
    #: null＝不限次數（會員卡）
    uses_total: int | None = Field(default=1, ge=1, le=MAX_USES)
    #: 沒帶時跟新物品一樣先讓家人看到；明確帶 null 是只有自己
    household_id: UUID | None = None


class VoucherUpdate(BaseModel):
    name: Annotated[TrimmedStr, Field(min_length=1, max_length=100)] | None = None
    store: Annotated[Annotated[str, Field(max_length=60)] | None, OptionalText] = None
    codes: list[VoucherCode] | None = Field(default=None, max_length=MAX_CODES)
    image_id: UUID | None = None
    note: Annotated[Annotated[str, Field(max_length=500)] | None, OptionalText] = None
    expires_on: date | None = None
    remind_days: int | None = Field(default=None, ge=0, le=MAX_REMIND_DAYS)
    uses_total: int | None = Field(default=None, ge=1, le=MAX_USES)
    household_id: UUID | None = None


class VoucherRead(BaseModel):
    id: UUID
    owner_id: UUID
    owner_username: str
    household_id: UUID | None
    name: str
    store: str | None
    codes: list[VoucherCode]
    image_id: UUID | None
    note: str | None
    expires_on: date | None
    days_left: int | None
    remind_days: int | None
    uses_total: int | None
    uses_count: int
    last_used_at: datetime | None
    last_used_by: str | None
    status: Literal["active", "used", "expired"]
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class VoucherUse(BaseModel):
    """`uses_count` 是畫面上看到的已用次數：別人剛用過就會對不起來，回 409。"""

    uses_count: int = Field(ge=0, le=MAX_USES)


class VoucherImage(BaseModel):
    image_id: UUID


class VoucherImageCodes(BaseModel):
    codes: list[VoucherCode]
