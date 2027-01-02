from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.types import TrimmedStr


class DailyUseWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: 每天合計用量；兩天一次填 0.5
    per_day: Decimal = Field(gt=0, le=10_000, max_digits=8, decimal_places=2)
    dose_unit: TrimmedStr = Field(min_length=1, max_length=32)
    #: 庫存的 1 個單位有多少 `dose_unit`（1 瓶 60 粒 → 60；數量本身就以粒計 → 1）
    unit_amount: int = Field(ge=1, le=100_000)
    #: 現在大約還有多少 `dose_unit`，包含正在用的那一瓶
    remaining: Decimal = Field(ge=0, max_digits=14, decimal_places=2)


class DailyUseBackup(DailyUseWrite):
    """備份檔裡的一筆；連同起算時間還原，之後的數量紀錄才接得上。"""

    counted_at: datetime

    @field_validator("counted_at")
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        return value if value.tzinfo else value.replace(tzinfo=UTC)


class UnfinishedRead(BaseModel):
    """照這個速度，到期前會剩下的量。"""

    expiry_date: date
    amount: float


class DailyUseRead(BaseModel):
    per_day: float
    dose_unit: str
    unit_amount: int
    #: 今天大約還有多少（估算值）
    remaining: float
    #: 還能用幾個整天
    days_left: int
    runs_out_on: date
    #: 從哪一天的剩餘量開始推算
    counted_on: date
    unfinished: Optional[UnfinishedRead] = None


class DailyUseRow(DailyUseRead):
    item_id: UUID
    item_name: str
