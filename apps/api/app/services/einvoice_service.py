"""電子發票 QR 匯入（Phase 56）：條碼 → 預覽 → 收據草稿。

不經 AI、不需任何財政部 API 金鑰；解析交給 `einvoice_qr`（唯一來源）。
匯入結果與 AI 收據同形狀（`source='receipt'` 的 `ready` 草稿＋`payload.receipt`
快照），因此草稿佇列、整張收據頁、人工核對與採買的「收據品項」選單全部沿用。

去重不需新資料表：`receipt_id` 由（本人、發票字軌號碼、開立日期）以 UUIDv5
決定，既有索引 `ix_ai_draft_items_owner_receipt` 即可查出是否匯入過。
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Optional, Sequence
from uuid import UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai_draft import AiDraftItem
from app.models.ai_receipt_review import AiReceiptReview
from app.schemas.einvoice import EinvoiceItemRead, EinvoicePreview
from app.services import classification_service, einvoice_qr, receipt_balance
from app.services.ai_drafts_service import PAYLOAD_VERSION
from app.services.ai_service import MAX_RECEIPT_ITEMS
from app.services.einvoice_qr import ParsedEinvoice

#: UUIDv5 命名空間（固定值；變更會使既有發票的去重失效）
RECEIPT_NAMESPACE = UUID("6f0d8c56-4b7a-5e1d-9c0e-2a56e1f0c0de")
CENTS = Decimal("0.01")
#: 可直接當作庫存數量的整數上限；超過或含小數者以 1 件計
MAX_WHOLE_QUANTITY = Decimal(1_000_000)
DOMESTIC_CURRENCY = "TWD"


@dataclass(frozen=True)
class DraftLine:
    """會成為草稿的一列（數量已收斂為整數）。"""

    name: str
    quantity: int
    unit_price: Decimal
    subtotal: Decimal


@dataclass(frozen=True)
class Computed:
    lines: list[DraftLine]
    items: list[EinvoiceItemRead]
    discount: Optional[Decimal]
    tax: Optional[Decimal]
    currency: str
    balance: receipt_balance.BalanceResult
    truncated: bool


def receipt_id_for(owner_id: UUID, invoice: ParsedEinvoice) -> UUID:
    """同一人、同一張發票永遠對應同一個 `receipt_id`。

    字軌號碼會跨年度重複使用，所以連同開立日期一起當鍵；含 `owner_id` 是因為
    收據核對表以 `receipt_id` 為主鍵且草稿僅本人可見。
    """
    return uuid5(
        RECEIPT_NAMESPACE, f"{owner_id}:{invoice.invoice_number}:{invoice.roc_date}"
    )


def _money(value: Decimal) -> Decimal:
    return value.quantize(CENTS)


def _str(value: Optional[Decimal]) -> Optional[str]:
    return None if value is None else str(_money(value))


def compute(invoice: ParsedEinvoice) -> Computed:
    """條碼品目 → 草稿列＋對帳（純函式）。

    - 數量 ≤ 0 或金額為負的列（折扣、點數折抵）不是商品：合計為收據層級折扣
    - 數量含小數（秤重品、油品）→ 以 1 件、單價＝小計入庫
    - 品項若為未稅價（合計等於銷售額），差額視為稅額
    """
    lines: list[DraftLine] = []
    items: list[EinvoiceItemRead] = []
    adjustments = Decimal("0.00")
    has_adjustment = False
    for index, item in enumerate(invoice.items):
        amount = _money(item.amount)
        importable = item.quantity > 0 and item.unit_price >= 0
        items.append(
            EinvoiceItemRead(
                name=item.name,
                quantity=item.quantity,
                unit_price=item.unit_price,
                subtotal=amount,
                importable=importable,
            )
        )
        if not importable:
            if amount != 0:
                has_adjustment = True
                adjustments += amount
            continue
        name = item.name or f"{invoice.invoice_number} #{index + 1}"
        whole = item.quantity == item.quantity.to_integral_value()
        if whole and item.quantity <= MAX_WHOLE_QUANTITY:
            lines.append(
                DraftLine(name, int(item.quantity), _money(item.unit_price), amount)
            )
        else:
            lines.append(DraftLine(name, 1, amount, amount))

    discount = _money(-adjustments) if has_adjustment else None
    currency = receipt_balance.UNKNOWN_CURRENCY if invoice.foreign else DOMESTIC_CURRENCY
    total = invoice.total_amount
    sales = invoice.sales_amount
    net = sum((line.subtotal for line in lines), Decimal("0.00")) - (discount or 0)
    tax: Optional[Decimal] = None
    if total is not None and sales is not None and total > sales and net == _money(sales):
        tax = _money(total - sales)

    balance = receipt_balance.compute_balance(
        total=total,
        items=[
            {"subtotal": line.subtotal, "unit_price": line.unit_price, "quantity": line.quantity}
            for line in lines
        ],
        discount=discount,
        tax=tax,
        currency=currency,
    )
    return Computed(
        lines=lines,
        items=items,
        discount=discount,
        tax=tax,
        currency=currency,
        balance=balance,
        truncated=invoice.truncated or len(lines) > MAX_RECEIPT_ITEMS,
    )


def parse_or_raise(codes: Sequence[str]) -> ParsedEinvoice:
    outcome = einvoice_qr.parse(codes)
    if outcome.invoice is None:
        raise HTTPException(status_code=422, detail=f"einvoice_{outcome.error or 'invalid'}")
    return outcome.invoice


async def _statuses(session: AsyncSession, owner_id: UUID, receipt_id: UUID) -> list[str]:
    rows = await session.execute(
        select(AiDraftItem.status).where(
            AiDraftItem.owner_id == owner_id, AiDraftItem.receipt_id == receipt_id
        )
    )
    return [status for (status,) in rows.all()]


def _is_duplicate(statuses: list[str]) -> bool:
    """全部丟棄＝使用者放棄了上次匯入，可重新匯入；其餘視為已匯入。"""
    return any(status != "discarded" for status in statuses)


async def preview(
    session: AsyncSession, owner_id: UUID, codes: Sequence[str]
) -> EinvoicePreview:
    """解析並回報對帳與是否匯入過；不寫入任何資料。"""
    invoice = parse_or_raise(codes)
    computed = compute(invoice)
    receipt_id = receipt_id_for(owner_id, invoice)
    duplicate = _is_duplicate(await _statuses(session, owner_id, receipt_id))
    balance = computed.balance
    return EinvoicePreview(
        invoice_number=invoice.invoice_number,
        invoice_date=invoice.invoice_date,
        seller_tax_id=invoice.seller_tax_id,
        buyer_tax_id=invoice.buyer_tax_id,
        currency=computed.currency,
        total=invoice.total_amount,
        sales_amount=invoice.sales_amount,
        item_total=balance.item_total,
        discount=computed.discount,
        tax=computed.tax,
        balance_status=balance.status,
        discrepancy=balance.discrepancy,
        items=computed.items,
        importable_count=min(len(computed.lines), MAX_RECEIPT_ITEMS),
        recorded_count=invoice.recorded_count,
        total_count=invoice.total_count,
        has_right=invoice.has_right,
        needs_right=invoice.needs_right,
        truncated=computed.truncated,
        note=invoice.note,
        warnings=list(invoice.warnings),
        duplicate_receipt_id=receipt_id if duplicate else None,
    )


async def _serialize(session: AsyncSession, receipt_id: UUID) -> None:
    """PostgreSQL：同一張發票的匯入序列化（交易級 advisory lock），避免連點重複建立。"""
    if session.get_bind().dialect.name != "postgresql":
        return
    key = int.from_bytes(receipt_id.bytes[:8], "big", signed=True)
    await session.execute(select(func.pg_advisory_xact_lock(key)))


async def import_invoice(
    session: AsyncSession,
    owner_id: UUID,
    codes: Sequence[str],
    merchant: Optional[str] = None,
) -> tuple[UUID, list[AiDraftItem], bool]:
    """條碼 → 每品項一列 `ready` 收據草稿。回傳 `(receipt_id, created, truncated)`。

    失敗一律 HTTP 錯誤且不落地任何列：
    - 無法辨識／只有右方條碼 → 422 `einvoice_invalid`／`einvoice_left_required`
    - 條碼未記載可入庫的品項 → 422 `einvoice_no_items`
    - 本人已匯入過同一張發票 → 409 `einvoice_duplicate`
    """
    invoice = parse_or_raise(codes)
    computed = compute(invoice)
    if not computed.lines:
        raise HTTPException(status_code=422, detail="einvoice_no_items")

    receipt_id = receipt_id_for(owner_id, invoice)
    await _serialize(session, receipt_id)
    statuses = await _statuses(session, owner_id, receipt_id)
    if _is_duplicate(statuses):
        raise HTTPException(status_code=409, detail="einvoice_duplicate")
    if statuses:
        # 上次匯入的列已全數丟棄：清掉再重建，避免新舊列混在同一張收據
        scope = (AiDraftItem.owner_id == owner_id, AiDraftItem.receipt_id == receipt_id)
        await session.execute(delete(AiDraftItem).where(*scope))
        await session.execute(
            delete(AiReceiptReview).where(
                AiReceiptReview.owner_id == owner_id,
                AiReceiptReview.receipt_id == receipt_id,
            )
        )

    lines = computed.lines[:MAX_RECEIPT_ITEMS]
    suggestions = await classification_service.suggest_for_names(
        session, owner_id, [line.name for line in lines]
    )
    balance = computed.balance
    store = (merchant or "").strip() or None
    snapshot: dict[str, Any] = {
        "merchant": store,
        "purchased_at": invoice.invoice_date.isoformat(),
        "currency": computed.currency,
        "total": _str(invoice.total_amount),
        "item_total": _str(balance.item_total),
        "discrepancy": _str(balance.discrepancy),
        "subtotal": _str(invoice.sales_amount),
        "discount": _str(computed.discount),
        "tax": _str(computed.tax),
        "shipping": None,
        "calculated_total": _str(balance.calculated_total),
        "balance_status": balance.status,
        "missing_price_count": balance.missing_price_count,
        "uncertain_fields": [],
        "page_count": 1,
        "truncated": computed.truncated,
        "origin": "einvoice",
        "invoice_number": invoice.invoice_number,
        "seller_tax_id": invoice.seller_tax_id,
    }

    created: list[AiDraftItem] = []
    for index, line in enumerate(lines):
        draft = AiDraftItem(
            owner_id=owner_id,
            source="receipt",
            receipt_id=receipt_id,
            image_id=None,
            status="ready",
            payload={
                "version": PAYLOAD_VERSION,
                # 沿用草稿的名稱欄位；來源以 `receipt.origin` 標示（非 AI 產生）
                "ai": {
                    "name": line.name[:200],
                    "description": None,
                    "category_suggestion": None,
                    "tag_suggestions": [],
                },
                "history": classification_service.to_payload(suggestions[index]),
                "receipt": snapshot,
                "receipt_item": {
                    "index": index,
                    "quantity": line.quantity,
                    "unit_price": _str(line.unit_price),
                    "subtotal": _str(line.subtotal),
                },
            },
        )
        session.add(draft)
        created.append(draft)

    await session.commit()
    for draft in created:
        await session.refresh(draft)
    return receipt_id, created, computed.truncated
