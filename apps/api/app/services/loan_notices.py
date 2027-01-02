"""借出、歸還與逾期的通知。

- 借出／歸還：通知站內的借用人與物品擁有者，不通知操作的人自己
- 逾期：每日掃描，提醒擁有者與家人去要，也提醒站內的借用人歸還
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.loan import ItemLoan
from app.models.user import User
from app.services import household_service, notifications_service

#: 逾期未還：第一次立刻提醒，之後每週一次，逾期超過 30 天就不再提醒
OVERDUE_REPEAT_DAYS = 7
OVERDUE_STOP_DAYS = 30


def _date(value: date) -> str:
    return f"{value.year}/{value.month}/{value.day}"


async def _can_see(session: AsyncSession, user_id: UUID, item_id: UUID) -> bool:
    return await session.scalar(
        select(Item.id).where(Item.id == item_id, household_service.visible_item(user_id))
    ) is not None


async def _tell(
    session: AsyncSession, item_id: UUID, *, owner_id: UUID, borrower_id: UUID | None, actor_id: UUID,
    type: str, to_borrower: str, to_owner: str, body: str | None,
) -> None:
    link = f"/items/{item_id}"
    if borrower_id is not None and borrower_id != actor_id:
        # 借用人不一定是家人：看不到物品頁時不附連結，免得點開是「找不到」。
        await notifications_service.emit(
            session, user_id=borrower_id, type=type, title=to_borrower, body=body,
            link=link if await _can_see(session, borrower_id, item_id) else None,
        )
    if owner_id not in (actor_id, borrower_id):
        await notifications_service.emit(
            session, user_id=owner_id, type=type, title=to_owner, body=body, link=link,
        )


async def lent(
    session: AsyncSession, item: Item, loan: ItemLoan, *, actor_id: UUID, borrower: User | None,
) -> None:
    actor = await session.scalar(select(User.username).where(User.id == actor_id))
    await _tell(
        session, item.id, owner_id=item.owner_id, borrower_id=loan.borrower_user_id, actor_id=actor_id,
        type="loan_open",
        to_borrower=f"{actor} 把「{item.name}」借給你",
        to_owner=f"{actor} 把「{item.name}」借給{borrower.username if borrower else loan.borrower_label}",
        body=f"預計{_date(loan.expected_return)}歸還" if loan.expected_return else None,
    )


async def returned(session: AsyncSession, item: Item, loan: ItemLoan, *, actor_id: UUID) -> None:
    left = loan.quantity - loan.returned_quantity
    title = f"「{item.name}」已歸還" if left == 0 else f"「{item.name}」已歸還一部分"
    await _tell(
        session, item.id, owner_id=item.owner_id, borrower_id=loan.borrower_user_id, actor_id=actor_id,
        type="loan_returned", to_borrower=title, to_owner=title,
        body=None if left == 0 else f"還有 {left} 件未還",
    )


async def notify_overdue(session: AsyncSession, day: date) -> tuple[int, int]:
    """過了預計歸還日還沒還。回 (處理的借出筆數, 通知數)。"""
    rows = (await session.execute(
        select(ItemLoan, Item, User).join(Item, Item.id == ItemLoan.item_id)
        .outerjoin(User, User.id == ItemLoan.borrower_user_id)
        .where(
            ItemLoan.returned_at.is_(None), ItemLoan.expected_return < day, Item.is_deleted.is_(False),
            or_(
                ItemLoan.overdue_notified_on.is_(None),
                and_(
                    ItemLoan.overdue_notified_on <= day - timedelta(days=OVERDUE_REPEAT_DAYS),
                    ItemLoan.expected_return >= day - timedelta(days=OVERDUE_STOP_DAYS),
                ),
            ),
        )
        .order_by(ItemLoan.expected_return, ItemLoan.id).with_for_update(of=ItemLoan, skip_locked=True)
    )).all()
    if not rows:
        return 0, 0
    family = await household_service.notice_recipients(
        session, [(item.owner_id, item.household_id) for _, item, _ in rows],
    )
    # 先把要寫的內容整理成純資料：每發一則通知就會提交一次交易。
    to_family: dict[UUID, list[tuple[str, str, UUID]]] = defaultdict(list)
    to_borrower: dict[UUID, list[tuple[str, str]]] = defaultdict(list)
    for loan, item, borrower in rows:
        due = f"原訂{_date(loan.expected_return)}歸還"
        name = borrower.username if borrower else loan.borrower_label
        for user_id in family[(item.owner_id, item.household_id)]:
            if user_id != loan.borrower_user_id:
                to_family[user_id].append((item.name, f"借給{name}，{due}", item.id))
        if borrower is not None and borrower.is_active:
            to_borrower[borrower.id].append((item.name, due))
    await session.execute(
        update(ItemLoan).where(ItemLoan.id.in_([loan.id for loan, _, _ in rows]))
        .values(overdue_notified_on=day, updated_at=ItemLoan.updated_at)
        .execution_options(synchronize_session=False)
    )
    await session.commit()
    for user_id, notices in to_family.items():
        name, detail, item_id = notices[0]
        one = len(notices) == 1
        await notifications_service.emit(
            session, user_id=user_id, type="loan_overdue",
            title=f"「{name}」逾期未還" if one else f"{len(notices)} 件借出的物品逾期未還",
            body=detail if one else f"最久：「{name}」{detail}",
            link=f"/items/{item_id}" if one else "/items?loan=overdue",
        )
    for user_id, borrowed in to_borrower.items():
        name, detail = borrowed[0]
        one = len(borrowed) == 1
        await notifications_service.emit(
            session, user_id=user_id, type="loan_overdue",
            title=f"借來的「{name}」該還了" if one else f"{len(borrowed)} 件借來的物品該還了",
            body=detail if one else f"最久：「{name}」{detail}",
        )
    return len(rows), len(to_family) + len(to_borrower)
