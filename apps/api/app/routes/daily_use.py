from __future__ import annotations

from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.schemas.daily_use import DailyUseRead, DailyUseRow, DailyUseWrite
from app.services import daily_use_service as svc

router = APIRouter(prefix="/api", tags=["daily-use"], route_class=WriterGuardRoute)


@router.get("/items/{item_id}/daily-use", response_model=Optional[DailyUseRead])
async def get_daily_use(
    item_id: UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> Optional[DailyUseRead]:
    """每日用量與預估用完日；沒有設定時回 `null`。"""
    return await svc.get(session, user.id, item_id)


@router.put("/items/{item_id}/daily-use", response_model=DailyUseRead)
async def put_daily_use(
    item_id: UUID, body: DailyUseWrite,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> DailyUseRead:
    return await svc.put(session, user.id, item_id, body)


@router.delete("/items/{item_id}/daily-use", status_code=status.HTTP_204_NO_CONTENT)
async def delete_daily_use(
    item_id: UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> None:
    await svc.remove(session, user.id, item_id)


@router.get("/daily-use/names", response_model=list[str])
async def names(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> list[str]:
    """家裡用過的名字，填一人一罐時可以直接選。"""
    return await svc.names(session, user.id)


@router.get("/daily-use/running-out", response_model=list[DailyUseRow])
async def running_out(
    days: int = Query(svc.SOON_DAYS, ge=0, le=365),
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> list[DailyUseRow]:
    """預估幾天內會用完的物品，最急的在前。"""
    return await svc.running_out(session, user.id, days)
