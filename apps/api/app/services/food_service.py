from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import _utcnow
from app.models.group import Group, GroupMember
from app.models.home import HomeRecord
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.services.household_service import active_membership


@dataclass(frozen=True)
class StockSlice:
    batch_id: UUID | None
    opening: HomeRecord | None
    quantity: int
    expiry: date | None


def effective_opening_due():
    return case(
        (ItemBatch.expiry_date < HomeRecord.due_on, ItemBatch.expiry_date),
        else_=HomeRecord.due_on,
    )


def slices_for_batch(
    batch_id: UUID | None, quantity: int, expiry: date | None,
    openings: list[HomeRecord],
) -> list[StockSlice]:
    slices = []
    available = quantity
    for row in sorted(openings, key=lambda r: (r.due_on, r.created_at, r.id)):
        reserved = min(available, row.remaining_quantity or 0)
        if reserved <= 0:
            continue
        slices.append(StockSlice(batch_id, row, reserved, min(expiry, row.due_on) if expiry else row.due_on))
        available -= reserved
    if available:
        slices.append(StockSlice(batch_id, None, available, expiry))
    return slices


def slice_order(row: StockSlice) -> tuple[date, bool]:
    return (row.expiry or date.max, row.opening is None)


async def active_openings(
    session: AsyncSession, item_ids: list[UUID],
) -> list[HomeRecord]:
    if not item_ids:
        return []
    return list(await session.scalars(select(HomeRecord).where(
        HomeRecord.item_id.in_(item_ids), HomeRecord.kind == "opened",
        HomeRecord.completed_at.is_(None), HomeRecord.remaining_quantity > 0,
    )))


def depletion_plan(slices: list[StockSlice], amount: int) -> list[tuple[StockSlice, int]]:
    plan = []
    for part in sorted(slices, key=slice_order):
        if amount <= 0:
            break
        taken = min(part.quantity, amount)
        plan.append((part, taken))
        amount -= taken
    return plan


def consume_parts(plan: list[tuple[StockSlice, int]]) -> dict[str, int]:
    changes = {}
    for part, taken in plan:
        row = part.opening
        if row is None:
            continue
        row.remaining_quantity = (row.remaining_quantity or 0) - taken
        if row.remaining_quantity == 0:
            row.completed_at = _utcnow()
        changes[str(row.id)] = taken
    return changes


async def consume_openings(
    session: AsyncSession, item_id: UUID, batch_id: UUID | None, quantity: int,
    *, stock_before: int | None = None, expiry: date | None = None,
) -> dict[str, int]:
    if quantity <= 0:
        return {}
    rows = [r for r in await active_openings(session, [item_id]) if r.batch_id == batch_id]
    if not rows:
        return {}
    if stock_before is None:
        stock_before = sum(r.remaining_quantity or 0 for r in rows)
    return consume_parts(depletion_plan(slices_for_batch(batch_id, stock_before, expiry, rows), quantity))


async def restore_openings(session: AsyncSession, item_id: UUID, changes: dict[str, int]) -> None:
    if not changes:
        return
    rows = {str(row.id): row for row in await session.scalars(select(HomeRecord).where(
        HomeRecord.item_id == item_id, HomeRecord.kind == "opened",
        HomeRecord.id.in_([UUID(key) for key in changes]),
    ))}
    for row_id, added in changes.items():
        row = rows.get(row_id)
        if row is None or row.remaining_quantity is None or row.opening_quantity is None:
            raise HTTPException(409, "opening_changed")
        if row.completed_at is not None and (row.completed_by or row.remaining_quantity):
            raise HTTPException(409, "opening_changed")
        if row.remaining_quantity + added > row.opening_quantity:
            raise HTTPException(409, "opening_changed")
        row.remaining_quantity += added
        row.completed_at = None


async def assignee_ids(session: AsyncSession, item: Item) -> set[UUID]:
    if item.household_id is None:
        return {item.owner_id}
    owner = select(Group.owner_id).where(Group.id == item.household_id)
    members = select(GroupMember.user_id).where(GroupMember.group_id == item.household_id, active_membership())
    return {item.owner_id, *(await session.scalars(owner.union(members)))}


