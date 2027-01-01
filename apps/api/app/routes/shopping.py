from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.schemas.shopping import (
    Currency, ShoppingBudgetRead, ShoppingBudgetWrite, ShoppingChange, ShoppingCreate,
    ShoppingEntryRead, ShoppingEventRead, ShoppingFrequentRead, ShoppingPage, ShoppingPriceRead,
)
from app.services import shopping_service, visibility_service

router = APIRouter(prefix="/api/shopping", tags=["shopping"], route_class=WriterGuardRoute)


@router.get("", response_model=ShoppingPage)
async def list_shopping(
    history: bool = False,
    focus_item: UUID | None = None,
    household_id: UUID | None = None,
    personal: bool = False,
    store: str | None = Query(default=None, max_length=100),
    offset: int = Query(default=0, ge=0, le=2_147_483_647),
    suggestions_offset: int = Query(default=0, ge=0, le=2_147_483_647),
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await shopping_service.view(
        session, user, history=history, offset=offset, suggestions_offset=suggestions_offset, limit=limit,
        focus_item=focus_item, scope=household_id, personal=personal, store=store,
        read_only=await visibility_service.is_read_only(session, user.id),
    )


@router.post("", response_model=ShoppingEntryRead)
async def add_to_shopping(
    payload: ShoppingCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await shopping_service.create(session, user, payload)


@router.get("/budget", response_model=ShoppingBudgetRead)
async def get_budget(
    month: date, currency: Currency, household_id: UUID | None = None,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await shopping_service.budget(
        session, user, household_id=household_id, month=month, currency=currency,
        read_only=await visibility_service.is_read_only(session, user.id),
    )


@router.put("/budget", response_model=ShoppingBudgetRead)
async def put_budget(
    body: ShoppingBudgetWrite, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await shopping_service.set_budget(session, user, body)


@router.get("/frequent", response_model=list[ShoppingFrequentRead])
async def frequent(
    household_id: UUID | None = None, personal: bool = False,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await shopping_service.frequent(session, user, household_id=household_id, personal=personal)


@router.get("/prices/{item_id}", response_model=list[ShoppingPriceRead])
async def prices(
    item_id: UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await shopping_service.compare_prices(session, user, item_id)


@router.post("/{entry_id}/actions", response_model=ShoppingEntryRead)
async def change_shopping_entry(
    entry_id: UUID,
    payload: ShoppingChange,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await shopping_service.change(session, user, entry_id, payload)


@router.get("/{entry_id}/events", response_model=list[ShoppingEventRead])
async def shopping_entry_events(
    entry_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await shopping_service.events(session, user, entry_id)
