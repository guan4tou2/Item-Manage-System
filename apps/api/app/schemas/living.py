from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class AssetEvent(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    kind: Literal["repair", "service", "donated", "sold", "scrapped", "lost", "found", "care"]
    day: date
    amount: int = Field(default=0, ge=0, le=99999999999)  # hundredths of preferred currency
    note: str = Field(max_length=300, default="")


class Attachment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["receipt", "warranty", "manual", "other"]
    image_id: UUID
    name: str = Field(min_length=1, max_length=255)


class AssetData(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    brand: str = Field(default="", max_length=80)
    model: str = Field(default="", max_length=120)
    serial: str = Field(default="", max_length=120)
    store: str = Field(default="", max_length=120)
    bought: date | None = None
    contact: str = Field(default="", max_length=160)
    compatibility: str = Field(default="", max_length=200)
    purchase_total: int | None = Field(default=None, ge=0, le=99999999999)
    supplies: str = Field(default="", max_length=300)
    linked: list[UUID] = Field(default_factory=list, max_length=20)
    events: list[AssetEvent] = Field(default_factory=list, max_length=1000)
    files: list[Attachment] = Field(default_factory=list, max_length=24)
    pin: tuple[float, float] | None = None
    location_id: int | None = None


class FileUpdate(BaseModel):
    version: int = Field(ge=0)
    data: AssetData
