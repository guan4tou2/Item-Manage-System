from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import today_taipei
from app.db.base import _utcnow
from app.models.favorite_audit_token import AuditLog
from app.models.handoff import Handoff
from app.models.home import HomeRecord
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.loan import ItemLoan
from app.models.shopping import ShoppingEntry, ShoppingEvent
from app.models.user import User
from app.models.welcome import WelcomeState
from app.schemas.welcome import ReturnActivity, ReturnSummary, ReturnTodos, WelcomeVisit
from app.services.household_service import group_ids, visible_item

RETURN_AFTER = timedelta(days=7)
TOUCH_EVERY = timedelta(minutes=15)
LOGIN_WINDOW = timedelta(hours=2)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def lock_account(session: AsyncSession, user_id: UUID) -> None:
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(User.__table__).where(User.id == user_id).values(updated_at=User.updated_at))
    await session.scalar(select(User.id).where(User.id == user_id).with_for_update())


async def touch(session: AsyncSession, user_id: UUID, *, now: datetime | None = None) -> WelcomeState:
    now = now or _utcnow()
    state = await session.get(WelcomeState, user_id, populate_existing=True)
    if state is not None and now - _aware(state.last_seen_at) < TOUCH_EVERY:
        return state

    await lock_account(session, user_id)
    state = await session.get(WelcomeState, user_id, populate_existing=True)
    if state is None:
        # An existing account can establish a baseline from historical successful
        # use. Ignore a just-created current login on the first rollout visit.
        old_activity = await session.scalar(select(func.max(AuditLog.created_at)).where(
            AuditLog.user_id == user_id,
            AuditLog.action.in_(("auth.login", "item.restored", "item.deleted", "backup.import")),
            AuditLog.created_at < now - LOGIN_WINDOW,
        ))
        state = WelcomeState(user_id=user_id, last_seen_at=old_activity or now)
        session.add(state)

    last_seen = _aware(state.last_seen_at)
    if now - last_seen >= RETURN_AFTER:
        state.pending_since = state.pending_since or last_seen
        state.pending_until = now
    state.last_seen_at = max(now, last_seen)
    await session.commit()
    return state


async def _activity(
    session: AsyncSession, actor_id: UUID, allowed_groups: set[UUID], since: datetime, until: datetime,
) -> list[ReturnActivity]:
    item_scope = (Item.is_deleted.is_(False), visible_item(actor_id))
    shopping_scope = or_(ShoppingEntry.owner_id == actor_id, ShoppingEntry.household_id.in_(allowed_groups))
    handoff_scope = or_(
        Handoff.household_id.in_(allowed_groups),
        and_(Handoff.household_id.is_(None), Handoff.item_owner_id == actor_id),
    )
    sources = (
        select(case((Item.created_at >= since, "item_created"), else_="item_updated"), Item.name, Item.id, Item.updated_at)
        .where(*item_scope, Item.updated_at >= since, Item.updated_at <= until)
        .order_by(Item.updated_at.desc(), Item.id).limit(6),
        select(InventoryMovement.reason, Item.name, Item.id, InventoryMovement.created_at)
        .join(Item, Item.id == InventoryMovement.item_id).where(
            *item_scope, InventoryMovement.household_id.is_not_distinct_from(Item.household_id),
            or_(InventoryMovement.household_id.in_(allowed_groups), Item.household_id.is_(None)),
            InventoryMovement.created_at >= since, InventoryMovement.created_at <= until,
        ).order_by(InventoryMovement.created_at.desc(), InventoryMovement.id).limit(6),
        select(ShoppingEvent.action, ShoppingEntry.item_name, ShoppingEntry.item_id, ShoppingEvent.created_at)
        .join(ShoppingEntry, ShoppingEntry.id == ShoppingEvent.entry_id)
        .where(shopping_scope, ShoppingEvent.action == "receive",
               ShoppingEvent.created_at >= since, ShoppingEvent.created_at <= until)
        .order_by(ShoppingEvent.created_at.desc(), ShoppingEvent.id).limit(6),
        select(Handoff.kind, Item.name, Item.id, Handoff.updated_at)
        .join(Item, Item.id == Handoff.item_id).where(
            *item_scope, handoff_scope, Handoff.household_id.is_not_distinct_from(Item.household_id),
            Handoff.updated_at >= since, Handoff.updated_at <= until,
        ).order_by(Handoff.updated_at.desc(), Handoff.id).limit(6),
    )
    rows: list[ReturnActivity] = []
    for query, fixed_type in zip(sources, (None, "stock_changed", "shopping_received", "handoff_updated"), strict=True):
        for kind, name, item_id, at in await session.execute(query):
            rows.append(ReturnActivity(
                type=fixed_type or kind, name=name,
                item_id=None if fixed_type == "shopping_received" else item_id, at=at,
            ))
    rows.sort(key=lambda row: row.at, reverse=True)
    # A stock movement often advances Item.updated_at as well. Present one
    # update per item and kind so repeated edits do not fill the whole summary.
    seen = set()
    result = []
    for row in rows:
        key = (row.type, row.item_id or row.name)
        if key not in seen:
            seen.add(key)
            result.append(row)
    return result[:8]


