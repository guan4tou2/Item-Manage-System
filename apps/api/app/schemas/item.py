from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.category import CategoryRead
from app.schemas.location import LocationRead
from app.schemas.tag import TagRead
from app.schemas.types import INT32_MAX, DbId, TagName, TrimmedStr


COST_FIELD = Field(default=None, ge=0, max_digits=12, decimal_places=2)

class ItemCreate(BaseModel):
    name: TrimmedStr = Field(min_length=1, max_length=200)
    description: Optional[str] = None
    barcode: Optional[str] = Field(default=None, max_length=32)
    category_id: Optional[DbId] = None
    location_id: Optional[DbId] = None
    household_id: UUID | None = None
    hide_cost: bool = Field(default_factory=lambda: False)
    hide_notes: bool = Field(default_factory=lambda: False)
    warehouse_id: Optional[DbId] = None
    quantity: int = Field(default=1, ge=0, le=INT32_MAX)
    min_quantity: Optional[int] = Field(default=None, ge=0, le=INT32_MAX)
    unit: str = Field(default_factory=str, max_length=32)
    pack_size: int = Field(default_factory=lambda: 1, ge=1, le=2_147_483_647)
    target_quantity: int | None = Field(default=None, ge=0, le=2_147_483_647)
    cost: Optional[Decimal] = COST_FIELD
    notes: Optional[str] = None
    image_id: Optional[UUID] = None
    tag_names: list[TagName] = Field(default_factory=list)
    #: 建立時即開啟批次追蹤。此時 `quantity` 必須由用戶端明確送出才會成為第一批；
    #: 省略（或 0）代表尚未進貨，數量為 0、不建立任何批次。
    track_batches: bool = Field(default_factory=lambda: False)
    #: 第一批的到期日；只在 `track_batches=true` 且有明確數量時有意義。
    expiry_date: Optional[date] = None

    @model_validator(mode="after")
    def batch_fields_consistent(self) -> "ItemCreate":
        if self.expiry_date is not None:
            if not self.track_batches:
                raise ValueError("expiry_date requires track_batches")
            if "quantity" not in self.model_fields_set or self.quantity < 1:
                raise ValueError("expiry_date requires an explicit quantity >= 1")
        return self


class ItemUpdate(BaseModel):
    name: Optional[TrimmedStr] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = None
    barcode: Optional[str] = Field(default=None, max_length=32)
    category_id: Optional[DbId] = None
    location_id: Optional[DbId] = None
    household_id: UUID | None = None
    hide_cost: bool = Field(default_factory=lambda: False)
    hide_notes: bool = Field(default_factory=lambda: False)
    warehouse_id: Optional[DbId] = None
    quantity: Optional[int] = Field(default=None, ge=0, le=INT32_MAX)
    min_quantity: Optional[int] = Field(default=None, ge=0, le=INT32_MAX)
    unit: str = Field(default_factory=str, max_length=32)
    pack_size: int = Field(default_factory=lambda: 1, ge=1, le=2_147_483_647)
    target_quantity: int | None = Field(default=None, ge=0, le=2_147_483_647)
    cost: Optional[Decimal] = COST_FIELD
    notes: Optional[str] = None
    image_id: Optional[UUID] = None
    tag_names: Optional[list[TagName]] = None

    model_config = ConfigDict(extra="forbid")


class ItemBulkUpdate(BaseModel):
    item_ids: list[UUID] = Field(min_length=1, max_length=100)
    versions: dict[UUID, datetime] | None = None
    household_id: UUID | None = None
    hide_cost: bool = Field(default_factory=lambda: False)
    hide_notes: bool = Field(default_factory=lambda: False)
    category_id: Optional[DbId] = None
    location_id: Optional[DbId] = None
    tag_names: Optional[list[TagName]] = None
    tag_mode: Literal["replace", "append"] = Field(default_factory=lambda: "replace")

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def require_update_field(self) -> "ItemBulkUpdate":
        if not ({"category_id", "location_id", "tag_names", "household_id", "hide_cost", "hide_notes"} & self.model_fields_set):
            raise ValueError("at least one bulk update field is required")
        if self.versions is not None and self.versions.keys() != set(self.item_ids):
            raise ValueError("versions must cover every selected item")
        return self


class ItemBulkDelete(BaseModel):
    item_ids: list[UUID] = Field(min_length=1, max_length=100)

    model_config = ConfigDict(extra="forbid")


class ItemBulkResult(BaseModel):
    updated: int = 0
    deleted: int = 0


class ItemRead(BaseModel):
    id: UUID
    name: str
    description: Optional[str]
    barcode: Optional[str] = None
    quantity: int
    min_quantity: Optional[int]
    unit: str = Field(default_factory=str)
    pack_size: int = Field(default_factory=lambda: 1)
    target_quantity: int | None = None
    cost: Optional[Decimal] = None
    track_batches: bool = False
    soonest_expiry: Optional[date] = None
    notes: Optional[str]
    is_favorite: bool
    image_id: Optional[UUID]
    household_id: UUID | None = None
    hide_cost: bool = Field(default_factory=lambda: False)
    hide_notes: bool = Field(default_factory=lambda: False)
    warehouse_id: Optional[int]
    owner_id: UUID
    owner_username: str
    #: 目前使用者能不能修改這件物品（擁有者，或所屬家庭的擁有者／管理員／編輯者）。
    can_edit: bool = True
    #: 可以移到垃圾桶與還原：擁有者，或物品所屬家庭的擁有者／管理員。永久刪除只有擁有者。
    can_delete: bool = True
    #: 未歸還的借出筆數、最早的預計歸還日、是否已逾期（清單與物品頁標示用）。
    loans_active: int = 0
    loan_due: Optional[date] = None
    loan_overdue: bool = False
    created_at: datetime
    updated_at: datetime
    category: Optional[CategoryRead]
    location: Optional[LocationRead]
    tags: list[TagRead]

    model_config = ConfigDict(from_attributes=True)


class ItemListResponse(BaseModel):
    items: list[ItemRead]
    total: int
    page: int
    per_page: int
