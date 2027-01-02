"""AI 入庫草稿（Phase 32／33）：建立／清單／狀態機／接受／丟棄／收據。

狀態機（伺服器端唯一來源）：
    pending → processing → ready | failed（終態 accepted | discarded）
- `process`：非終態皆可進入（`processing` 可重入＝卡住復原）；終態 409；
  `source='receipt'` 於建立時即抽取完成 → process 一律 409
- `accept`：`ready` 或 `failed`（手動完成）可接受；`pending`／`processing` 409
- payload（version=1）：`ai`（AI 建議）＋ `history`（本人歷史規則建議）；
  收據草稿另有 `receipt`／`receipt_item` 快照
"""
from __future__ import annotations

import logging
from decimal import Decimal
from pathlib import Path
from typing import Any, Optional
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import _utcnow
from app.models.ai_draft import AiDraftItem
from app.models.shopping import ShoppingEntry
from app.schemas.ai_draft import DraftAccept
from app.schemas.item import ItemCreate, ItemRead
from app.services import ai_quota, ai_service, classification_service, items_service
from app.services import receipt_balance
from app.services.ai_mode import ai_enabled
from app.services.images_service import get_visible as get_visible_image

logger = logging.getLogger(__name__)

PAYLOAD_VERSION = 1
#: 活動狀態（清單預設範圍）
ACTIVE_STATUSES: tuple[str, ...] = ("pending", "processing", "ready", "failed")
#: 同圖去重範圍（`failed` 不算活動：允許重新上傳同一張照片）
DEDUPE_STATUSES: tuple[str, ...] = ("pending", "processing", "ready")
TERMINAL_STATUSES: tuple[str, ...] = ("accepted", "discarded")
ALL_STATUSES: tuple[str, ...] = ACTIVE_STATUSES + TERMINAL_STATUSES


def empty_payload() -> dict[str, Any]:
    return {
        "version": PAYLOAD_VERSION,
        "ai": None,
        "history": {"category": None, "location": None, "tags": []},
    }


