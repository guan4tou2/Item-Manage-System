from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import _utcnow
from app.models.asset import AssetFile
from app.models.consolidate import ItemMerge
from app.models.customization import ItemCustomValue
from app.models.home import HomeRecord
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.shopping import ShoppingEntry
from app.models.stocktake import Stocktake, StocktakeItem
from app.models.transfer import ItemTransfer
from app.repositories.item_aliases_repository import name_key
from app.services import daily_use_service, item_history_service, loans_service, low_stock_service
from app.services.inventory_service import MAX_QUANTITY


def at_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def advance(item: Item) -> None:
    item.updated_at = max(_utcnow(), at_utc(item.updated_at) + timedelta(microseconds=1))


async def lock_owned(session: AsyncSession, owner_id: UUID, item_ids: set[UUID]) -> dict[UUID, Item]:
    criteria = (Item.owner_id == owner_id, Item.id.in_(item_ids))
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(Item.__table__).where(*criteria).values(updated_at=Item.updated_at))
    rows = {item.id: item for item in await session.scalars(
        select(Item).where(*criteria).order_by(Item.id).with_for_update().execution_options(populate_existing=True)
    )}
    if len(rows) != len(item_ids):
        raise HTTPException(404, "item_not_found")
    return rows


async def ensure_no_active_links(session: AsyncSession, item: Item) -> None:
    await loans_service.ensure_available(session, item.id, 0)
    if await session.scalar(select(or_(
        select(HomeRecord.id).where(HomeRecord.item_id == item.id, HomeRecord.completed_at.is_(None)).exists(),
        select(ShoppingEntry.id).where(
            ShoppingEntry.item_id == item.id, ShoppingEntry.status.not_in(("received", "cancelled")),
        ).exists(),
        select(StocktakeItem.item_id).join(Stocktake, Stocktake.id == StocktakeItem.stocktake_id).where(
            StocktakeItem.item_id == item.id, Stocktake.status == "open",
        ).exists(),
        select(ItemTransfer.id).where(ItemTransfer.item_id == item.id, ItemTransfer.status == "pending").exists(),
    ))):
        raise HTTPException(409, "active_connections")


def duplicate_reason(source: Item, target: Item) -> str | None:
    if source.barcode and target.barcode:
        return "barcode" if source.barcode == target.barcode else None
    if name_key(source.name) == name_key(target.name):
        return "name"
    return None


async def merge_blocker(session: AsyncSession, source: Item, target: Item) -> str | None:
    if source.household_id != target.household_id:
        return "different_household"
    if source.location_id != target.location_id or source.warehouse_id != target.warehouse_id:
        return "different_location"
    if source.track_batches or target.track_batches:
        return "tracked_batches"
    if source.barcode and source.barcode != target.barcode:
        return "keep_barcode"
    settings = ("unit", "pack_size", "measure_label", "measure_factor", "cost")
    if any(getattr(source, field) != getattr(target, field) for field in settings):
        return "different_settings"
    if source.quantity + target.quantity > MAX_QUANTITY:
        return "quantity_too_large"
    if await session.scalar(select(or_(
        select(Item.id).where(Item.merged_into_id == source.id).exists(),
        select(AssetFile.item_id).where(AssetFile.item_id == source.id).exists(),
        select(ItemCustomValue.item_id).where(ItemCustomValue.item_id == source.id).exists(),
    ))):
        return "linked_metadata"
    attachments = await session.scalars(select(AssetFile.data).where(AssetFile.owner_id == source.owner_id))
    if any(str(source.id) in (asset.get("linked") or []) for asset in attachments):
        return "linked_metadata"
    try:
        await ensure_no_active_links(session, source)
        await ensure_no_active_links(session, target)
    except HTTPException as exc:
        if exc.status_code != 409:
            raise
        return str(exc.detail)
    return None


def log_quantity(session: AsyncSession, item: Item, actor_id: UUID, previous: int, reason: str) -> None:
    item_history_service.record_quantity_change(
        session, item_id=item.id, user_id=actor_id, old_quantity=previous,
        new_quantity=item.quantity, reason=reason,
    )


