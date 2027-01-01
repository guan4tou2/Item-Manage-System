"""Phase 58：財產清冊匯出（保險理賠／搬家備查）。

- `GET /api/asset-inventory/summary`：依篩選條件回傳件數與估值合計（對話框預覽）
- `GET /api/asset-inventory/export.pdf`：A4 PDF（封面摘要＋逐項明細＋頁碼）
- `GET /api/asset-inventory/export.csv`：同一批列的 CSV（UTF-8 BOM）

權限與欄位口徑見 `services/asset_inventory_service.py`。兩個匯出端點都會寫入
稽核（只記條件與件數）。
"""
from __future__ import annotations

import tempfile
from collections.abc import Iterator
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.auth.dependencies import get_current_user
from app.config import get_settings
from app.db.session import get_db
from app.models.user import User
from app.schemas.asset_inventory import AssetInventorySummary
from app.services import asset_inventory_pdf, audit_service
from app.services import asset_inventory_service as svc

router = APIRouter(prefix="/api/asset-inventory", tags=["asset-inventory"])

Db = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]
Lang = Annotated[Optional[Literal["zh-TW", "en"]], Query()]

#: PDF 暫存超過此大小才落地到暫存檔（其餘留在記憶體）
_SPOOL_BYTES = 4 * 1024 * 1024
_CHUNK = 64 * 1024
_NO_STORE = "private, no-store"


def _filters(
    scope: svc.Scope = "mine",
    location_id: Optional[int] = Query(default=None, ge=1),
    category_id: Optional[int] = Query(default=None, ge=1),
    min_value: Optional[Decimal] = Query(default=None, ge=0, le=Decimal("9999999999.99")),
    with_asset_file: bool = False,
) -> svc.InventoryFilters:
    return svc.InventoryFilters(
        scope=scope,
        location_id=location_id,
        category_id=category_id,
        min_value=min_value,
        with_asset_file=with_asset_file,
    )


Filters = Annotated[svc.InventoryFilters, Depends(_filters)]


@router.get("/summary", response_model=AssetInventorySummary)
async def summary(filters: Filters, session: Db, user: Actor) -> AssetInventorySummary:
    inventory = await svc.build(session, user, filters, limit=0)
    return AssetInventorySummary(
        item_count=inventory.item_count,
        total_value=inventory.total_value,
        currency=inventory.currency,
        unpriced_items=inventory.unpriced_items,
        hidden_value_items=inventory.hidden_value_items,
        pdf_limit=svc.MAX_PDF_ITEMS,
        csv_limit=svc.MAX_CSV_ITEMS,
        photo_limit=asset_inventory_pdf.MAX_PHOTOS,
    )


def _headers(inventory: svc.Inventory, extension: str) -> dict[str, str]:
    filename = f"asset-inventory-{svc.file_stamp(inventory)}.{extension}"
    return {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": _NO_STORE,
        "X-Asset-Inventory-Items": str(inventory.item_count),
        "X-Asset-Inventory-Listed": str(len(inventory.rows)),
    }


async def _audit(session: AsyncSession, user: User, inventory: svc.Inventory, fmt: str) -> None:
    await audit_service.log(
        session,
        user_id=user.id,
        action="asset_inventory.export",
        resource_type="asset_inventory",
        meta=svc.audit_meta(inventory, fmt),
    )


def _drain(spool: tempfile.SpooledTemporaryFile) -> Iterator[bytes]:
    try:
        while chunk := spool.read(_CHUNK):
            yield chunk
    finally:
        spool.close()


@router.get("/export.pdf")
async def export_pdf(
    filters: Filters, session: Db, user: Actor, lang: Lang = None
) -> StreamingResponse:
    inventory = await svc.build(
        session, user, filters, limit=svc.MAX_PDF_ITEMS, language=lang
    )
    settings = get_settings()
    spool = tempfile.SpooledTemporaryFile(max_size=_SPOOL_BYTES)  # noqa: SIM115 - 由 _drain 關閉
    try:
        await run_in_threadpool(
            asset_inventory_pdf.render,
            inventory,
            spool,
            media_root=Path(settings.media_dir),
            max_image_bytes=settings.max_image_bytes,
        )
    except asset_inventory_pdf.RenderBusyError as exc:
        spool.close()
        raise HTTPException(
            status_code=503, detail="asset inventory export is busy", headers={"Retry-After": "30"}
        ) from exc
    except BaseException:
        spool.close()
        raise
    size = spool.tell()
    spool.seek(0)
    await _audit(session, user, inventory, "pdf")
    headers = _headers(inventory, "pdf")
    headers["Content-Length"] = str(size)
    return StreamingResponse(_drain(spool), media_type="application/pdf", headers=headers)


@router.get("/export.csv")
async def export_csv(
    filters: Filters, session: Db, user: Actor, lang: Lang = None
) -> StreamingResponse:
    inventory = await svc.build(
        session, user, filters, limit=svc.MAX_CSV_ITEMS, language=lang
    )
    await _audit(session, user, inventory, "csv")
    return StreamingResponse(
        svc.iter_csv(inventory),
        media_type="text/csv; charset=utf-8",
        headers=_headers(inventory, "csv"),
    )