async def get_owned(
    session: AsyncSession, owner_id: UUID, draft_id: UUID
) -> AiDraftItem:
    """本人草稿；不存在或非本人一律 404（不洩漏存在性）。"""
    row = (
        await session.execute(
            select(AiDraftItem).where(
                AiDraftItem.id == draft_id, AiDraftItem.owner_id == owner_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="draft not found")
    return row


async def create_drafts(
    session: AsyncSession, owner_id: UUID, image_ids: list[UUID]
) -> tuple[list[AiDraftItem], list[UUID]]:
    """每張圖片建立一筆 `pending` 草稿；同圖已有活動草稿 → 跳過。"""
    created: list[AiDraftItem] = []
    skipped: list[UUID] = []
    for image_id in image_ids:
        image = await get_visible_image(session, owner_id, image_id)
        if image is None:
            raise HTTPException(status_code=404, detail="image not found")
        existing = (
            await session.execute(
                select(AiDraftItem.id).where(
                    AiDraftItem.owner_id == owner_id,
                    AiDraftItem.image_id == image_id,
                    AiDraftItem.source == "batch_photo",
                    AiDraftItem.status.in_(DEDUPE_STATUSES),
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            skipped.append(image_id)
            continue
        draft = AiDraftItem(
            owner_id=owner_id,
            source="batch_photo",
            image_id=image_id,
            payload=empty_payload(),
        )
        session.add(draft)
        created.append(draft)
    await session.commit()
    for draft in created:
        await session.refresh(draft)
    return created, skipped


async def create_receipt_drafts(
    session: AsyncSession,
    owner_id: UUID,
    image_ids: list[UUID],
) -> tuple[UUID, list[AiDraftItem], bool]:
    """收據抽取 → 每品項一列 `ready` 草稿（Phase 33）。

    回傳 `(receipt_id, created, truncated)`；失敗一律 HTTP 錯誤且**不落地任何列**：
    - 圖片不可見 → 404
    - 未設 key → 503 `ai_disabled`
    - 配額耗盡 → 429 `quota_exhausted`（於呼叫前扣次）
    - 上游錯誤／非 JSON → 502 `upstream_error`
    - 抽取不到品項 → 422 `no_items`
    """
    settings = get_settings()
    images = []
    for image_id in image_ids:
        image = await get_visible_image(session, owner_id, image_id)
        if image is None:
            raise HTTPException(status_code=404, detail="image not found")
        images.append(image)

    if not ai_enabled(settings):
        raise HTTPException(status_code=503, detail="ai_disabled")

    if not await ai_quota.consume(session, owner_id):
        raise HTTPException(status_code=429, detail="quota_exhausted")

    pages: list[tuple[Path, str]] = []
    for image in images:
        path = Path(image.storage_path)
        if not path.exists():
            raise HTTPException(status_code=404, detail="image not found")
        pages.append((path, image.mime_type))

    try:
        extraction = await ai_service.call_ai_receipt(pages)
    except ai_service.AiUpstreamError as exc:
        logger.warning("receipt extraction failed: %s", exc)
        if "no usable items" in str(exc) or "no items" in str(exc):
            raise HTTPException(status_code=422, detail="no_items") from exc
        raise HTTPException(status_code=502, detail="upstream_error") from exc

    truncated = len(extraction.items) >= ai_service.MAX_RECEIPT_ITEMS
    suggestions = await classification_service.suggest_for_names(
        session, owner_id, [item.name for item in extraction.items]
    )

    item_total = sum(
        (item.subtotal for item in extraction.items if item.subtotal is not None),
        Decimal("0"),
    )
    item_total = item_total.quantize(Decimal("0.01")) if extraction.items else None

    # Phase 38 D2/D3：算術驗證（Σ品項小計 − 折扣 + 稅 + 運費 == 收據總額）
    balance = receipt_balance.compute_balance(
        total=extraction.total,
        items=[
            {
                "subtotal": item.subtotal,
                "unit_price": item.unit_price,
                "quantity": item.quantity,
            }
            for item in extraction.items
        ],
        discount=extraction.discount,
        tax=extraction.tax,
        shipping=extraction.shipping,
        currency=extraction.currency,
    )
    # 差額改以「收據總額 − 算術值」為準（無折扣／稅／運費時與舊行為一致）
    discrepancy = balance.discrepancy
    # 幣別未知 → 以 XXX 表示（不猜測；itemly 同款）
    currency = extraction.currency or receipt_balance.UNKNOWN_CURRENCY

    receipt_id = uuid4()
    receipt_snapshot = {
        "merchant": extraction.merchant,
        "purchased_at": extraction.purchased_at,
        "currency": currency,
        "total": _decimal_str(extraction.total),
        "item_total": _decimal_str(item_total),
        "discrepancy": _decimal_str(discrepancy),
        # --- Phase 38：算術驗證與旗標 ---
        "subtotal": _decimal_str(extraction.subtotal),
        "discount": _decimal_str(extraction.discount),
        "tax": _decimal_str(extraction.tax),
        "shipping": _decimal_str(extraction.shipping),
        "calculated_total": _decimal_str(balance.calculated_total),
        "balance_status": balance.status,
        "missing_price_count": balance.missing_price_count,
        "uncertain_fields": list(extraction.uncertain_fields),
        "page_count": len(pages),
        "truncated": truncated,
    }

    created: list[AiDraftItem] = []
    for index, item in enumerate(extraction.items):
        draft = AiDraftItem(
            owner_id=owner_id,
            source="receipt",
            receipt_id=receipt_id,
            image_id=images[0].id,
            status="ready",
            payload={
                "version": PAYLOAD_VERSION,
                "ai": {
                    "name": item.name,
                    "description": None,
                    "category_suggestion": None,
                    "tag_suggestions": [],
                },
                "history": classification_service.to_payload(suggestions[index]),
                "receipt": receipt_snapshot,
                "receipt_item": {
                    "index": index,
                    "quantity": item.quantity,
                    "unit_price": _decimal_str(item.unit_price),
                    "subtotal": _decimal_str(item.subtotal),
                },
            },
        )
        session.add(draft)
        created.append(draft)

    await session.commit()
    for draft in created:
        await session.refresh(draft)
    return receipt_id, created, truncated


def _decimal_str(value: Optional[Decimal]) -> Optional[str]:
    """Decimal → payload 用的 2 位字串（None 保留 None）。"""
    if value is None:
        return None
    return str(value.quantize(Decimal("0.01")))


async def list_drafts(
    session: AsyncSession,
    owner_id: UUID,
    *,
    status: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[AiDraftItem], int]:
    """清單（`created_at` DESC）；未指定 `status` 時只回活動四態。"""
    filters = [AiDraftItem.owner_id == owner_id]
    if status is None:
        filters.append(AiDraftItem.status.in_(ACTIVE_STATUSES))
    else:
        filters.append(AiDraftItem.status == status)
    rows = (
        (
            await session.execute(
                select(AiDraftItem)
                .where(*filters)
                .order_by(AiDraftItem.created_at.desc(), AiDraftItem.id.desc())
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    total = (
        await session.execute(
            select(func.count()).select_from(AiDraftItem).where(*filters)
        )
    ).scalar_one()
    return list(rows), int(total)


async def counts(session: AsyncSession, owner_id: UUID) -> dict[str, int]:
    """六態計數（缺者補 0），供批量條與入口卡徽章。"""
    rows = (
        await session.execute(
            select(AiDraftItem.status, func.count())
            .where(AiDraftItem.owner_id == owner_id)
            .group_by(AiDraftItem.status)
        )
    ).all()
    result = {status: 0 for status in ALL_STATUSES}
    for status, count in rows:
        result[status] = int(count)
    return result


async def process_draft(
    session: AsyncSession, owner_id: UUID, draft_id: UUID
) -> AiDraftItem:
    """辨識單張草稿：配額 → AI → 歷史建議 → `ready`／`failed`（一律 200 回狀態）。"""
    draft = await get_owned(session, owner_id, draft_id)
    if draft.source == "receipt":
        # 收據草稿於建立時即抽取完成；重跑 process 會把收據當單品照片再抽取
        raise HTTPException(
            status_code=409, detail="receipt drafts are extracted at creation"
        )
    if draft.status in TERMINAL_STATUSES:
        raise HTTPException(
            status_code=409, detail=f"draft already {draft.status}"
        )

    # 先落地 `processing`：並行讀取可看到辨識中；卡住時可再次呼叫復原
    draft.status = "processing"
    draft.error_code = None
    await session.commit()

    payload: dict[str, Any] = empty_payload()
    ai: Optional[ai_service.AiSuggestResponse] = None
    error_code: Optional[str] = None

    settings = get_settings()
    image: Any = None
    if draft.image_id is not None:
        image = await get_visible_image(session, owner_id, draft.image_id)
    image_path = Path(image.storage_path) if image is not None else None
    image_ok = image_path is not None and image_path.exists()

    if not image_ok:
        error_code = "image_missing"
    elif not ai_enabled(settings):
        error_code = "ai_disabled"
    elif not await ai_quota.consume(session, owner_id):
        error_code = "quota_exhausted"
    else:
        try:
            ai = await ai_service.call_ai_suggest(image_path, image.mime_type)
        except ai_service.AiUpstreamError as exc:
            logger.warning("draft %s AI call failed: %s", draft_id, exc)
            error_code = "upstream_error"

    if ai is not None:
        payload["ai"] = ai.model_dump(mode="json")
        history = await classification_service.suggest_for_name(
            session, owner_id, ai.name
        )
        payload["history"] = classification_service.to_payload(history)

    draft.payload = payload
    draft.error_code = error_code
    draft.status = "ready" if ai is not None else "failed"
    draft.processed_at = _utcnow()
    await session.commit()
    await session.refresh(draft)
    return draft


#: 可接受（建立物品）的狀態：`ready` 辨識完成；`failed` 手動完成
ACCEPTABLE_STATUSES: tuple[str, ...] = ("ready", "failed")


async def _lock_receipt_line(session: AsyncSession, owner_id: UUID, draft_id: UUID) -> AiDraftItem:
    criteria = AiDraftItem.id == draft_id, AiDraftItem.owner_id == owner_id
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(AiDraftItem.__table__).where(*criteria).values(status=AiDraftItem.status))
    draft = await session.scalar(
        select(AiDraftItem).where(*criteria).with_for_update().execution_options(populate_existing=True)
    )
    if draft is None:
        raise HTTPException(status_code=404, detail="draft not found")
    if draft.source == "receipt" and await session.scalar(
        select(ShoppingEntry.id).where(ShoppingEntry.pending_draft_id == draft.id)
    ):
        raise HTTPException(status_code=409, detail="receipt_line_reserved_for_shopping")
    return draft


async def accept_draft(
    session: AsyncSession, owner_id: UUID, draft_id: UUID, body: DraftAccept
) -> tuple[AiDraftItem, ItemRead]:
    """接受草稿 → 以編輯後欄位建立物品（`items_service.create_item` 單一入口）。

    - 僅 `ready`／`failed` 可接受；`pending`／`processing`／終態 409
    - 照片草稿的圖片一併綁定到新物品；**收據草稿不綁**（收據照片不是商品照片）
    - `item_id` 回寫草稿
    """
    draft = await _lock_receipt_line(session, owner_id, draft_id)
    if draft.status not in ACCEPTABLE_STATUSES:
        raise HTTPException(
            status_code=409, detail=f"draft is {draft.status}, not reviewable"
        )

    # create_item commits the item. Publish the terminal draft status in that
    # same commit so a parallel shopping request cannot reserve this line.
    draft.status = "accepted"
    await session.flush()
    item = await items_service.create_item(
        session,
        owner_id,
        ItemCreate(
            name=body.name,
            description=body.description,
            category_id=body.category_id,
            location_id=body.location_id,
            quantity=body.quantity,
            cost=body.cost,
            # 有到期日就分批管理，這次入庫的數量是第一批。
            track_batches=body.expiry_date is not None,
            expiry_date=body.expiry_date,
            image_id=None if draft.source == "receipt" else draft.image_id,
            tag_names=body.tag_names,
        ),
    )
    draft.item_id = item.id
    draft.error_code = None
    await session.commit()
    await session.refresh(draft)
    return draft, item


async def discard_draft(
    session: AsyncSession, owner_id: UUID, draft_id: UUID
) -> AiDraftItem:
    """丟棄單張草稿（`pending | processing | ready | failed`）；終態 409。"""
    draft = await _lock_receipt_line(session, owner_id, draft_id)
    if draft.status in TERMINAL_STATUSES:
        raise HTTPException(status_code=409, detail=f"draft already {draft.status}")
    draft.status = "discarded"
    await session.commit()
    await session.refresh(draft)
    return draft


async def discard_many(
    session: AsyncSession, owner_id: UUID, draft_ids: list[UUID]
) -> tuple[int, list[tuple[UUID, str]]]:
    """批量丟棄：逐筆隔離，終態／不存在者入 `skipped`（不整批失敗）。"""
    skipped: list[tuple[UUID, str]] = []
    discarded = 0
    locked: dict[UUID, AiDraftItem | str] = {}
    for draft_id in sorted(set(draft_ids)):
        try:
            locked[draft_id] = await _lock_receipt_line(session, owner_id, draft_id)
        except HTTPException as error:
            locked[draft_id] = "not found" if error.status_code == 404 else str(error.detail)
    for draft_id in draft_ids:
        row = locked[draft_id]
        if isinstance(row, str):
            skipped.append((draft_id, row))
            continue
        if row.status in TERMINAL_STATUSES:
            skipped.append((draft_id, f"already {row.status}"))
            continue
        row.status = "discarded"
        discarded += 1
    await session.commit()
    return discarded, skipped
