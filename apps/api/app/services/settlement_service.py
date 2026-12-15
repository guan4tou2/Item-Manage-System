from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.group import Group, GroupMember
from app.models.item import Item
from app.models.settlement import HouseholdAdvance, HouseholdPayment, HouseholdShare
from app.models.shopping import ShoppingEntry, ShoppingEvent
from app.models.user import User
from app.schemas.settlement import (
    AdvanceRead, AdvanceWrite, PaymentRead, PaymentWrite, ReceiptForSplit,
    SettlementBoard, ShareRead, SplitMember,
)
from app.services import household_service, visibility_service

ZERO = Decimal("0.00")


async def _role(session: AsyncSession, group_id: UUID, actor_id: UUID) -> str:
    group = await session.get(Group, group_id)
    if group is None:
        raise HTTPException(404, "settlement_not_found")
    if group.owner_id == actor_id:
        return "owner"
    role = await session.scalar(select(GroupMember.role).where(
        GroupMember.group_id == group_id, GroupMember.user_id == actor_id, household_service.active_membership(),
    ))
    if role is None:
        raise HTTPException(404, "settlement_not_found")
    return role


def _receipts(group_id: UUID):
    return (
        select(ShoppingEvent, ShoppingEntry, Item)
        .join(ShoppingEntry, ShoppingEntry.id == ShoppingEvent.entry_id)
        .join(Item, Item.id == ShoppingEntry.item_id)
        .where(
            ShoppingEntry.household_id == group_id, Item.household_id == group_id,
            ShoppingEvent.action == "receive", ShoppingEvent.amount > 0, ShoppingEvent.currency.is_not(None),
        )
    )


def _cost_filter(actor: User):
    return (Item.owner_id == actor.id) | Item.hide_cost.is_(False)


async def _members(session: AsyncSession, group_id: UUID) -> list[SplitMember]:
    ids = select(GroupMember.user_id).where(
        GroupMember.group_id == group_id, household_service.active_membership(), GroupMember.role.in_(("admin", "editor")),
    ).union(select(Group.owner_id).where(Group.id == group_id))
    rows = await session.execute(select(User.id, User.username).where(
        User.id.in_(ids), User.is_active.is_(True),
    ).order_by(User.username, User.id))
    return [SplitMember(id=user_id, name=name) for user_id, name in rows]


def _as_receipt(event: ShoppingEvent, entry: ShoppingEntry) -> ReceiptForSplit:
    return ReceiptForSplit(
        id=event.id, item_name=entry.item_name, amount=event.amount, currency=event.currency,
        store=event.store, received_at=event.created_at,
    )


def _refund_allocation(shares: list[HouseholdShare], refunds: list[Decimal]) -> dict[UUID, Decimal]:
    original = {share.id: int(share.amount * 100) for share in shares}
    remaining = original.copy()
    for refund in refunds:
        total = sum(remaining.values())
        cents = min(total, int(refund * 100))
        if not cents:
            continue
        allocated = {key: divmod(amount * cents, total) for key, amount in remaining.items()}
        extra = cents - sum(count for count, _ in allocated.values())
        ranked = sorted(allocated, key=lambda key: (-allocated[key][1], key))
        for key in ranked[:extra]:
            remaining[key] -= 1
        for key, (count, _) in allocated.items():
            remaining[key] -= count
    return {key: (Decimal(amount - remaining[key]) / 100).quantize(ZERO) for key, amount in original.items()}


def _share_outstanding(share: HouseholdShare, refund: Decimal, payments: list[HouseholdPayment]) -> tuple[Decimal, Decimal]:
    if share.is_payer:
        return ZERO, ZERO
    paid = sum((row.amount for row in payments), ZERO)
    return paid, share.amount - refund - paid


def _can_confirm(advance: HouseholdAdvance, share: HouseholdShare, balance: Decimal, user: User, role: str) -> bool:
    if not balance or role == "viewer" or share.is_payer:
        return False
    receiver = advance.payer_id if balance > 0 else share.member_id
    return receiver == user.id or role in ("owner", "admin")


