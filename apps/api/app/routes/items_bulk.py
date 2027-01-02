from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.schemas.items_bulk import BulkImportRowError, BulkImportSkippedRow, BulkImportSummary
from app.services import csv_service

router = APIRouter(route_class=WriterGuardRoute, prefix="/api/items", tags=["items-bulk"])

MAX_CSV_BYTES = 5 * 1024 * 1024  # 5 MB


def _csv_response(body: str, filename: str) -> Response:
    return Response(
        content=body,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/export.csv")
async def export_items_csv(
    lang: csv_service.Language = Query(default="en"),
    scope: csv_service.Scope = Query(default="mine"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """物品 CSV（UTF-8 含 BOM）。`lang=zh-TW` 用中文標題；`scope=visible` 含家人分享的物品。

    欄位與 `/import-template.csv` 相同（另加唯讀的 id、owner、建立／更新時間），可原樣匯回。
    """
    body = await csv_service.export_csv(session, user.id, language=lang, scope=scope)
    return _csv_response(body, "items.csv")


@router.get("/import-template.csv")
async def import_template_csv(
    lang: csv_service.Language = Query(default="en"),
    user: User = Depends(get_current_user),
) -> Response:
    """只有標題列的匯入範本（UTF-8 含 BOM）。"""
    return _csv_response(csv_service.template_csv(lang), "items-template.csv")


@router.post("/bulk-import", response_model=BulkImportSummary)
async def bulk_import_items(
    file: UploadFile = File(...),
    dry_run: bool = Query(default=False),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> BulkImportSummary:
    """從 CSV 建立物品。`dry_run=true` 做同樣的解析與驗證，但不寫入任何資料。

    已經存在的物品（編號相符）與家人的物品不會重複建立，列在 `skipped_rows`。
    """
    if file.content_type not in {"text/csv", "application/vnd.ms-excel", "text/plain"}:
        # Many browsers send text/csv; some send octet-stream — tolerate common variants
        if file.content_type not in {"application/octet-stream"}:
            raise HTTPException(status_code=415, detail={
                "code": "unsupported_media_type", "received": file.content_type or "",
                "allowed": ["text/csv"],
            })
    if file.size is not None and file.size > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail={"code": "file_too_large", "max_bytes": MAX_CSV_BYTES})
    raw = await file.read()
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail={"code": "empty_file"})
    if len(raw) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail={"code": "file_too_large", "max_bytes": MAX_CSV_BYTES})
    summary = await csv_service.import_csv(session, user.id, raw, dry_run=dry_run)
    return BulkImportSummary(
        created_count=summary.created_count,
        total_rows=summary.total_rows,
        errors=[
            BulkImportRowError(row=e.row, reason=e.reason, field=e.field, code=e.code, value=e.value)
            for e in summary.errors
        ],
        would_create=summary.would_create,
        skipped_existing=summary.skipped_existing,
        skipped_rows=[
            BulkImportSkippedRow(row=s.row, code=s.code, name=s.name) for s in summary.skipped_rows
        ],
    )
