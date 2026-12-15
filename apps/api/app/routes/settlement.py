from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.user import User
from app.schemas.settlement import AdvanceRead, AdvanceWrite, PaymentWrite, SettlementBoard
from app.services import settlement_service

router = APIRouter(prefix="/api/settlements", tags=["settlement"], route_class=WriterGuardRoute)


@router.get("/{group_id}", response_model=SettlementBoard)
async def settlement_board(
    group_id: UUID, actor: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await settlement_service.board(session, actor, group_id)


@router.post("/{group_id}/receipts/{receipt_id}", response_model=AdvanceRead)
async def create_advance(
    group_id: UUID, receipt_id: UUID, payload: AdvanceWrite,
    actor: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await settlement_service.create(session, actor, group_id, receipt_id, payload)


@router.post("/{group_id}/{advance_id}/shares/{share_id}/payments", response_model=AdvanceRead)
async def confirm_payment(
    group_id: UUID, advance_id: UUID, share_id: UUID, payload: PaymentWrite,
    actor: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await settlement_service.confirm(session, actor, group_id, advance_id, share_id, payload)