async def _todos(session: AsyncSession, user_id: UUID, groups: set[UUID], now: datetime) -> ReturnTodos:
    today = today_taipei(now)
    visible = (Item.is_deleted.is_(False), visible_item(user_id))
    shopping_scope = or_(ShoppingEntry.owner_id == user_id, ShoppingEntry.household_id.in_(groups))
    handoff_scope = or_(
        Handoff.household_id.in_(groups),
        and_(Handoff.household_id.is_(None), Handoff.item_owner_id == user_id),
    )
    low = select(func.count(Item.id)).where(*visible, Item.quantity < Item.min_quantity)
    expiring = select(func.count(func.distinct(Item.id))).join(ItemBatch, ItemBatch.item_id == Item.id).where(
        *visible, ItemBatch.is_depleted.is_(False), ItemBatch.quantity > 0,
        ItemBatch.expiry_date <= today + timedelta(days=7),
    )
    reminder = select(func.count(HomeRecord.id)).join(Item, Item.id == HomeRecord.item_id).where(
        *visible, HomeRecord.completed_at.is_(None), HomeRecord.kind != "storage", HomeRecord.due_on <= today,
    )
    shopping = select(func.count(ShoppingEntry.id)).where(
        shopping_scope, ShoppingEntry.status.not_in(("received", "cancelled", "deferred")),
    )
    handoffs = select(func.count(Handoff.id)).join(Item, Item.id == Handoff.item_id).where(
        *visible, handoff_scope, Handoff.household_id.is_not_distinct_from(Item.household_id),
        Handoff.status.in_(("open", "reported")),
        or_(Handoff.expires_at.is_(None), Handoff.expires_at > now),
        or_(Handoff.assignee_id.is_(None), Handoff.assignee_id == user_id, Handoff.created_by == user_id),
    )
    loans = select(func.count(ItemLoan.id)).join(Item, Item.id == ItemLoan.item_id).where(
        *visible, ItemLoan.returned_at.is_(None), ItemLoan.expected_return < today,
    )
    counts = (await session.execute(select(
        low.scalar_subquery(), expiring.scalar_subquery(), reminder.scalar_subquery(), shopping.scalar_subquery(),
        handoffs.scalar_subquery(), loans.scalar_subquery(),
    ))).one()
    return ReturnTodos(
        low_stock=counts[0], food_expiring=counts[1], reminders_due=counts[2], shopping_open=counts[3],
        handoffs_open=counts[4], loans_overdue=counts[5],
    )


async def visit(session: AsyncSession, user_id: UUID) -> WelcomeVisit:
    now = _utcnow()
    state = await touch(session, user_id, now=now)
    first = False
    if state.first_dashboard_at is None:
        marked = await session.execute(update(WelcomeState).where(
            WelcomeState.user_id == user_id, WelcomeState.first_dashboard_at.is_(None),
        ).values(first_dashboard_at=now))
        first = bool(marked.rowcount)
        await session.commit()
    if state.pending_since is None or state.pending_until is None:
        return WelcomeVisit(status="first" if first else "recent", summary=None)
    since, until = _aware(state.pending_since), _aware(state.pending_until)
    groups = await group_ids(session, user_id)
    return WelcomeVisit(status="returning", summary=ReturnSummary(
        since=since, until=until, activity=await _activity(session, user_id, groups, since, until),
        todos=await _todos(session, user_id, groups, now),
    ))


async def dismiss(session: AsyncSession, user_id: UUID, until: datetime) -> None:
    # A stale mobile page cannot acknowledge a later summary.
    await session.execute(update(WelcomeState).where(
        WelcomeState.user_id == user_id, WelcomeState.pending_until == until,
    ).values(pending_since=None, pending_until=None))
    await session.commit()
