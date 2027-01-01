from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db.session import get_db
from app.models.item import Item
from app.models.user import User
from app.repositories import items_repository
from app.schemas.barcode import (
    BarcodeExternal,
    BarcodeHistory,
    BarcodeItemRef,
    BarcodeLocalMatch,
    BarcodeLookupResponse,
)
from app.services import barcode_guard, barcode_history, barcode_service, items_service

router = APIRouter(prefix="/api/barcodes", tags=["barcodes"])

MAX_CODE_LENGTH = 64


def _location_path(item: Item, paths: dict[int, str]) -> str | None:
    if item.location_id is None:
        return None
    return paths.get(item.location_id)


async def _to_matches(session: AsyncSession, items: list[Item]) -> list[BarcodeLocalMatch]:
    paths = await items_service.paths_for_items(session, items)
    return [
        BarcodeLocalMatch(
            id=item.id,
            name=item.name,
            quantity=item.quantity,
            image_id=item.image_id,
            location_path=_location_path(item, paths),
        )
        for item in items
    ]


@router.get("/{code}", response_model=BarcodeLookupResponse)
async def lookup_barcode(
    code: str,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> BarcodeLookupResponse:
    """查詢順序：現有物品 → 家中紀錄（已合併／自己刪除過）→ 外部資料庫（含快取）。

    前兩步只用請求者看得到的資料，且命中就不外查；外查預設關閉。
    """
    canonical = barcode_service.canonicalize(code)
    if not canonical or len(canonical) > MAX_CODE_LENGTH:
        raise HTTPException(status_code=422, detail="invalid barcode")

    items = await items_repository.list_by_barcode(session, user.id, canonical)
    matches = await _to_matches(session, items)
    if matches:
        return BarcodeLookupResponse(
            code=canonical,
            local_matches=matches,
            external=None,
            external_status="skipped",
        )

    history = await barcode_history.lookup_history(session, user.id, canonical)
    if history is not None:
        merged_into = None
        if history.merged_into_id is not None:
            merged_into = BarcodeItemRef(
                id=history.merged_into_id, name=history.merged_into_name or history.name
            )
        same_name = await barcode_history.find_name_matches(
            session, user.id, history.name, exclude_id=history.merged_into_id
        )
        return BarcodeLookupResponse(
            code=canonical,
            local_matches=[],
            external=None,
            external_status="skipped",
            history=BarcodeHistory(
                name=history.name,
                description=history.description,
                unit=history.unit,
                pack_size=history.pack_size,
                category_id=history.category_id,
                merged_into=merged_into,
            ),
            name_matches=await _to_matches(session, same_name),
        )

    lookup = await barcode_service.lookup_external(session, canonical, user.id)
    external = None
    name_matches: list[BarcodeLocalMatch] = []
    if lookup.status == barcode_service.STATUS_OK and lookup.external:
        suggested = await barcode_service.suggest_category_id(
            session, user.id, lookup.categories_text
        )
        external = BarcodeExternal(
            source=lookup.source,
            name=str(lookup.external.get("name") or ""),
            description=str(lookup.external.get("description") or ""),
            image_url=barcode_guard.safe_image_url(lookup.external.get("image_url")),
            suggested_category_id=suggested,
            source_url=barcode_service.source_url(lookup.source, canonical),
        )
        name_matches = await _to_matches(
            session,
            await barcode_history.find_name_matches(session, user.id, external.name),
        )
    return BarcodeLookupResponse(
        code=canonical,
        local_matches=[],
        external=external,
        external_status=lookup.status,
        cached=lookup.cached,
        name_matches=name_matches,
    )
