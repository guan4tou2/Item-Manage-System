from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

ShoppingStatus = Literal["open", "claimed", "shopping", "deferred", "purchased", "partial", "received", "cancelled"]
ShoppingAction = Literal["claim", "release", "start", "defer", "resume", "purchase", "undo_purchase", "receive", "cancel", "store", "out_of_stock", "substitute", "return", "sync_unit"]



def _as_utc(value: datetime) -> datetime:
    # SQLite does not retain timezone information on DateTime columns.
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


UtcDatetime = Annotated[datetime, AfterValidator(_as_utc)]
Money = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]


class ShoppingCreate(BaseModel):
    item_id: UUID | None = None
    item_name: str | None = Field(default=None, max_length=200)
    household_id: UUID | None = None
    unit: str = Field(default="", max_length=32)
    store: str | None = Field(default=None, max_length=100)
    request_id: UUID
    quantity: int | None = Field(default=None, gt=0, le=2_147_483_647)
    only_if_low: bool = False


class ShoppingChange(BaseModel):
    request_id: UUID
    version: int = Field(gt=0, le=2_147_483_647)
    action: ShoppingAction
    quantity: int | None = Field(default=None, gt=0, le=2_147_483_647)
    expiry_date: date | None = None
    amount: Money | None = None
    currency: Currency | None = None
    store: str | None = Field(default=None, max_length=100)
    item_name: str | None = Field(default=None, max_length=200)
    unit: str = Field(default="", max_length=32)
    related_event_id: UUID | None = None
    receipt_draft_id: UUID | None = None


class ShoppingEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    actor_name: str
    action: str
    quantity: int | None
    expiry_date: date | None
    created_at: UtcDatetime
    amount: Decimal | None = None
    currency: str | None = None
    store: str | None = None
    note: str | None = None
    receipt_id: UUID | None = None
    returnable_quantity: int = 0
    refundable_amount: Decimal | None = None


class ShoppingEntryRead(BaseModel):
    id: UUID
    item_id: UUID | None
    household_id: UUID | None
    scope_name: str | None
    item_name: str
    unit: str
    requested_quantity: int
    received_quantity: int
    pending_quantity: int | None
    pending_expiry_date: date | None
    status: ShoppingStatus
    assignee_name: str | None
    version: int
    track_batches: bool
    available_actions: list[ShoppingAction]
    updated_at: UtcDatetime
    unlisted: bool = False
    out_of_stock: bool = False
    store: str | None = None
    pending_price: Decimal | None = None
    pending_currency: str | None = None
    can_read_price: bool = False
    unit_changed: bool = False


class ShoppingSuggestion(BaseModel):
    item_id: UUID
    item_name: str
    scope_name: str | None
    unit: str
    quantity: int
    min_quantity: int | None
    suggested_quantity: int
    #: 依每日用量估算還能用幾天；沒有設定每日用量、或還很久才用完時為空
    days_left: int | None = None
    active: bool
    can_add: bool


class ShoppingPage(BaseModel):
    entries: list[ShoppingEntryRead]
    suggestions: list[ShoppingSuggestion]
    has_more: bool
    suggestions_has_more: bool
    stores: list[str] = Field(default_factory=list)


class ShoppingBudgetWrite(BaseModel):
    month: date
    currency: Currency
    amount: Money
    household_id: UUID | None = None


class ShoppingBudgetRead(BaseModel):
    month: date
    currency: str
    amount: Decimal | None
    spent: Decimal
    refunds: Decimal
    excluded_prices: bool
    can_edit: bool


class ShoppingPriceRead(BaseModel):
    quantity: int
    amount: Decimal
    currency: str
    unit: str
    store: str | None
    bought_at: UtcDatetime


class ShoppingFrequentRead(BaseModel):
    item_id: UUID
    item_name: str
    unit: str
    receipts: int
    can_add: bool
