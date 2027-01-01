"""電子發票 QR 匯入（Phase 56）的請求與預覽形狀。"""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.services.einvoice_qr import MAX_CODE_LENGTH

QrCode = Annotated[str, StringConstraints(min_length=1, max_length=MAX_CODE_LENGTH)]

EinvoiceWarning = Literal[
    "no_item_section",
    "malformed_counts",
    "unknown_encoding",
    "name_encoding_uncertain",
    "malformed_items",
    "base64_invalid",
]


class EinvoiceParseRequest(BaseModel):
    """掃到的條碼原文（左、右順序不拘；只掃到左方條碼亦可）。"""

    model_config = ConfigDict(extra="forbid")

    codes: list[QrCode] = Field(min_length=1, max_length=2)


class EinvoiceImportRequest(EinvoiceParseRequest):
    #: 條碼只有賣方統編，沒有店名；可由使用者補上（選填）
    merchant: Optional[str] = Field(default=None, max_length=100)


class EinvoiceItemRead(BaseModel):
    name: str
    #: 條碼上的原始數量／單價（可能含小數）
    quantity: Decimal
    unit_price: Decimal
    subtotal: Decimal
    #: `False`＝折扣等調整列（數量 ≤ 0 或金額為負），不會建立草稿
    importable: bool


class EinvoicePreview(BaseModel):
    invoice_number: str
    invoice_date: date
    seller_tax_id: str
    buyer_tax_id: Optional[str]
    currency: str
    total: Optional[Decimal]
    #: 未稅銷售額（營業人無法分離稅項時為 `None`）
    sales_amount: Optional[Decimal]
    item_total: Optional[Decimal]
    discount: Optional[Decimal]
    tax: Optional[Decimal]
    balance_status: Literal["balanced", "discrepancy", "incomplete", "unknown"]
    discrepancy: Optional[Decimal]
    items: list[EinvoiceItemRead]
    #: 會建立草稿的品項數（上限同收據辨識）
    importable_count: int
    #: 二維條碼記載完整品目筆數／該張發票交易品目總筆數
    recorded_count: Optional[int]
    total_count: Optional[int]
    has_right: bool
    #: 尚需掃描右方條碼才能取得條碼記載的全部品項
    needs_right: bool
    #: 解析到的品項少於發票實際品項
    truncated: bool
    note: Optional[str]
    warnings: list[EinvoiceWarning]
    #: 本人已匯入過同一張發票時，指向既有收據
    duplicate_receipt_id: Optional[UUID]
