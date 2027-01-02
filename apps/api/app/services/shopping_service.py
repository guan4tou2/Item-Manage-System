from __future__ import annotations

from datetime import UTC, date, datetime, time
from decimal import Decimal
from hashlib import sha256
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import TAIPEI
from app.models.ai_draft import AiDraftItem
from app.models.group import Group, GroupMember
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.shopping import ShoppingBudget, ShoppingEntry, ShoppingEvent
from app.models.user import User
from app.schemas.shopping import (
    ShoppingAction,
    ShoppingBudgetRead,
    ShoppingBudgetWrite,
    ShoppingChange,
    ShoppingCreate,
    ShoppingEntryRead,
    ShoppingEventRead,
    ShoppingFrequentRead,
    ShoppingPage,
    ShoppingPriceRead,
    ShoppingSuggestion,
)
from app.services.visibility_service import is_read_only
from app.services import (
    daily_use_service,
    expiry_scan,
    household_service,
    inventory_service,
    loans_service,
    low_stock_service,
    webhooks_service,
)

TERMINAL = ("received", "cancelled")


def _scoped_item():
    return and_(
        ShoppingEntry.item_id == Item.id,
        Item.is_deleted.is_(False),
        or_(
            and_(ShoppingEntry.household_id.is_not(None), ShoppingEntry.household_id == Item.household_id),
            and_(Item.household_id.is_(None), ShoppingEntry.owner_id == Item.owner_id),
        ),
    )


def _visible_entry(user_id: UUID, groups: set[UUID]):
    return or_(ShoppingEntry.owner_id == user_id, ShoppingEntry.household_id.in_(groups))


def _unit_changed(entry: ShoppingEntry, item: Item | None) -> bool:
    return item is not None and (
        entry.unit != item.unit or (entry.pack_size is not None and entry.pack_size != item.pack_size)
    )


def _can_price(entry: ShoppingEntry, item: Item | None, actor: UUID) -> bool:
    return entry.owner_id == actor or (
        item is not None and household_service.can_read_cost(item, actor)
    ) or (entry.unlisted and entry.item_id is None)


def _assignee_active():
    writes = select(GroupMember.id).where(
        GroupMember.group_id == ShoppingEntry.household_id,
        GroupMember.user_id == ShoppingEntry.assignee_id,
        GroupMember.role.in_(("admin", "editor")), household_service.active_membership(),
    ).correlate(ShoppingEntry).exists()
    return or_(ShoppingEntry.household_id.is_(None), Group.owner_id == ShoppingEntry.assignee_id, writes)


def _actions(
    entry: ShoppingEntry, actor: UUID, can_write: bool, item: Item | None, *, has_assignee: bool,
) -> list[ShoppingAction]:
    if not can_write or entry.status in TERMINAL:
        return []
    if item is None and not entry.unlisted:
        return ["cancel"]
    changed = _unit_changed(entry, item)
    if entry.status == "purchased":
        return ["undo_purchase"] if changed else ["receive", "undo_purchase"]
    if entry.status == "deferred":
        return ["resume", "cancel"]
    if has_assignee and entry.assignee_id != actor:
        return ["release"]
    if changed:
        return ["sync_unit", "cancel"] if not entry.received_quantity else ["cancel"]
    actions: list[ShoppingAction] = ["purchase"]
    if not has_assignee:
        actions.insert(0, "claim")
    elif entry.status == "claimed":
        actions.insert(0, "start")
    if has_assignee:
        actions.append("release")
    actions.extend(["defer", "out_of_stock", "store"])
    if not entry.received_quantity:
        actions.append("substitute")
    return [*actions, "cancel"]