async def _read_advances(
    session: AsyncSession, actor: User, role: str,
    rows: list[tuple[HouseholdAdvance, ShoppingEvent, ShoppingEntry]],
) -> list[AdvanceRead]:
    advances = defaultdict(list)
    payments = defaultdict(list)
    refunds = defaultdict(list)
    advance_ids = [advance.id for advance, _, _ in rows]
    receipt_ids = [event.id for _, event, _ in rows]
    shares = list(await session.scalars(select(HouseholdShare).where(
        HouseholdShare.advance_id.in_(advance_ids),
    ).order_by(HouseholdShare.member_name, HouseholdShare.id)))
    for share in shares:
        advances[share.advance_id].append(share)
    for payment in await session.scalars(select(HouseholdPayment).where(
        HouseholdPayment.share_id.in_([share.id for share in shares]),
    ).order_by(HouseholdPayment.created_at, HouseholdPayment.id)):
        payments[payment.share_id].append(payment)
    for event in await session.scalars(select(ShoppingEvent).where(
        ShoppingEvent.related_event_id.in_(receipt_ids), ShoppingEvent.action == "return",
        ShoppingEvent.amount > 0,
    ).order_by(ShoppingEvent.created_at, ShoppingEvent.id)):
        refunds[event.related_event_id].append(event.amount)

    result = []
    for advance, event, entry in rows:
        allocations = _refund_allocation(advances[advance.id], refunds[event.id])
        share_rows = []
        for share in advances[advance.id]:
            paid, balance = _share_outstanding(share, allocations[share.id], payments[share.id])
            share_rows.append(ShareRead(
                id=share.id, member_id=share.member_id, member_name=share.member_name, is_payer=share.is_payer,
                amount=share.amount, refunded=allocations[share.id], paid=str(paid), outstanding=str(balance),
                can_confirm=_can_confirm(advance, share, balance, actor, role),
                payments=[PaymentRead(id=row.id, actor_name=row.actor_name, amount=str(row.amount), created_at=row.created_at)
                          for row in payments[share.id]],
            ))
        result.append(AdvanceRead(
            id=advance.id, receipt=_as_receipt(event, entry), payer_name=advance.payer_name,
            payer=SplitMember(id=advance.payer_id, name=advance.payer_name) if advance.payer_id else None,
            created_at=advance.created_at, shares=share_rows, refunded=sum(refunds[event.id], ZERO),
        ))
    return result


async def board(session: AsyncSession, actor: User, group_id: UUID) -> SettlementBoard:
    role = await _role(session, group_id, actor.id)
    if await visibility_service.is_read_only(session, actor.id):
        role = "viewer"
    query = _receipts(group_id).where(_cost_filter(actor))
    rows = (await session.execute(
        query.join(HouseholdAdvance, HouseholdAdvance.receipt_id == ShoppingEvent.id)
        .add_columns(HouseholdAdvance).order_by(HouseholdAdvance.created_at.desc(), HouseholdAdvance.id),
    )).all()
    candidates = (await session.execute(
        query.outerjoin(HouseholdAdvance, HouseholdAdvance.receipt_id == ShoppingEvent.id)
        .where(HouseholdAdvance.id.is_(None), Item.is_deleted.is_(False))
        .order_by(ShoppingEvent.created_at.desc(), ShoppingEvent.id),
    )).all() if role != "viewer" else []
    return SettlementBoard(
        members=await _members(session, group_id) if role != "viewer" else [],
        candidates=[_as_receipt(event, entry) for event, entry, _ in candidates],
        advances=await _read_advances(session, actor, role, [(advance, event, entry) for event, entry, _, advance in rows]),
        can_create=role != "viewer",
    )


async def _lock_receipt(
    session: AsyncSession, actor: User, group_id: UUID, receipt_id: UUID,
) -> tuple[ShoppingEvent, ShoppingEntry, Item]:
    # Shopping returns serialize against the same shopping entry row.
    entry_id = await session.scalar(select(ShoppingEvent.entry_id).where(ShoppingEvent.id == receipt_id))
    if entry_id is None:
        raise HTTPException(404, "settlement_not_found")
    criteria = (ShoppingEntry.id == entry_id, ShoppingEntry.household_id == group_id)
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(ShoppingEntry.__table__).where(*criteria).values(updated_at=ShoppingEntry.updated_at))
    await session.scalar(select(ShoppingEntry.id).where(*criteria).with_for_update())
    row = (await session.execute(_receipts(group_id).where(ShoppingEvent.id == receipt_id, _cost_filter(actor)))).one_or_none()
    if row is None:
        raise HTTPException(404, "settlement_not_found")
    return row


