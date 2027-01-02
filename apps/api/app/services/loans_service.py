from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.repositories import items_repository, loans_repository
from app.schemas.loan import LoanCreate, LoanRead
from app.services import loan_notices, low_stock_service
from app.services.handoff_service import reserved_quantity
from app.services.household_service import get_item


def _to_read(loan, borrower: User | None) -> LoanRead:
    return LoanRead(
        id=loan.id, quantity=loan.quantity, returned_quantity=loan.returned_quantity,
        item_id=loan.item_id,
        borrower_user_id=loan.borrower_user_id,
        borrower_username=borrower.username if borrower else None,
        borrower_label=loan.borrower_label,
        lent_at=loan.lent_at,
        expected_return=loan.expected_return,
        returned_at=loan.returned_at,
        notes=loan.notes,
        created_at=loan.created_at,
        updated_at=loan.updated_at,
    )


async def ensure_available(session: AsyncSession, item_id: UUID, quantity: int) -> None:
    outstanding = await loans_repository.outstanding(session, item_id)
    if quantity < outstanding:
        raise HTTPException(409, "quantity_reserved_by_loans")
    if quantity < outstanding + await reserved_quantity(session, item_id):
        raise HTTPException(409, "quantity_reserved_by_handoff")


async def _ensure_owner(session, user_id, item_id):
    item = await items_repository.get_owned(session, user_id, item_id, for_update=True)
    if item is None:
        raise HTTPException(status_code=404, detail="item not found")
    return item


async def list_loans(session, user_id, item_id) -> list[LoanRead]:
    item = await get_item(session, user_id, item_id)
    rows = await loans_repository.list_by_item(session, item_id)
    user_ids = [r.borrower_user_id for r in rows if r.borrower_user_id is not None]
    users = {u.id: u for u in (await session.execute(
        select(User).where(User.id.in_(user_ids))
    )).scalars()} if user_ids else {}
    result = [_to_read(r, users.get(r.borrower_user_id) if r.borrower_user_id else None) for r in rows]
    if item.owner_id != user_id and getattr(item, "hide_notes", False):
        for row in result:
            row.notes = None
    return result


async def create_loan(
    session: AsyncSession, user_id: UUID, item_id: UUID, body: LoanCreate
) -> LoanRead:
    # 擁有者，或物品所屬家庭的擁有者／管理員／編輯者（與調整庫存相同的權限）。
    item = await get_item(session, user_id, item_id, write=True, for_update=True)
    await ensure_available(session, item_id, item.quantity - body.quantity)
    borrower: User | None = None
    borrower_user_id = None
    if body.borrower_username is not None:
        borrower = (await session.execute(
            select(User).where(User.username == body.borrower_username)
        )).scalar_one_or_none()
        if borrower is None:
            raise HTTPException(status_code=422, detail="borrower_username not found")
        borrower_user_id = borrower.id
    loan = await loans_repository.create(
        session,
        item_id=item_id,
        borrower_user_id=borrower_user_id,
        borrower_label=body.borrower_label,
        expected_return=body.expected_return,
        notes=body.notes, quantity=body.quantity,
    )
    result = _to_read(loan, borrower)
    await loan_notices.lent(session, item, loan, actor_id=user_id, borrower=borrower)
    return result


async def mark_returned(
    session: AsyncSession, user_id: UUID, item_id: UUID, loan_id: UUID, quantity: int | None = None
) -> LoanRead:
    item = await get_item(session, user_id, item_id, write=True, for_update=True)
    loan = await loans_repository.get(session, item_id, loan_id)
    if loan is None:
        raise HTTPException(status_code=404, detail="loan not found")
    if loan.returned_at is not None:
        raise HTTPException(status_code=409, detail="already returned")
    if quantity is not None and not 1 <= quantity <= loan.quantity - loan.returned_quantity:
        raise HTTPException(409, "invalid_return_amount")
    returned = await loans_repository.mark_returned(session, loan, quantity)
    borrower = None
    if returned.borrower_user_id:
        borrower = (await session.execute(
            select(User).where(User.id == returned.borrower_user_id)
        )).scalar_one_or_none()
    result = _to_read(returned, borrower)
    if await loans_repository.get_active(session, item_id) is None:
        # 都還回來了，逾期提醒不再成立。
        await low_stock_service.dismiss_for_items(session, [item_id], type="loan_overdue")
        await session.commit()
    await loan_notices.returned(session, item, returned, actor_id=user_id)
    return result


async def delete_loan(
    session: AsyncSession, user_id: UUID, item_id: UUID, loan_id: UUID
) -> None:
    await _ensure_owner(session, user_id, item_id)
    if not await loans_repository.delete(session, item_id, loan_id):
        raise HTTPException(status_code=404, detail="loan not found")