async def get_batch(session: AsyncSession, item: Item, batch_id: UUID | None) -> ItemBatch | None:
    if batch_id is None:
        if item.track_batches:
            raise HTTPException(422, "batch_required")
        return None
    if not item.track_batches:
        raise HTTPException(422, "unexpected_batch")
    row = await session.scalar(select(ItemBatch).where(
        ItemBatch.item_id == item.id, ItemBatch.id == batch_id, ItemBatch.is_depleted.is_(False),
    ))
    if row is None:
        raise HTTPException(404, "batch_not_found")
    return row


async def stage_notice(
    session: AsyncSession, recipient_id: UUID, title: str, body: str, link: str,
) -> None:
    from app.models.notification import Notification
    from app.services.notification_prefs import is_enabled

    if await is_enabled(session, recipient_id, type="expiring_soon", channel="in_app"):
        session.add(Notification(
            user_id=recipient_id, type="expiring_soon", title=title, body=body, link=link,
        ))


async def deliver_notice(
    session: AsyncSession, recipient_id: UUID, title: str, body: str, link: str,
) -> None:
    import logging

    from app.services.external_notifications import deliver_all

    try:
        await deliver_all(
            session, user_id=recipient_id, type="expiring_soon", title=title, body=body, link=link,
        )
    except Exception:
        logging.getLogger(__name__).warning("home notice delivery failed", exc_info=True)


async def stock_slices_for_items(
    session: AsyncSession, items: list[Item],
) -> dict[UUID, list[StockSlice]]:
    if not items:
        return {}
    batches_by_item: dict[UUID, list[ItemBatch]] = {}
    ids = [item.id for item in items]
    for batch in await session.scalars(select(ItemBatch).where(
        ItemBatch.item_id.in_(ids), ItemBatch.is_depleted.is_(False), ItemBatch.quantity > 0,
    )):
        batches_by_item.setdefault(batch.item_id, []).append(batch)
    openings: dict[tuple[UUID, UUID | None], list[HomeRecord]] = {}
    for opening in await active_openings(session, ids):
        openings.setdefault((opening.item_id, opening.batch_id), []).append(opening)
    return {
        item.id: (
            [
                part for batch in batches_by_item.get(item.id, [])
                for part in slices_for_batch(batch.id, batch.quantity, batch.expiry_date, openings.get((item.id, batch.id), []))
            ]
            if item.track_batches else slices_for_batch(None, item.quantity, None, openings.get((item.id, None), []))
        )
        for item in items
    }


RECIPE_RULES = {
    "tomato_eggs": (("番茄", "蕃茄", "tomato"), ("雞蛋", "鷄蛋", "蛋", "eggs", "egg")),
    "tofu_mushrooms": (("豆腐", "tofu"), ("菇", "mushroom")),
    "egg_rice": (("米飯", "白飯", "rice"), ("雞蛋", "鷄蛋", "蛋", "eggs", "egg")),
    "banana_yogurt": (("香蕉", "banana"), ("優格", "優酪乳", "yogurt", "yoghurt")),
    "oats_milk": (("燕麥", "oat"), ("牛奶", "milk")),
    "chicken_cabbage": (("雞肉", "雞胸", "雞腿", "chicken"), ("高麗菜", "甘藍", "cabbage")),
}


def recipe_matches(available: list[Item]) -> dict[str, list[Item]]:
    matches = {}
    for recipe, ingredients in RECIPE_RULES.items():
        selected: list[Item] = []
        for aliases in ingredients:
            chosen = next((
                item for item in available if item not in selected
                and any(
                    alias == item.name.casefold().strip() if alias in ("蛋", "egg")
                    else alias in item.name.casefold()
                    for alias in aliases
                )
            ), None)
            if chosen is None:
                break
            selected.append(chosen)
        if len(selected) == len(ingredients):
            matches[recipe] = selected
    return matches



async def archive_batch_records(session: AsyncSession, item_id: UUID, batch_id: UUID | None = None) -> None:
    batch_filter = HomeRecord.batch_id.is_not(None) if batch_id is None else HomeRecord.batch_id == batch_id
    await session.execute(update(HomeRecord).where(
        HomeRecord.item_id == item_id, batch_filter,
    ).values(
        batch_id=None,
        kind=case((HomeRecord.kind == "storage", "storage_history"), else_=HomeRecord.kind),
    ))