def _read(
    entry: ShoppingEntry, user_id: UUID, write_groups: set[UUID], item: Item | None,
    scope_name: str | None, assignee: str | None,
) -> ShoppingEntryRead:
    can_price = _can_price(entry, item, user_id)
    return ShoppingEntryRead(
        id=entry.id, item_id=item.id if item else None, household_id=entry.household_id,
        scope_name=scope_name, item_name=item.name if item else entry.item_name,
        unit=entry.unit, requested_quantity=entry.requested_quantity,
        received_quantity=entry.received_quantity, pending_quantity=entry.pending_quantity,
        pending_expiry_date=entry.pending_expiry_date, status=entry.status, assignee_name=assignee,
        version=entry.version, track_batches=bool(item and item.track_batches) or entry.unlisted,
        unlisted=entry.unlisted, out_of_stock=entry.out_of_stock, store=entry.store,
        pending_price=entry.pending_price if can_price else None,
        pending_currency=entry.pending_currency if can_price else None,
        can_read_price=can_price, unit_changed=_unit_changed(entry, item),
        available_actions=_actions(
            entry, user_id, entry.owner_id == user_id or entry.household_id in write_groups, item,
            has_assignee=assignee is not None,
        ),
        updated_at=entry.updated_at,
    )


def _rows():
    return (
        select(ShoppingEntry, Item, Group.name, User.username)
        .outerjoin(Item, _scoped_item())
        .outerjoin(Group, ShoppingEntry.household_id == Group.id)
        .outerjoin(User, and_(ShoppingEntry.assignee_id == User.id, _assignee_active()))
    )


async def _read_entry(session: AsyncSession, entry_id: UUID, user: User) -> ShoppingEntryRead:
    groups = await household_service.group_ids(session, user.id, write=True)
    entry, item, name, assignee = (await session.execute(_rows().where(ShoppingEntry.id == entry_id))).one()
    return _read(entry, user.id, groups, item, name, assignee)


async def view(
    session: AsyncSession, user: User, *, history: bool, offset: int,
    suggestions_offset: int, limit: int, focus_item: UUID | None,
    scope: UUID | None, personal: bool, read_only: bool, store: str | None = None,
) -> ShoppingPage:
    group_ids = await household_service.group_ids(session, user.id)
    write_groups = set() if read_only else await household_service.group_ids(session, user.id, write=True)
    entry_scope = _visible_entry(user.id, group_ids)
    item_scope = or_(and_(Item.household_id.is_(None), Item.owner_id == user.id), Item.household_id.in_(group_ids))
    if personal:
        entry_scope = ShoppingEntry.owner_id == user.id
        item_scope = and_(Item.household_id.is_(None), Item.owner_id == user.id)
    elif scope:
        entry_scope = and_(entry_scope, ShoppingEntry.household_id == scope)
        item_scope = and_(item_scope, Item.household_id == scope)
    state_filter = ShoppingEntry.status.in_(TERMINAL) if history else ShoppingEntry.status.not_in(TERMINAL)
    stores = list(await session.scalars(
        select(ShoppingEntry.store).where(entry_scope, state_filter, ShoppingEntry.store.is_not(None))
        .distinct().order_by(ShoppingEntry.store).limit(200)
    ))
    if store:
        entry_scope = and_(entry_scope, func.lower(ShoppingEntry.store) == store.lower())
    ordering = [ShoppingEntry.updated_at.desc(), ShoppingEntry.id]
    if focus_item:
        ordering.insert(0, case((ShoppingEntry.item_id == focus_item, 0), else_=1))
    rows = (await session.execute(
        _rows().where(entry_scope, state_filter)
        .order_by(*ordering).offset(offset).limit(limit + 1)
    )).all()
    entries = [
        _read(entry, user.id, write_groups, item, name, assignee)
        for entry, item, name, assignee in rows[:limit]
    ]
    if read_only:
        for entry in entries:
            entry.available_actions = []
    if history:
        return ShoppingPage(entries=entries, suggestions=[], has_more=len(rows) > limit, suggestions_has_more=False, stores=stores)

    has_entry = select(ShoppingEntry.id).where(
        _scoped_item(), ShoppingEntry.status.not_in(TERMINAL),
    ).correlate(Item).exists()
    below_min = Item.quantity < Item.min_quantity
    shortage = case((below_min, Item.min_quantity - Item.quantity), else_=0).desc()
    # 每日用量估算快用完的也要補，不必等到低於最低庫存量（瓶數可能一直是 1）。
    days_left = {
        row.item_id: row.days_left
        for row in await daily_use_service.running_out(session, user.id, daily_use_service.SOON_DAYS)
    }
    if days_left:
        below_min = or_(below_min, Item.id.in_(days_left))
    suggestion_order = []
    if focus_item:
        below_min = or_(below_min, Item.id == focus_item)
        suggestion_order.append(case((Item.id == focus_item, 0), else_=1))
    suggestion_rows = (await session.execute(
        select(Item, Group.name, has_entry.label("active")).outerjoin(Group, Item.household_id == Group.id)
        .where(item_scope, Item.is_deleted.is_(False), below_min)
        .order_by(*suggestion_order, has_entry, shortage, Item.id)
        .offset(suggestions_offset).limit(limit + 1)
    )).all()
    suggestions = [
        ShoppingSuggestion(
            item_id=item.id, item_name=item.name, unit=item.unit, scope_name=name,
            quantity=item.quantity, min_quantity=item.min_quantity, suggested_quantity=_suggested_quantity(item),
            days_left=days_left.get(item.id), active=active,
            can_add=not read_only and (item.household_id is None or item.household_id in write_groups),
        )
        for item, name, active in suggestion_rows[:limit]
    ]
    return ShoppingPage(
        entries=entries, suggestions=suggestions, has_more=len(rows) > limit,
        suggestions_has_more=len(suggestion_rows) > limit, stores=stores,
    )


