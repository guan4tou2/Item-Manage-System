from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.schemas.item import (
    ItemBulkDelete,
    ItemBulkResult,
    ItemBulkUpdate,
    ItemCreate,
    ItemListResponse,
    ItemRead,
    ItemUpdate,
)
from app.schemas.types import INT32_MAX, DbId
from app.services import items_service

#: 頁碼上限：offset＝(page-1)×per_page 不得超出資料庫整數範圍。
MAX_PAGE = 1_000_000

router = APIRouter(route_class=WriterGuardRoute, prefix="/api/items", tags=["items"])


@router.get("", response_model=ItemListResponse)
async def list_items(
    q: str | None = None,
    category_id: int | None = Query(default=None, ge=1, le=INT32_MAX),
    location_id: int | None = Query(default=None, ge=1, le=INT32_MAX),
    location_scope: Literal["subtree", "exact"] = "subtree",
    warehouse_id: int | None = Query(default=None, ge=1, le=INT32_MAX),
    tag_ids: list[DbId] | None = Query(default=None),
    favorite: bool | None = None,
    expiry: Literal["expired", "expiring_soon"] | None = None,
    loan: Literal["borrowed", "overdue"] | None = None,
    min_quantity: int | None = Query(default=None, ge=0, le=INT32_MAX),
    max_quantity: int | None = Query(default=None, ge=0, le=INT32_MAX),
    low_stock: bool | None = None,
    unplaced: bool | None = None,
    ids: list[UUID] | None = Query(default=None, max_length=100),
    sort: Literal[
        "expiry_asc", "name_asc", "name_desc", "created_desc", "updated_desc", "quantity_asc", "quantity_desc",
    ] | None = None,
    owner_scope: Literal["visible", "mine", "private", "household"] = "visible",
    household_id: UUID | None = None,
    page: int = Query(default=1, ge=1, le=MAX_PAGE),
    per_page: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemListResponse:
    return await items_service.list_items(
        session,
        user.id,
        q=q,
        category_id=category_id,
        location_id=location_id,
        location_scope=location_scope,
        warehouse_id=warehouse_id,
        tag_ids=tag_ids,
        favorite=favorite,
        expiry=expiry,
        loan=loan,
        min_quantity=min_quantity,
        max_quantity=max_quantity,
        low_stock=low_stock,
        unplaced=unplaced,
        item_ids=ids,
        sort=sort,
        owner_scope=owner_scope,
        household_id=household_id,
        page=page,
        per_page=per_page,
    )


@router.post("/{item_id}/favorite", response_model=ItemRead)
async def toggle_favorite(
    item_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemRead:
    return await items_service.toggle_favorite(session, user.id, item_id)


@router.post(
    "", response_model=ItemRead, status_code=status.HTTP_201_CREATED,
    responses={200: {"model": ItemRead}, 410: {"description": "物品已刪除"}},
)
async def create_item(
    body: ItemCreate,
    response: Response,
    idempotency_key: UUID | None = Header(default=None),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemRead | JSONResponse:
    if idempotency_key is not None:
        try:
            result, created = await items_service.create_item_idempotent(
                session, user.id, body, idempotency_key
            )
        except HTTPException as exc:
            if exc.status_code == 410:
                return JSONResponse(status_code=410, content=exc.detail)
            raise
        if not created:
            response.status_code = status.HTTP_200_OK
        return result
    return await items_service.create_item(session, user.id, body)


@router.patch("/bulk", response_model=ItemBulkResult)
async def bulk_update_items(
    body: ItemBulkUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemBulkResult:
    return await items_service.bulk_update_items(session, user.id, body)


@router.post("/bulk-delete", response_model=ItemBulkResult)
async def bulk_delete_items(
    body: ItemBulkDelete,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemBulkResult:
    return await items_service.bulk_delete_items(session, user.id, body)


@router.get("/trash", response_model=ItemListResponse)
async def list_deleted_items(
    page: int = Query(default=1, ge=1, le=MAX_PAGE),
    per_page: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemListResponse:
    return await items_service.list_deleted_items(session, user.id, page=page, per_page=per_page)


@router.delete("/{item_id}/permanent", status_code=204, response_class=Response)
async def purge_item(
    item_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """永久刪除回收站裡的物品（無法復原）。只有擁有者可以，而且物品必須已在回收站。"""
    await items_service.purge_item(session, user.id, item_id)
    return Response(status_code=204)


@router.post("/{item_id}/restore", status_code=204, response_class=Response)
async def restore_item(
    item_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    await items_service.restore_item(session, user.id, item_id)
    return Response(status_code=204)


@router.get("/{item_id}", response_model=ItemRead)
async def get_item(
    item_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemRead:
    return await items_service.get_item(session, user.id, item_id)


@router.patch("/{item_id}", response_model=ItemRead)
async def update_item(
    item_id: UUID,
    body: ItemUpdate,
    if_match: str | None = Header(default=None, alias="If-Match"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ItemRead:
    return await items_service.update_item(session, user.id, item_id, body, if_match=if_match)


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
async def delete_item(
    item_id: UUID,
    if_match: str | None = Header(default=None, alias="If-Match"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    await items_service.delete_item(session, user.id, item_id, if_match=if_match)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
