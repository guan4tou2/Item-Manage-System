from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from app.schemas.preferences import Currency


class OverviewStats(BaseModel):
    total_items: int
    total_quantity: int
    total_categories: int
    total_locations: int
    total_tags: int
    total_warehouses: int = 0
    low_stock_items: int = 0
    active_loans: int = 0


class CategoryBucket(BaseModel):
    category_id: int | None
    name: str | None
    count: int


class LocationBucket(BaseModel):
    location_id: int | None
    label: str | None
    count: int


class TagBucket(BaseModel):
    tag_id: int
    name: str
    count: int


class WarehouseBucket(BaseModel):
    warehouse_id: int | None
    name: str | None
    count: int


class LowStockItem(BaseModel):
    item_id: UUID
    name: str
    quantity: int
    min_quantity: int
    deficit: int  # min_quantity - quantity, always >= 1 when surfaced


class ExpiryItem(BaseModel):
    item_id: UUID
    name: str
    quantity: int
    soonest_expiry: date | None
    days_left: int | None
    status: Literal["ok", "expiring", "expired"]


class ExpiryStats(BaseModel):
    expired_count: int
    expiring_count: int
    reminded_today: bool
    items: list[ExpiryItem]


class ActiveLoan(BaseModel):
    loan_id: UUID
    item_id: UUID
    item_name: str
    borrower_label: str | None
    lent_at: datetime
    expected_return: date | None
    is_overdue: bool


class TrendPoint(BaseModel):
    day: date
    count: int


class ActivityEntry(BaseModel):
    kind: str  # "quantity" | "loan_out" | "loan_return" | "item_version"
    at: datetime
    item_id: UUID | None = None
    item_name: str | None = None
    summary: str
    # 結構化欄位（RO-13）：介面用這些組出在地化文字，不必解析 summary。
    delta: int | None = None  # kind="quantity"：數量變化
    reason: str | None = None  # kind="quantity"：穩定代碼，例如 batch:add、inventory:use、stocktake
    detail: str | None = None  # 盤點名稱、自填原因，或 kind="loan_out" 的借用人


class CategoryValueBucket(BaseModel):
    category_id: int | None
    name: str | None
    value: Decimal
    count: int


class LocationValueBucket(BaseModel):
    location_id: int | None
    label: str | None
    value: Decimal
    count: int


class WarehouseValueBucket(BaseModel):
    warehouse_id: int | None
    name: str | None
    value: Decimal
    count: int


class ValueStats(BaseModel):
    """庫存估值（cost null 以 0 計；unpriced_items 另計）。"""

    currency: Currency
    total_value: Decimal
    priced_items: int
    unpriced_items: int
    total_items: int
    by_category: list[CategoryValueBucket]
    by_location: list[LocationValueBucket]
    by_warehouse: list[WarehouseValueBucket]
