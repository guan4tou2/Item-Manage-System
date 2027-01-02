from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import today_taipei
from app.db.base import _utcnow
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.repositories import batches_repository
from app.services import batches_service, food_service, item_history_service, loans_service, low_stock_service

MAX_QUANTITY = 2_147_483_647


def _check_delta(item: Item, delta: int) -> None:
    quantity = item.quantity + delta
    if quantity < 0:
        raise HTTPException(409, "insufficient_quantity")
    if quantity > MAX_QUANTITY:
        raise HTTPException(422, "quantity_too_large")
    if delta == 0:
        raise HTTPException(409, "quantity_unchanged")


async def _record(
    session: AsyncSession, item: Item, actor_id: UUID, delta: int, reason: str,
    batch_deltas: dict[str, int], *, reversal_of: UUID | None = None,
    openings: dict[str, int] | None = None, waste_cost: Decimal | None = None,
    daily_use_person_id: UUID | None = None,
) -> InventoryMovement:
    old_quantity = item.quantity
    item.quantity += delta
    item_history_service.record_quantity_change(
        session, item_id=item.id, user_id=actor_id, old_quantity=old_quantity,
        new_quantity=item.quantity, reason=f"inventory:{reason}",
        daily_use_person_id=daily_use_person_id,
    )
    movement = InventoryMovement(
        item_id=item.id, actor_id=actor_id, household_id=item.household_id,
        reason=reason, delta=delta, quantity=item.quantity, tracked=item.track_batches,
        batches=batch_deltas, reversal_of=reversal_of, openings=openings or {}, waste_cost=waste_cost,
    )
    session.add(movement)
    await low_stock_service.stage_transition(session, item, old_quantity)
    await session.flush()
    return movement


async def adjust_locked(
    session: AsyncSession, item: Item, actor_id: UUID, delta: int, reason: str,
    *, expiry_date: date | None = None, daily_use_person_id: UUID | None = None,
) -> InventoryMovement:
    """Apply a base-unit adjustment while holding the item write lock."""
    _check_delta(item, delta)
    if expiry_date is not None and (not item.track_batches or delta < 0):
        raise HTTPException(422, "expiry_requires_restock_batch")
    if delta < 0:
        await loans_service.ensure_available(session, item.id, item.quantity + delta)
    batch_deltas: dict[str, int] = {}
    opening_changes: dict[str, int] = {}
    waste_cost = None
    if item.track_batches and delta > 0:
        batch = ItemBatch(
            item_id=item.id, quantity=delta, expiry_date=expiry_date,
            received_at=today_taipei(),
        )
        session.add(batch)
        await session.flush()
        batch_deltas[str(batch.id)] = delta
    elif item.track_batches:
        split = await batches_service._consume_fefo_locked(
            session, item_id=item.id, quantity=-delta, opening_changes=opening_changes,
        )
        if split is None:
            raise HTTPException(409, "insufficient_quantity")
        batch_deltas = {str(batch_id): -quantity for batch_id, quantity in split}
        if reason in ("expired", "damaged", "waste"):
            prices = []
            for batch_id, quantity in split:
                batch = await batches_repository.get(session, item.id, batch_id)
                price = batch.unit_cost if batch is not None and batch.unit_cost is not None else item.cost
                if price is not None:
                    prices.append(price * quantity)
            waste_cost = sum(prices, start=Decimal("0")) if len(prices) == len(split) else None
    elif delta < 0:
        if reason != "relocate_out":
            opening_changes = await food_service.consume_openings(
                session, item.id, None, -delta, stock_before=item.quantity,
            )
        if reason in ("expired", "damaged", "waste") and item.cost is not None:
            waste_cost = item.cost * -delta
    return await _record(
        session, item, actor_id, delta, reason, batch_deltas, openings=opening_changes, waste_cost=waste_cost,
        daily_use_person_id=daily_use_person_id,
    )


async def undo_locked(
    session: AsyncSession, item: Item, actor_id: UUID, movement_id: UUID
) -> tuple[InventoryMovement, bool]:
    original = await session.scalar(select(InventoryMovement).where(
        InventoryMovement.id == movement_id, InventoryMovement.item_id == item.id,
        InventoryMovement.actor_id == actor_id, InventoryMovement.request_id.is_not(None),
        InventoryMovement.reversal_of.is_(None), InventoryMovement.reason != "relocate_out",
    ))
    if original is None or original.household_id != item.household_id:
        raise HTTPException(404, "movement_not_found")
    if original.reversed_at is not None:
        existing = await session.scalar(select(InventoryMovement).where(
            InventoryMovement.reversal_of == original.id,
        ))
        if existing is None:
            raise HTTPException(409, "movement_already_reversed")
        return existing, False
    if item.track_batches != original.tracked:
        raise HTTPException(409, "batch_tracking_changed")
    _check_delta(item, -original.delta)
    if original.delta > 0:
        await loans_service.ensure_available(session, item.id, item.quantity - original.delta)
        if not item.track_batches:
            await food_service.consume_openings(
                session, item.id, None, original.delta, stock_before=item.quantity,
            )
    else:
        await food_service.restore_openings(session, item.id, original.openings)
    for batch_id, delta in original.batches.items():
        if delta > 0:
            batch = await batches_repository.get(session, item.id, UUID(batch_id))
            if batch is not None:
                await food_service.consume_openings(
                    session, item.id, batch.id, delta, stock_before=batch.quantity, expiry=batch.expiry_date,
                )
            ok = await batches_repository.decrement_guarded(
                session, item_id=item.id, batch_id=UUID(batch_id), quantity=delta,
            )
            if not ok:
                raise HTTPException(409, "restocked_batch_changed")
        else:
            batch = await batches_repository.get(session, item.id, UUID(batch_id))
            if batch is None:
                raise HTTPException(409, "original_batch_missing")
            batch.quantity -= delta
            batch.is_depleted = False
    original.reversed_at = _utcnow()
    return await _record(
        session, item, actor_id, -original.delta, "undo",
        {batch_id: -delta for batch_id, delta in original.batches.items()},
        reversal_of=original.id,
    ), True