def _suggested_quantity(item: Item) -> int:
    target = item.target_quantity if item.target_quantity is not None else item.min_quantity
    return max(1, (target if target is not None else item.quantity) - item.quantity)


def _signature(payload: ShoppingCreate | ShoppingChange) -> str:
    # Keep the signature of pre-v5 requests stable when optional fields are added.
    from json import dumps

    values = payload.model_dump(mode="json")
    baseline = ("item_id", "request_id", "quantity", "only_if_low") if isinstance(payload, ShoppingCreate) else (
        "request_id", "version", "action", "quantity", "expiry_date",
    )
    values = {key: values[key] for key in baseline} | {
        key: value for key, value in values.items() if key not in baseline and value not in (None, "")
    }
    return sha256(dumps(values, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def _check_replay(event: ShoppingEvent, user: User, signature: str) -> None:
    if event.actor_id != user.id or event.signature != signature:
        raise HTTPException(409, "shopping_request_conflict")


def _scope_matches(entry: ShoppingEntry, item: Item) -> bool:
    return entry.household_id == item.household_id and (
        item.household_id is not None or entry.owner_id == item.owner_id
    )


async def _create_unlisted(session: AsyncSession, user: User, payload: ShoppingCreate) -> ShoppingEntryRead:
    name = (payload.item_name or "").strip()
    if not name or payload.only_if_low:
        raise HTTPException(422, "shopping_name_required")
    if payload.household_id and payload.household_id not in await household_service.group_ids(session, user.id, write=True):
        raise HTTPException(404, "shopping_household_not_found")
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(User.__table__).where(User.id == user.id).values(updated_at=User.updated_at))
    await session.scalar(select(User.id).where(User.id == user.id).with_for_update())
    signature = _signature(payload)
    prior = await session.scalar(select(ShoppingEvent).where(
        ShoppingEvent.actor_id == user.id, ShoppingEvent.request_id == payload.request_id,
        ShoppingEvent.action == "add", ShoppingEvent.note == "unlisted",
    ))
    if prior:
        _check_replay(prior, user, signature)
        return await _read_entry(session, prior.entry_id, user)
    entry = ShoppingEntry(
        owner_id=None if payload.household_id else user.id, household_id=payload.household_id,
        item_name=name, unit=payload.unit.strip(), store=_store(payload.store), unlisted=True,
        pack_size=1, requested_quantity=payload.quantity or 1,
    )
    session.add(entry)
    await session.flush()
    session.add(ShoppingEvent(
        entry_id=entry.id, actor_id=user.id, actor_name=user.username, request_id=payload.request_id,
        signature=signature, action="add", quantity=entry.requested_quantity, note="unlisted",
    ))
    await session.commit()
    return await _read_entry(session, entry.id, user)


def _store(value: str | None) -> str | None:
    return (value or "").strip() or None


async def create(session: AsyncSession, user: User, payload: ShoppingCreate) -> ShoppingEntryRead:
    if payload.item_id is None:
        return await _create_unlisted(session, user, payload)
    if payload.item_name or payload.household_id or payload.unit:
        raise HTTPException(422, "shopping_unexpected_item_details")
    item = await household_service.get_item(session, user.id, payload.item_id, write=True, for_update=True)
    household_id = item.household_id
    if household_id is not None and household_id not in await household_service.group_ids(session, user.id, write=True):
        raise HTTPException(404, "item_not_found")
    owner_id = None if household_id else item.owner_id
    scope = (
        ShoppingEntry.item_id == item.id,
        ShoppingEntry.household_id == household_id, ShoppingEntry.owner_id == owner_id,
    )
    previous = (await session.execute(
        select(ShoppingEvent, ShoppingEntry).join(ShoppingEntry, ShoppingEvent.entry_id == ShoppingEntry.id)
        .where(ShoppingEntry.item_id == item.id, ShoppingEvent.request_id == payload.request_id)
        .order_by(ShoppingEvent.created_at).limit(1)
    )).one_or_none()
    signature = _signature(payload)
    if previous is not None:
        replay, original_entry = previous
        if not _scope_matches(original_entry, item) or replay.action not in ("add", "duplicate"):
            raise HTTPException(409, "shopping_request_conflict")
        _check_replay(replay, user, signature)
        return await _read_entry(session, replay.entry_id, user)

    entry = await session.scalar(select(ShoppingEntry).where(*scope, ShoppingEntry.status.not_in(TERMINAL)))
    action = "duplicate"
    if entry is None:
        if payload.only_if_low and (item.min_quantity is None or item.quantity >= item.min_quantity):
            raise HTTPException(409, "shopping_stock_recovered")
        action = "add"
        entry = ShoppingEntry(
            item_id=item.id, owner_id=owner_id, household_id=household_id,
            item_name=item.name, unit=item.unit, pack_size=item.pack_size, store=_store(payload.store),
            requested_quantity=payload.quantity or _suggested_quantity(item),
        )
        session.add(entry)
        await session.flush()
    session.add(ShoppingEvent(
        entry_id=entry.id, actor_id=user.id, actor_name=user.username, request_id=payload.request_id,
        signature=signature, action=action, quantity=entry.requested_quantity,
    ))
    await session.commit()
    return await _read_entry(session, entry.id, user)


async def events(session: AsyncSession, user: User, entry_id: UUID) -> list[ShoppingEventRead]:
    groups = await household_service.group_ids(session, user.id)
    row = (await session.execute(
        _rows().where(ShoppingEntry.id == entry_id, _visible_entry(user.id, groups))
    )).one_or_none()
    if row is None:
        raise HTTPException(404, "shopping_entry_not_found")
    entry, item, _, _ = row
    can_price = _can_price(entry, item, user.id)
    rows = list(await session.scalars(
        select(ShoppingEvent).where(ShoppingEvent.entry_id == entry_id, ShoppingEvent.action != "duplicate")
        .order_by(ShoppingEvent.created_at.desc(), ShoppingEvent.id),
    ))
    returned: dict[UUID, int] = {}
    refunded: dict[UUID, Decimal] = {}
    for event in rows:
        if event.action == "return" and event.related_event_id:
            key = event.related_event_id
            returned[key] = returned.get(key, 0) + (event.quantity or 0)
            refunded[key] = refunded.get(key, Decimal(0)) + (event.amount or 0)
    write = await household_service.group_ids(session, user.id, write=True)
    may_return = not await is_read_only(session, user.id) and (entry.owner_id == user.id or entry.household_id in write)
    return [
        ShoppingEventRead(
            id=event.id, actor_name=event.actor_name, action=event.action, quantity=event.quantity,
            expiry_date=event.expiry_date, created_at=event.created_at, store=event.store,
            note=event.note if event.action == "substitute" else None,
            amount=event.amount if can_price and event.action in ("receive", "return") else None,
            currency=event.currency if can_price and event.action in ("receive", "return") else None,
            receipt_id=event.receipt_id if event.actor_id == user.id else None,
            returnable_quantity=max(0, (event.quantity or 0) - returned.get(event.id, 0))
            if may_return and item is not None and not _unit_changed(entry, item)
            and event.action == "receive" and event.movement_id else 0,
            refundable_amount=event.amount - refunded.get(event.id, Decimal(0))
            if may_return and can_price and event.action == "receive" and event.amount is not None else None,
        )
        for event in rows
    ]


async def _active_assignee(session: AsyncSession, entry: ShoppingEntry) -> bool:
    if entry.assignee_id is None:
        return False
    if entry.household_id is None:
        return True
    return entry.household_id in await household_service.group_ids(session, entry.assignee_id, write=True)


async def _receipt_draft(session: AsyncSession, draft_id: UUID, user_id: UUID | None = None) -> AiDraftItem:
    filters = (AiDraftItem.id == draft_id, AiDraftItem.source == "receipt")
    if user_id is not None:
        filters = (*filters, AiDraftItem.owner_id == user_id)
    row = await session.scalar(
        select(AiDraftItem).where(*filters).with_for_update().execution_options(populate_existing=True)
    )
    if row is None or row.status != "ready":
        raise HTTPException(409, "shopping_receipt_unavailable")
    return row


def _clear_pending(entry: ShoppingEntry) -> None:
    entry.pending_quantity = None
    entry.pending_expiry_date = None
    entry.pending_price = None
    entry.pending_currency = None
    entry.pending_draft_id = None


async def _return_purchase(
    session: AsyncSession, entry: ShoppingEntry, item: Item | None, user: User, payload: ShoppingChange,
) -> ShoppingEvent:
    received = await session.scalar(select(ShoppingEvent).where(
        ShoppingEvent.id == payload.related_event_id, ShoppingEvent.entry_id == entry.id,
        ShoppingEvent.action == "receive",
    ))
    if received is None or (payload.quantity is None and not payload.amount):
        raise HTTPException(422, "shopping_invalid_return")
    returned, refunded = (await session.execute(
        select(func.coalesce(func.sum(ShoppingEvent.quantity), 0), func.coalesce(func.sum(ShoppingEvent.amount), 0))
        .where(ShoppingEvent.related_event_id == received.id, ShoppingEvent.action == "return")
    )).one()
    if payload.amount is not None:
        if not _can_price(entry, item, user.id):
            raise HTTPException(403, "shopping_price_hidden")
        if received.amount is None or payload.amount > received.amount - refunded:
            raise HTTPException(422, "shopping_invalid_refund")
    if payload.quantity is not None:
        if item is None or _unit_changed(entry, item) or received.quantity is None or payload.quantity > received.quantity - returned:
            raise HTTPException(422, "shopping_invalid_return")
        movement = await session.get(InventoryMovement, received.movement_id) if received.movement_id else None
        if movement is None or movement.item_id != item.id or movement.tracked != item.track_batches:
            raise HTTPException(409, "shopping_return_stock_changed")
        await loans_service.ensure_available(session, item.id, item.quantity - payload.quantity)
        await inventory_service.return_shopping_locked(session, item, user.id, payload.quantity, movement.batches)
    return received


async def change(
    session: AsyncSession, user: User, entry_id: UUID, payload: ShoppingChange,
) -> ShoppingEntryRead:
    groups = await household_service.group_ids(session, user.id, write=True)
    criteria = (ShoppingEntry.id == entry_id, _visible_entry(user.id, groups))
    entry = await session.scalar(select(ShoppingEntry).where(*criteria))
    if entry is None:
        raise HTTPException(404, "shopping_entry_not_found")
    item = None
    if entry.item_id is not None:
        try:
            item = await household_service.get_item(session, user.id, entry.item_id, write=True, for_update=True)
        except HTTPException as error:
            if error.status_code != 404:
                raise
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(
            update(ShoppingEntry.__table__).where(*criteria).values(updated_at=ShoppingEntry.updated_at)
        )
    entry = await session.scalar(
        select(ShoppingEntry).where(*criteria).with_for_update().execution_options(populate_existing=True)
    )
    if entry is None:
        raise HTTPException(404, "shopping_entry_not_found")
    if item and not _scope_matches(entry, item):
        item = None
    replay = await session.scalar(select(ShoppingEvent).where(
        ShoppingEvent.entry_id == entry_id, ShoppingEvent.request_id == payload.request_id,
    ))
    signature = _signature(payload)
    if replay is not None:
        _check_replay(replay, user, signature)
        return await _read_entry(session, entry_id, user)
    action = payload.action
    has_assignee = await _active_assignee(session, entry)
    if entry.version != payload.version or (
        action != "return" and action not in _actions(entry, user.id, True, item, has_assignee=has_assignee)
    ):
        raise HTTPException(409, "shopping_entry_changed")

    quantity = payload.quantity
    expiry_date = payload.expiry_date
    amount = payload.amount
    currency = payload.currency
    movement_id = None
    related_event = None
    receipt_id = None
    note = None
    event_store = entry.store
    if action not in ("purchase", "return", "sync_unit", "substitute") and quantity is not None:
        raise HTTPException(422, "shopping_unexpected_purchase_details")
    if action != "purchase" and (expiry_date is not None or payload.receipt_draft_id):
        raise HTTPException(422, "shopping_unexpected_purchase_details")
    if action not in ("purchase", "return") and (amount is not None or currency is not None):
        raise HTTPException(422, "shopping_unexpected_purchase_details")
    if action not in ("purchase", "store") and payload.store is not None:
        raise HTTPException(422, "shopping_unexpected_purchase_details")
    if action != "substitute" and (payload.item_name or payload.unit):
        raise HTTPException(422, "shopping_unexpected_item_details")
    if action != "return" and payload.related_event_id is not None:
        raise HTTPException(422, "shopping_invalid_return")
    receipt_alert = None
    created_item = False
    if action == "claim":
        entry.assignee_id = user.id
        entry.status = "claimed"
    elif action in ("release", "resume"):
        entry.out_of_stock = False
        entry.assignee_id = None
        entry.status = "partial" if entry.received_quantity else "open"
    elif action == "start":
        entry.status = "shopping"
    elif action in ("defer", "out_of_stock"):
        entry.out_of_stock = action == "out_of_stock"
        entry.assignee_id = None
        entry.status = "deferred"
    elif action == "store":
        event_store = entry.store = _store(payload.store)
    elif action == "substitute":
        name = (payload.item_name or "").strip()
        if not name:
            raise HTTPException(422, "shopping_name_required")
        if quantity is None:
            raise HTTPException(422, "shopping_invalid_quantity")
        entry.requested_quantity = quantity
        note = entry.item_name
        entry.item_name = name
        entry.unit = payload.unit.strip()
        entry.pack_size = 1
        entry.item_id = None
        entry.unlisted = True
    elif action == "sync_unit":
        if quantity is None:
            raise HTTPException(422, "shopping_invalid_quantity")
        entry.requested_quantity = quantity
        entry.unit = item.unit
        entry.pack_size = item.pack_size
    elif action == "purchase":
        if quantity is None or quantity > entry.requested_quantity - entry.received_quantity:
            raise HTTPException(422, "shopping_invalid_quantity")
        if expiry_date and item is not None and not item.track_batches:
            raise HTTPException(422, "shopping_expiry_requires_batch")
        if (amount is None) != (currency is None):
            raise HTTPException(422, "shopping_currency_required")
        if (amount is not None or payload.receipt_draft_id) and not _can_price(entry, item, user.id):
            raise HTTPException(403, "shopping_price_hidden")
        if payload.receipt_draft_id:
            draft = await _receipt_draft(session, payload.receipt_draft_id, user.id)
            receipt_id = draft.receipt_id
            taken = await session.scalar(select(ShoppingEntry.id).where(
                ShoppingEntry.pending_draft_id == payload.receipt_draft_id,
            ))
            if taken:
                raise HTTPException(409, "shopping_receipt_unavailable")
            entry.pending_draft_id = payload.receipt_draft_id
        if payload.store is not None:
            event_store = entry.store = _store(payload.store)
        entry.assignee_id = user.id
        entry.pending_quantity = quantity
        entry.pending_expiry_date = expiry_date
        entry.pending_price = amount
        entry.pending_currency = currency
        entry.status = "purchased"
    elif action == "undo_purchase":
        _clear_pending(entry)
        entry.status = "partial" if entry.received_quantity else "claimed"
    elif action == "receive":
        quantity = entry.pending_quantity
        expiry_date = entry.pending_expiry_date
        amount, currency = entry.pending_price, entry.pending_currency
        draft = await _receipt_draft(session, entry.pending_draft_id) if entry.pending_draft_id else None
        if item is None:
            item = Item(
                owner_id=entry.owner_id or user.id, household_id=entry.household_id,
                name=entry.item_name, unit=entry.unit, pack_size=entry.pack_size or 1,
                quantity=0, track_batches=expiry_date is not None,
            )
            session.add(item)
            await session.flush()
            entry.item_id = item.id
            entry.unlisted = False
            created_item = True
        if expiry_date and not item.track_batches:
            raise HTTPException(409, "shopping_batch_mode_changed")
        old_quantity = item.quantity
        movement = await inventory_service.adjust_locked(
            session, item, user.id, quantity, "shopping_receipt", expiry_date=expiry_date,
        )
        movement_id = movement.id
        if draft:
            draft.status = "accepted"
            draft.item_id = item.id
            draft.error_code = None
            if draft.owner_id == user.id:
                receipt_id = draft.receipt_id
        receipt_alert = low_stock_service.transition(item, old_quantity)
        entry.received_quantity += quantity
        _clear_pending(entry)
        entry.status = "received" if entry.received_quantity == entry.requested_quantity else "partial"
        if entry.status == "partial":
            entry.assignee_id = None
    elif action == "return":
        old_quantity = item.quantity if item else 0
        related_event = await _return_purchase(session, entry, item, user, payload)
        currency = related_event.currency
        event_store = related_event.store
        if item is not None and quantity:
            receipt_alert = low_stock_service.transition(item, old_quantity)
    elif action == "cancel":
        _clear_pending(entry)
        entry.out_of_stock = False
        entry.status = "cancelled"

    entry.version += 1
    session.add(ShoppingEvent(
        entry_id=entry.id, actor_id=user.id, actor_name=user.username, action=action,
        request_id=payload.request_id, signature=signature, quantity=quantity, expiry_date=expiry_date,
        amount=amount, currency=currency, store=event_store, note=note, unit=entry.unit,
        related_event_id=related_event.id if related_event else None, movement_id=movement_id, receipt_id=receipt_id,
    ))
    await session.commit()
    if receipt_alert is not None:
        await low_stock_service.deliver(session, receipt_alert)
    if action == "receive" and expiry_date and item is not None:
        await expiry_scan.check_item(session, item.id)
    if created_item:
        await webhooks_service.dispatch(session, item.owner_id, "item.created", {"id": str(item.id), "name": item.name})
    return await _read_entry(session, entry.id, user)


async def _budget_scope(session: AsyncSession, user: User, household_id: UUID | None, *, write: bool = False):
    if household_id and household_id not in await household_service.group_ids(session, user.id, write=write):
        raise HTTPException(404, "shopping_household_not_found")
    return ShoppingEntry.household_id == household_id if household_id else ShoppingEntry.owner_id == user.id


async def budget(
    session: AsyncSession, user: User, *, household_id: UUID | None, month: date,
    currency: str, read_only: bool,
) -> ShoppingBudgetRead:
    if month.day != 1 or month.year == 9999:
        raise HTTPException(422, "shopping_invalid_month")
    scope = await _budget_scope(session, user, household_id)
    budget_amount = await session.scalar(select(ShoppingBudget.amount).where(
        ShoppingBudget.scope_key == (household_id or user.id), ShoppingBudget.month == month,
        ShoppingBudget.currency == currency,
    ))
    end = date(month.year + (month.month == 12), (month.month % 12) + 1, 1)
    start_at = datetime.combine(month, time.min, TAIPEI).astimezone(UTC)
    end_at = datetime.combine(end, time.min, TAIPEI).astimezone(UTC)
    rows = await session.execute(
        select(ShoppingEntry, Item, ShoppingEvent).join(ShoppingEvent, ShoppingEvent.entry_id == ShoppingEntry.id)
        .outerjoin(Item, _scoped_item())
        .where(scope, ShoppingEvent.currency == currency, ShoppingEvent.amount.is_not(None),
               ShoppingEvent.action.in_(("receive", "return")),
               ShoppingEvent.created_at >= start_at, ShoppingEvent.created_at < end_at)
    )
    spent, refunds = Decimal(0), Decimal(0)
    excluded = False
    for entry, item, event in rows:
        if not _can_price(entry, item, user.id):
            excluded = True
        elif event.action == "receive":
            spent += event.amount
        else:
            refunds += event.amount
    return ShoppingBudgetRead(
        month=month, currency=currency, amount=budget_amount, spent=spent, refunds=refunds,
        excluded_prices=excluded, can_edit=not read_only and (
            household_id is None or household_id in await household_service.group_ids(session, user.id, write=True)
        ),
    )


async def set_budget(session: AsyncSession, user: User, body: ShoppingBudgetWrite) -> ShoppingBudgetRead:
    await _budget_scope(session, user, body.household_id, write=True)
    if body.month.day != 1 or body.month.year == 9999:
        raise HTTPException(422, "shopping_invalid_month")
    scope_key = body.household_id or user.id
    scope_model = Group if body.household_id else User
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(scope_model.__table__).where(scope_model.id == scope_key)
                              .values(updated_at=scope_model.updated_at))
    await session.scalar(select(scope_model.id).where(scope_model.id == scope_key).with_for_update())
    row = await session.scalar(select(ShoppingBudget).where(
        ShoppingBudget.scope_key == scope_key, ShoppingBudget.month == body.month,
        ShoppingBudget.currency == body.currency,
    ))
    if row is None:
        session.add(ShoppingBudget(
            scope_key=scope_key, owner_id=None if body.household_id else user.id,
            household_id=body.household_id, month=body.month, currency=body.currency, amount=body.amount,
        ))
    else:
        row.amount = body.amount
    await session.commit()
    return await budget(session, user, household_id=body.household_id, month=body.month,
                        currency=body.currency, read_only=False)


