"""電子發票 QR 匯入端點（Phase 56）。

- `POST /api/einvoice/parse`：解析條碼並回預覽（不寫入）
- `POST /api/einvoice/import`：建立收據草稿，之後沿用 `/api/ai/drafts` 與
  `/api/ai/receipts/{receipt_id}` 的審核流程
- 兩者皆掛 `WriterGuardRoute`（viewer → 403）；不消耗 AI 配額、不需 AI 金鑰
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.routes.ai_drafts import to_read
from app.schemas.ai_draft import ReceiptCreateResponse
from app.schemas.einvoice import (
    EinvoiceImportRequest,
    EinvoiceParseRequest,
    EinvoicePreview,
)
from app.services import einvoice_service

router = APIRouter(
    route_class=WriterGuardRoute, prefix="/api/einvoice", tags=["einvoice"]
)


@router.post("/parse", response_model=EinvoicePreview)
async def parse_einvoice(
    body: EinvoiceParseRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> EinvoicePreview:
    return await einvoice_service.preview(session, user.id, body.codes)


@router.post(
    "/import",
    response_model=ReceiptCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def import_einvoice(
    body: EinvoiceImportRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ReceiptCreateResponse:
    receipt_id, created, truncated = await einvoice_service.import_invoice(
        session, user.id, body.codes, body.merchant
    )
    return ReceiptCreateResponse(
        receipt_id=receipt_id,
        truncated=truncated,
        created=[to_read(row) for row in created],
    )
