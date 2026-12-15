from __future__ import annotations

from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.shopping import Money, UtcDatetime


class ShareWrite(BaseModel):
    member_id: UUID
    amount: Money


class AdvanceWrite(BaseModel):
    request_id: UUID
    payer_id: UUID
    shares: list[ShareWrite] = Field(min_length=1, max_length=100)


class PaymentWrite(BaseModel):
    request_id: UUID
    # A positive payment goes to the purchaser. A negative payment returns
    # money to a member after a merchant refund.
    amount: Annotated[str, Field(pattern=r"^-?[0-9]{1,10}(\.[0-9]{1,2})?$")]


class SplitMember(BaseModel):
    id: UUID
    name: str


class PaymentRead(BaseModel):
    id: UUID
    actor_name: str
    amount: Money | str
    created_at: UtcDatetime


class ShareRead(BaseModel):
    id: UUID
    member_id: UUID | None
    member_name: str
    is_payer: bool
    amount: Money
    refunded: Money
    paid: str
    outstanding: str
    can_confirm: bool
    payments: list[PaymentRead]


class ReceiptForSplit(BaseModel):
    id: UUID
    item_name: str
    amount: Money
    currency: str
    store: str | None
    received_at: UtcDatetime


class AdvanceRead(BaseModel):
    id: UUID
    receipt: ReceiptForSplit
    payer: SplitMember | None
    payer_name: str
    shares: list[ShareRead]
    refunded: Money
    created_at: UtcDatetime


class SettlementBoard(BaseModel):
    members: list[SplitMember]
    candidates: list[ReceiptForSplit]
    advances: list[AdvanceRead]
    can_create: bool