async def compare_prices(session: AsyncSession, user: User, item_id: UUID) -> list[ShoppingPriceRead]:
    item = await household_service.get_item(session, user.id, item_id)
    groups = await household_service.group_ids(session, user.id)
    if not household_service.can_read_cost(item, user.id):
        raise HTTPException(404, "shopping_price_not_found")
    if item.household_id is not None and item.household_id not in groups:
        raise HTTPException(404, "shopping_price_not_found")
    rows = await session.scalars(
        select(ShoppingEvent).join(ShoppingEntry, ShoppingEvent.entry_id == ShoppingEntry.id).join(Item, _scoped_item())
        .where(Item.id == item_id, _visible_entry(user.id, groups), ShoppingEvent.action == "receive",
               ShoppingEvent.amount.is_not(None), ShoppingEvent.unit == item.unit)
        .order_by(ShoppingEvent.created_at.desc()).limit(50)
    )
    return [ShoppingPriceRead(quantity=row.quantity, amount=row.amount, currency=row.currency,
                              unit=row.unit, store=row.store, bought_at=row.created_at) for row in rows]


async def frequent(
    session: AsyncSession, user: User, *, household_id: UUID | None, personal: bool,
) -> list[ShoppingFrequentRead]:
    groups = await household_service.group_ids(session, user.id)
    scope = await _budget_scope(session, user, household_id) if personal or household_id else _visible_entry(user.id, groups)
    receipts = func.count(ShoppingEvent.id)
    rows = await session.execute(
        select(Item.id, Item.name, Item.unit, Item.household_id, receipts).join(ShoppingEntry, _scoped_item())
        .join(ShoppingEvent, ShoppingEvent.entry_id == ShoppingEntry.id)
        .where(scope, ShoppingEvent.action == "receive")
        .group_by(Item.id, Item.name, Item.unit, Item.household_id).order_by(receipts.desc(), Item.name, Item.id).limit(12)
    )
    read_only = await is_read_only(session, user.id)
    write_groups = await household_service.group_ids(session, user.id, write=True)
    return [
        ShoppingFrequentRead(
            item_id=item_id, item_name=name, unit=unit, receipts=count,
            can_add=not read_only and (group is None or group in write_groups),
        )
        for item_id, name, unit, group, count in rows
    ]