async def merge(
    session: AsyncSession, actor_id: UUID, source_id: UUID, target_id: UUID, request_id: UUID,
) -> ItemMerge:
    if source_id == target_id:
        raise HTTPException(422, "same_item")
    items = await lock_owned(session, actor_id, {source_id, target_id})
    source, target = items[source_id], items[target_id]
    previous = await session.get(ItemMerge, request_id)
    if previous is not None:
        if previous.source_id != source_id or previous.target_id != target_id:
            raise HTTPException(409, "request_id_reused")
        return previous
    if source.is_deleted or target.is_deleted:
        raise HTTPException(404, "item_not_found")
    if not duplicate_reason(source, target):
        raise HTTPException(409, "not_duplicate")
    blocker = await merge_blocker(session, source, target)
    if blocker is not None:
        raise HTTPException(409, blocker)
    old_source, old_target = source.quantity, target.quantity
    target.quantity += source.quantity
    source.quantity = 0
    source.merged_into_id = target.id
    source.is_deleted = True
    await low_stock_service.dismiss_for_items(session, [source.id])
    advance(target)
    advance(source)
    event = ItemMerge(
        id=request_id, source_id=source.id, target_id=target.id, quantity=old_source,
        target_version=target.updated_at,
    )
    session.add(event)
    log_quantity(session, source, actor_id, old_source, f"merge-out:{event.id}")
    log_quantity(session, target, actor_id, old_target, f"merge-in:{event.id}")
    await session.commit()
    return event


async def undo_merge(session: AsyncSession, actor_id: UUID, target_id: UUID, merge_id: UUID) -> ItemMerge:
    source_id = await session.scalar(select(ItemMerge.source_id).where(
        ItemMerge.id == merge_id, ItemMerge.target_id == target_id,
    ))
    if source_id is None:
        raise HTTPException(404, "merge_not_found")
    items = await lock_owned(session, actor_id, {source_id, target_id})
    source, target = items[source_id], items[target_id]
    event = await session.get(ItemMerge, merge_id)
    if event is None or target.is_deleted:
        raise HTTPException(404, "merge_not_found")
    if event.reversed_at is not None:
        return event
    if source.merged_into_id != target_id or not source.is_deleted or source.quantity != 0:
        raise HTTPException(409, "merge_changed")
    if at_utc(event.target_version) != at_utc(target.updated_at):
        raise HTTPException(409, "merge_changed")
    if target.quantity < event.quantity or source.household_id != target.household_id:
        raise HTTPException(409, "merge_changed")
    await ensure_no_active_links(session, target)
    old_target = target.quantity
    target.quantity -= event.quantity
    source.quantity = event.quantity
    source.merged_into_id = None
    source.is_deleted = False
    advance(target)
    advance(source)
    event.reversed_at = _utcnow()
    log_quantity(session, source, actor_id, 0, f"merge-undo-in:{event.id}")
    log_quantity(session, target, actor_id, old_target, f"merge-undo-out:{event.id}")
    await session.commit()
    return event


async def configure_measure(
    session: AsyncSession, actor_id: UUID, item_id: UUID, label: str, factor: int, base_unit: str | None,
) -> Item:
    item = (await lock_owned(session, actor_id, {item_id}))[item_id]
    if item.is_deleted:
        raise HTTPException(404, "item_not_found")
    if base_unit is None and name_key(item.unit) == name_key(label):
        raise HTTPException(422, "measure_must_differ")
    if base_unit is not None:
        if not item.unit or name_key(item.unit) != name_key(label) or name_key(base_unit) == name_key(label) or item.measure_factor:
            raise HTTPException(409, "rescale_unit_conflict")
        if item.track_batches or await session.scalar(select(or_(
            select(ItemBatch.id).where(ItemBatch.item_id == item.id).exists(),
            select(Item.id).where(Item.merged_into_id == item.id).exists(),
        ))):
            raise HTTPException(409, "rescale_batch_or_merge")
        await ensure_no_active_links(session, item)
        if await session.scalar(select(select(InventoryMovement.id).where(InventoryMovement.item_id == item.id).exists())):
            raise HTTPException(409, "rescale_stock_history")
        fields = ("quantity", "min_quantity", "target_quantity", "pack_size")
        if any((getattr(item, field) or 0) * factor > MAX_QUANTITY for field in fields):
            raise HTTPException(422, "quantity_too_large")
        if item.cost is not None:
            cost = item.cost / factor
            if cost != cost.quantize(Decimal("0.01")):
                raise HTTPException(409, "rescale_cost_precision")
            item.cost = cost
        daily = await daily_use_service.rescale(session, item, factor)
        previous = item.quantity
        for field in fields:
            value = getattr(item, field)
            if value is not None:
                setattr(item, field, value * factor)
        old_unit = item.unit
        item.unit = base_unit
        log_quantity(session, item, actor_id, previous, f"measure:{old_unit}->{base_unit}; x{factor}")
        if daily is not None:
            await session.flush()
            daily.counted_at = _utcnow()
    item.measure_label = label
    item.measure_factor = factor
    advance(item)
    await session.commit()
    return item


def to_base_units(amount: Decimal, factor: int) -> int:
    units = amount * factor
    if units != units.to_integral_value() or units < 1:
        raise HTTPException(422, "portion_below_precision")
    if units > MAX_QUANTITY:
        raise HTTPException(422, "quantity_too_large")
    return int(units)
