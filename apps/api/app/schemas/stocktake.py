from __future__ import annotations
from datetime import UTC, datetime
from typing import Annotated, Literal, Optional
from uuid import UUID

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field

from app.schemas.types import INT32_MAX


StocktakeStatus = Literal["open", "completed", "cancelled"]
CountSource = Literal["online", "offline", "recorded"]


def _in_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC)


UtcTimestamp = Annotated[datetime, AfterValidator(_in_utc)]


class StocktakeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    household_id: UUID | None = None


class StocktakeItemRead(BaseModel):
    id: int
    item_id: UUID
    expected_quantity: int
    actual_quantity: int
    note: Optional[str]
    scanned_at: UtcTimestamp
    counted_at: UtcTimestamp | None = None
    count_source: CountSource | None = None
    counted_by_id: UUID | None = None

    model_config = ConfigDict(from_attributes=True)

class StocktakeRead(BaseModel):
    id: UUID
    name: str
    status: StocktakeStatus
    started_at: UtcTimestamp
    completed_at: UtcTimestamp | None
    household_id: UUID | None = None
    can_manage: bool = Field(default_factory=lambda: True)
    item_count: int = 0
    discrepancy_count: int = 0

    model_config = ConfigDict(from_attributes=True)


class StocktakePartition(BaseModel):
    location_id: int | None
    location_name: str | None
    assignee_id: UUID | None = None
    counted: int
    total: int


class StocktakeAssignment(BaseModel):
    location_id: int | None = Field(default=None, ge=1, le=INT32_MAX)
    assignee_id: UUID | None = None


class StocktakeDetail(StocktakeRead):
    partitions: list[StocktakePartition] = Field(default_factory=list)
    items: list[StocktakeItemRead]


class StocktakeItemScan(BaseModel):
    item_id: UUID
    actual_quantity: int = Field(ge=0, le=INT32_MAX)
    note: Optional[str] = None
    # Offline counts carry the quantity shown when the session was prepared.
    expected_quantity: Optional[int] = Field(default=None, ge=0, le=INT32_MAX)
    counted_at: AwareDatetime | None = None
    base_scanned_at: datetime | None = None
    base_updated_at: datetime | None = None