async def create(
    session: AsyncSession, actor: User, group_id: UUID, receipt_id: UUID, payload: AdvanceWrite,
) -> AdvanceRead:
    role = await _role(session, group_id, actor.id)
    if role == "viewer":
        raise HTTPException(403, "settlement_read_only")
    event, entry, item = await _lock_receipt(session, actor, group_id, receipt_id)
    shares = {share.member_id: share.amount for share in payload.shares}
    existing = await session.scalar(select(HouseholdAdvance).where(HouseholdAdvance.receipt_id == receipt_id))
    if existing is not None:
        saved = dict((await session.execute(select(HouseholdShare.member_id, HouseholdShare.amount).where(
            HouseholdShare.advance_id == existing.id,
        ))).all())
        if existing.creator_id != actor.id or existing.payer_id != payload.payer_id or saved != shares or existing.request_id != payload.request_id:
            raise HTTPException(409, "settlement_already_split")
        return (await _read_advances(session, actor, role, [(existing, event, entry)]))[0]
    if item.is_deleted:
        raise HTTPException(404, "settlement_not_found")
    members = {member.id: member.name for member in await _members(session, group_id)}
    if payload.payer_id not in members or any(member not in members for member in shares):
        raise HTTPException(422, "settlement_invalid_members")
    if len(shares) != len(payload.shares) or any(amount <= 0 for amount in shares.values()) or sum(shares.values(), ZERO) != event.amount:
        raise HTTPException(422, "settlement_invalid_total")
    row = HouseholdAdvance(
        household_id=group_id, receipt_id=event.id, payer_id=payload.payer_id, payer_name=members[payload.payer_id],
        creator_id=actor.id, request_id=payload.request_id,
    )
    session.add(row)
    await session.flush()
    session.add_all([
        HouseholdShare(advance_id=row.id, member_id=member, member_name=members[member],
                       amount=amount, is_payer=member == payload.payer_id)
        for member, amount in shares.items()
    ])
    await session.commit()
    return (await _read_advances(session, actor, role, [(row, event, entry)]))[0]


async def confirm(
    session: AsyncSession, actor: User, group_id: UUID, advance_id: UUID, share_id: UUID, payload: PaymentWrite,
) -> AdvanceRead:
    role = await _role(session, group_id, actor.id)
    advance = await session.scalar(select(HouseholdAdvance).where(
        HouseholdAdvance.id == advance_id, HouseholdAdvance.household_id == group_id,
    ))
    if advance is None:
        raise HTTPException(404, "settlement_not_found")
    event, entry, _ = await _lock_receipt(session, actor, group_id, advance.receipt_id)
    output = (await _read_advances(session, actor, role, [(advance, event, entry)]))[0]
    share = next((row for row in output.shares if row.id == share_id), None)
    if share is None:
        raise HTTPException(404, "settlement_not_found")
    amount = Decimal(payload.amount)
    existing = await session.scalar(select(HouseholdPayment).where(
        HouseholdPayment.share_id == share_id, HouseholdPayment.request_id == payload.request_id,
    ))
    if existing:
        if existing.actor_id != actor.id or existing.amount != amount:
            raise HTTPException(409, "settlement_request_conflict")
        return output
    balance = Decimal(share.outstanding)
    if not balance or not amount or (amount > 0) != (balance > 0) or abs(amount) > abs(balance):
        raise HTTPException(409, "settlement_balance_changed")
    if not share.can_confirm:
        raise HTTPException(403, "settlement_receiver_only")
    session.add(HouseholdPayment(
        share_id=share_id, actor_id=actor.id, actor_name=actor.username, amount=amount, request_id=payload.request_id,
    ))
    await session.commit()
    return (await _read_advances(session, actor, role, [(advance, event, entry)]))[0]