async def relocate_private(
    session: AsyncSession, actor_id: UUID, item_id: UUID,
    *, location_id: int, amount: int, request_id: UUID,
) -> tuple[dict, low_stock_service.LowStockAlert | None]:
    from sqlalchemy import update

    from app.models.user import User
    from app.repositories import items_repository, locations_repository

    # Different source rows can target the same destination. Lock the owner
    # before any item locks to serialize those splits without lock cycles.
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(update(User.__table__).where(User.id == actor_id).values(id=User.id))
    else:
        await session.scalar(select(User.id).where(User.id == actor_id).with_for_update(key_share=True))
    source = await items_repository.get_owned(session, actor_id, item_id, for_update=True)
    if source is None or source.household_id is not None:
        raise HTTPException(404, "item_not_found")
    payload = {"location_id": location_id, "amount": amount}
    previous = await session.scalar(select(InventoryMovement).where(
        InventoryMovement.item_id == item_id, InventoryMovement.actor_id == actor_id,
        InventoryMovement.request_id == request_id,
    ))
    if previous is not None:
        previous_payload = previous.request_payload or {}
        if previous.reason != "relocate_out" or previous_payload.get("input") != payload:
            raise HTTPException(409, "request_id_reused")
        return previous_payload["result"], None
    if source.track_batches or not source.barcode:
        raise HTTPException(409, "relocation_not_supported")
    if source.location_id == location_id:
        raise HTTPException(422, "same_location")
    _check_delta(source, -amount)
    opened = sum(row.remaining_quantity or 0 for row in await food_service.active_openings(session, [source.id]))
    if amount > source.quantity - opened:
        raise HTTPException(409, "relocation_requires_unopened")
    location = await locations_repository.get_visible(session, actor_id, location_id)
    if location is None:
        raise HTTPException(404, "location_not_found")

    matches = list(await session.scalars(
        select(Item).where(
            Item.owner_id == actor_id, Item.is_deleted.is_(False), Item.household_id.is_(None),
            Item.barcode == source.barcode, Item.unit == source.unit, Item.location_id == location_id,
        )
        .order_by(Item.id)
        .with_for_update().execution_options(populate_existing=True),
    ))
    if matches:
        if len(matches) != 1 or matches[0].track_batches or any(
            getattr(matches[0], field) != getattr(source, field) for field in ("pack_size", "measure_label", "measure_factor")
        ):
            raise HTTPException(409, "destination_stock_conflict")
        destination = matches[0]
    else:
        destination = Item(
            owner_id=actor_id, barcode=source.barcode, unit=source.unit, pack_size=source.pack_size,
            name=source.name, description=source.description, category_id=source.category_id,
            location_id=location_id, quantity=0, cost=source.cost, tags=list(source.tags),
            hide_cost=source.hide_cost, hide_notes=source.hide_notes,
            measure_label=source.measure_label, measure_factor=source.measure_factor,
        )
        session.add(destination)
        await session.flush()
    old_quantity = source.quantity
    outgoing = await adjust_locked(session, source, actor_id, -amount, "relocate_out")
    await adjust_locked(session, destination, actor_id, amount, "relocate_in")
    result = {
        "source_quantity": source.quantity, "destination_quantity": destination.quantity,
        "destination_id": str(destination.id),
    }
    outgoing.request_id = request_id
    outgoing.request_payload = {"input": payload, "result": result}
    return result, low_stock_service.transition(source, old_quantity)


async def return_shopping_locked(
    session: AsyncSession, item: Item, actor_id: UUID, quantity: int, received_batches: dict[str, int],
) -> InventoryMovement:
    """Remove units from the actual purchase batch, if that batch still has them."""
    _check_delta(item, -quantity)
    batch_deltas = {}
    if item.track_batches:
        if len(received_batches) != 1:
            raise HTTPException(409, "shopping_return_stock_changed")
        batch_id = UUID(next(iter(received_batches)))
        batch = await batches_repository.get(session, item.id, batch_id)
        if batch is None or not await batches_repository.decrement_guarded(
            session, item_id=item.id, batch_id=batch_id, quantity=quantity,
        ):
            raise HTTPException(409, "shopping_return_stock_changed")
        batch_deltas = {str(batch_id): -quantity}
        opening_changes = await food_service.consume_openings(
            session, item.id, batch_id, quantity, stock_before=batch.quantity, expiry=batch.expiry_date,
        )
    else:
        opening_changes = await food_service.consume_openings(session, item.id, None, quantity, stock_before=item.quantity)
    return await _record(
        session, item, actor_id, -quantity, "shopping_return", batch_deltas, openings=opening_changes,
    )
