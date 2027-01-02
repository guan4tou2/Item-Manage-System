from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Optional, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.types import TrimmedStr

MAX_EMPTIES = 2_147_483_647


class PersonWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TrimmedStr = Field(min_length=1, max_length=40)
    per_day: Decimal = Field(gt=0, le=10_000, max_digits=8, decimal_places=2)
    #: 他開封中的那一罐還剩多少；0 表示手上沒有，有備用罐時會直接接上
    remaining: Decimal = Field(ge=0, max_digits=14, decimal_places=2)


class DailyUseWrite(BaseModel):
    """大家用同一份時填 `per_day` 與 `remaining`；一人一罐時改填 `people`。"""

    model_config = ConfigDict(extra="forbid")

    #: 每天合計用量；兩天一次填 0.5
    per_day: Optional[Decimal] = Field(default=None, gt=0, le=10_000, max_digits=8, decimal_places=2)
    dose_unit: TrimmedStr = Field(min_length=1, max_length=32)
    #: 庫存的 1 個單位有多少 `dose_unit`（1 瓶 60 粒 → 60；數量本身就以粒計 → 1）
    unit_amount: int = Field(ge=1, le=100_000)
    #: 現在大約還有多少 `dose_unit`，包含正在用的那一瓶
    remaining: Optional[Decimal] = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    people: list[PersonWrite] = Field(default_factory=list, max_length=12)

    @model_validator(mode="after")
    def _one_way_or_the_other(self) -> Self:
        if not self.people:
            if self.per_day is None or self.remaining is None:
                raise ValueError("per_day and remaining are required without people")
            return self
        if self.unit_amount < 2:
            raise ValueError("people need a container with more than one dose")
        if len({person.name for person in self.people}) != len(self.people):
            raise ValueError("people must have different names")
        return self


class PersonBackup(PersonWrite):
    empties: int = Field(default=0, ge=0, le=MAX_EMPTIES)


class DailyUseBackup(DailyUseWrite):
    """備份檔裡的一筆；連同起算時間還原，之後的數量紀錄才接得上。"""

    counted_at: datetime
    people: list[PersonBackup] = Field(default_factory=list, max_length=12)

    @field_validator("counted_at")
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        return value if value.tzinfo else value.replace(tzinfo=UTC)


class UnfinishedRead(BaseModel):
    """照這個速度，到期前會剩下的量。"""

    expiry_date: date
    amount: float


class PersonRead(BaseModel):
    id: UUID
    name: str
    per_day: float
    #: 開封中的這一罐大約還有多少
    remaining: float
    days_left: int
    runs_out_on: date
    #: 推算上一罐已經吃完、接上新的，但數量還沒扣掉
    previous_finished: bool
    can_open: bool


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
    #: 一人一罐時的每個人；空的表示大家用同一份。此時 `days_left` 是備用罐都用上後，最先有人沒得吃的日子
    people: list[PersonRead] = []
    spares: Optional[int] = None
    first_out: Optional[str] = None


class DailyUseRow(DailyUseRead):
    item_id: UUID
    item_name: str
