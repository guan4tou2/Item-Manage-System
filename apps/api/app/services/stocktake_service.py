from __future__ import annotations
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.db.base import _utcnow
from app.models.group import Group, GroupMember
from app.models.item import Item
from app.models.location import Location
from app.models.stocktake import Stocktake, StocktakeItem
from app.repositories import items_repository, locations_repository
from app.schemas.stocktake import (
    StocktakeAssignment,
    StocktakeCreate,
    StocktakeDetail,
    StocktakeItemRead,
    StocktakeItemScan,
    StocktakeRead,
    StocktakePartition,
)
from app.services import batches_service, food_service, household_service, item_history_service, loans_service, low_stock_service


def _access(user_id: UUID, *, write: bool = False):
    return or_(
        and_(Stocktake.household_id.is_(None), Stocktake.owner_id == user_id),
        Stocktake.household_id.in_(household_service.group_id_query(user_id, write=write)),
    )


async def _can_manage(session: AsyncSession, st: Stocktake, user_id: UUID) -> bool:
    if st.household_id is None:
        return st.owner_id == user_id
    if st.owner_id == user_id:
        return st.household_id in await household_service.group_ids(session, user_id, write=True)
    manager = await session.scalar(select(Group.id).where(
        Group.id == st.household_id,
        or_(Group.owner_id == user_id, Group.id.in_(select(GroupMember.group_id).where(
            GroupMember.user_id == user_id, GroupMember.role == "admin", household_service.active_membership(),
        ))),
    ))
    return manager is not None


def _items_for(st: Stocktake):
    scope = Item.owner_id == st.owner_id if st.household_id is None else Item.household_id == st.household_id
    return and_(Item.is_deleted.is_(False), scope)


async def _summary(session: AsyncSession, st: Stocktake, user_id: UUID) -> StocktakeRead:
    stmt = select(
        func.count(StocktakeItem.id),
        func.count(StocktakeItem.id).filter(StocktakeItem.expected_quantity != StocktakeItem.actual_quantity),
    ).join(Item, Item.id == StocktakeItem.item_id).where(
        StocktakeItem.stocktake_id == st.id, _items_for(st) if st.household_id else True,
    )
    item_count, discrepancy_count = (await session.execute(stmt)).one()
    return StocktakeRead(
        id=st.id, name=st.name, status=st.status, household_id=st.household_id,
        can_manage=await _can_manage(session, st, user_id),
        started_at=st.started_at, completed_at=st.completed_at,
        item_count=item_count, discrepancy_count=discrepancy_count,
    )


async def list_stocktakes(session: AsyncSession, owner_id: UUID) -> list[StocktakeRead]:
    rows = (await session.execute(
        select(Stocktake).where(_access(owner_id)).order_by(Stocktake.started_at.desc())
    )).scalars().all()
    return [await _summary(session, row, owner_id) for row in rows]


async def create_stocktake(
    session: AsyncSession, owner_id: UUID, body: StocktakeCreate
) -> StocktakeRead:
    if body.household_id and body.household_id not in await household_service.group_ids(session, owner_id, write=True):
        raise HTTPException(404, "household not found")
    st = Stocktake(owner_id=owner_id, name=body.name, household_id=body.household_id)
    session.add(st)
    await session.commit()
    await session.refresh(st)
    return await _summary(session, st, owner_id)


async def _get_stocktake(
    session: AsyncSession, owner_id: UUID, stocktake_id: UUID, *, for_update: bool = False, write: bool = False
) -> Stocktake:
    criteria = (Stocktake.id == stocktake_id, _access(owner_id, write=write))
    stmt = select(Stocktake).where(*criteria)
    if for_update:
        if session.get_bind().dialect.name == "sqlite":
            # SQLite needs a write to serialize scan/complete/cancel before checking status.
            await session.execute(
                update(Stocktake.__table__).where(*criteria).values(status=Stocktake.status)
            )
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    st = (await session.execute(stmt)).scalar_one_or_none()
    if st is None:
        raise HTTPException(status_code=404, detail="stocktake not found")
    return st


async def get_stocktake_detail(
    session: AsyncSession, owner_id: UUID, stocktake_id: UUID
) -> StocktakeDetail:
    st = await _get_stocktake(session, owner_id, stocktake_id)
    items = (await session.execute(
        select(StocktakeItem).join(Item, Item.id == StocktakeItem.item_id).where(
            StocktakeItem.stocktake_id == st.id, _items_for(st) if st.household_id else True,
        )
        .order_by(StocktakeItem.scanned_at.desc())
    )).scalars().all()
    summary = await _summary(session, st, owner_id)
    return StocktakeDetail(
        **summary.model_dump(),
        items=[StocktakeItemRead.model_validate(i) for i in items],
        partitions=await _partitions(session, st),
    )


async def _partitions(session: AsyncSession, st: Stocktake) -> list[StocktakePartition]:
    if st.household_id is None:
        return []
    stmt = select(Item.location_id, Location.name, func.count(StocktakeItem.id), func.count(Item.id)).outerjoin(
        Location, Location.id == Item.location_id,
    ).outerjoin(StocktakeItem, and_(
        StocktakeItem.item_id == Item.id, StocktakeItem.stocktake_id == st.id,
    )).where(_items_for(st)).group_by(Item.location_id, Location.name).order_by(Location.name, Item.location_id)
    rows = (await session.execute(stmt)).all()
    # 葉節點名稱在不同房間會重複（「冷藏室」「抽屜」）；分工清單顯示完整路徑。
    paths = await locations_repository.paths_for_ids(session, [row[0] for row in rows])
    partitions = [
        StocktakePartition(
            location_id=location, location_name=paths.get(location, name),
            assignee_id=st.assignments.get(str(location)), counted=counted, total=total,
        )
        for location, name, counted, total in rows
    ]
    return sorted(partitions, key=lambda part: (part.location_name is None, part.location_name or ""))


async def assign_partition(
    session: AsyncSession, user_id: UUID, stocktake_id: UUID, body: StocktakeAssignment,
) -> StocktakeDetail:
    st = await _get_stocktake(session, user_id, stocktake_id, for_update=True, write=True)
    if st.household_id is None or not await _can_manage(session, st, user_id):
        raise HTTPException(404, "stocktake not found")
    if st.status != "open":
        raise HTTPException(409, "stocktake is not open")
    location_exists = await session.scalar(select(Item.id).where(
        _items_for(st), Item.location_id == body.location_id,
    ).limit(1))
    if location_exists is None:
        raise HTTPException(404, "stocktake location not found")
    assignments = dict(st.assignments)
    key = str(body.location_id)
    if body.assignee_id is None:
        assignments.pop(key, None)
    else:
        if st.household_id not in await household_service.group_ids(session, body.assignee_id, write=True):
            raise HTTPException(404, "household member not found")
        assignments[key] = str(body.assignee_id)
    st.assignments = assignments
    await session.commit()
    return await get_stocktake_detail(session, user_id, stocktake_id)


def _utc(value: datetime | None) -> datetime | None:
    # SQLite drops timezone info on read. All stored timestamps use UTC.
    return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC) if value is not None else None


async def scan_item(
    session: AsyncSession, owner_id: UUID, stocktake_id: UUID, body: StocktakeItemScan
) -> StocktakeItemRead:
    st = await _get_stocktake(session, owner_id, stocktake_id, for_update=True, write=True)
    if st.status != "open":
        raise HTTPException(status_code=409, detail="stocktake is not open")
    if st.household_id is None:
        item = await items_repository.get_owned(session, owner_id, body.item_id, for_update=True)
    else:
        item = await household_service.get_item(session, owner_id, body.item_id, write=True, for_update=True)
        if item.household_id != st.household_id:
            raise HTTPException(404, "item not found")
        assignee = st.assignments.get(str(item.location_id))
        if assignee is not None and assignee != str(owner_id):
            raise HTTPException(403, "stocktake partition assigned")
    if item is None:
        raise HTTPException(status_code=404, detail="item not found")

    recorded_at = _utcnow()
    offline = st.household_id is None and body.expected_quantity is not None
    captured_at = _utc(body.counted_at)
    if not offline:
        counted_at, count_source = recorded_at, "online"
    elif captured_at is not None and _utc(st.started_at) <= captured_at <= recorded_at:
        counted_at, count_source = captured_at, "offline"
    else:
        counted_at, count_source = None, "recorded"

    # upsert stocktake_item
    existing = (await session.execute(
        select(StocktakeItem).where(
            StocktakeItem.stocktake_id == st.id,
            StocktakeItem.item_id == body.item_id,
        )
    )).scalar_one_or_none()
    if st.household_id is not None and _utc(existing.scanned_at if existing else None) != _utc(body.base_scanned_at):
        raise HTTPException(409, detail={
            "code": "stocktake_scan_changed", "item_id": str(item.id),
            "current_quantity": item.quantity,
            "current_count": existing.actual_quantity if existing else None,
        })
    if body.expected_quantity is not None:
        if (existing is not None and existing.expected_quantity == body.expected_quantity
                and existing.actual_quantity == body.actual_quantity and existing.note == body.note
                and (captured_at is None or _utc(existing.counted_at) == counted_at)):
            # Replayed after the response was lost: no second write or changed baseline.
            return StocktakeItemRead.model_validate(existing)
        if _utc(existing.scanned_at if existing else None) != _utc(body.base_scanned_at):
            raise HTTPException(status_code=409, detail={
                "code": "stocktake_scan_changed", "item_id": str(item.id),
                "current_quantity": item.quantity,
                "current_count": existing.actual_quantity if existing else None,
            })
        if item.quantity != body.expected_quantity or (
            body.base_updated_at is not None and _utc(item.updated_at) != _utc(body.base_updated_at)
        ):
            raise HTTPException(status_code=409, detail={
                "code": "stocktake_baseline_changed", "item_id": str(item.id),
                "current_quantity": item.quantity,
            })
    if existing:
        existing.expected_quantity = item.quantity
        existing.actual_quantity = body.actual_quantity
        existing.note = body.note
        existing.counted_by_id = owner_id
        existing.scanned_at = recorded_at
        existing.counted_at = counted_at
        existing.count_source = count_source
        row = existing
    else:
        row = StocktakeItem(
            stocktake_id=st.id,
            item_id=body.item_id,
            expected_quantity=item.quantity,
            actual_quantity=body.actual_quantity,
            counted_by_id=owner_id,
            note=body.note,
            scanned_at=recorded_at,
            counted_at=counted_at,
            count_source=count_source,
        )
        session.add(row)
    await session.commit()
    await session.refresh(row)
    return StocktakeItemRead.model_validate(row)


async def complete_stocktake(
    session: AsyncSession, owner_id: UUID, stocktake_id: UUID
) -> StocktakeDetail:
    st = await _get_stocktake(session, owner_id, stocktake_id, for_update=True, write=True)
    if not await _can_manage(session, st, owner_id):
        raise HTTPException(404, "stocktake not found")
    if st.status != "open":
        raise HTTPException(status_code=409, detail="stocktake already resolved")
    try:
        alerts = await _apply_discrepancies(session, st, owner_id)
        st.status = "completed"
        st.completed_at = _utcnow()
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    for alert in alerts:
        await low_stock_service.deliver(session, alert)
    return await get_stocktake_detail(session, owner_id, stocktake_id)


async def _apply_discrepancies(
    session: AsyncSession, st: Stocktake, actor_id: UUID
) -> list[low_stock_service.LowStockAlert]:
    rows = (await session.execute(
        select(StocktakeItem).join(Item, Item.id == StocktakeItem.item_id).where(
            _items_for(st) if st.household_id else True,
            StocktakeItem.stocktake_id == st.id,
            StocktakeItem.expected_quantity != StocktakeItem.actual_quantity,
        ).order_by(StocktakeItem.item_id)
    )).scalars().all()
    if not rows:
        return []
    items = {}
    # Preserve lock order across chunks and stay below database bind limits for large counts.
    for offset in range(0, len(rows), 500):
        item_ids = [row.item_id for row in rows[offset:offset + 500]]
        stmt = select(Item).where(
            _items_for(st), Item.id.in_(item_ids),
        ).order_by(Item.id).with_for_update().execution_options(populate_existing=True)
        items.update((item.id, item) for item in await session.scalars(stmt))

    # Check after locking: an overlapping count could finish while we waited.
    other_scan = aliased(StocktakeItem)
    recounted = set(await session.scalars(
        select(StocktakeItem.item_id)
        .join(other_scan, other_scan.item_id == StocktakeItem.item_id)
        .join(Stocktake, Stocktake.id == other_scan.stocktake_id)
        .where(
            StocktakeItem.stocktake_id == st.id,
            other_scan.expected_quantity != other_scan.actual_quantity,
            Stocktake.status == "completed",
            Stocktake.completed_at >= StocktakeItem.scanned_at,
        ).distinct()
    ))
    alerts = []
    for row in rows:
        item = items.get(row.item_id)
        if item is None:
            if st.household_id:
                continue
            raise HTTPException(status_code=409, detail={
                "code": "stocktake_item_unavailable", "item_id": str(row.item_id),
            })
        if row.item_id in recounted:
            raise HTTPException(status_code=409, detail={
                "code": "stocktake_recount_required", "item_id": str(row.item_id),
            })
        old_quantity = item.quantity
        delta = row.actual_quantity - row.expected_quantity
        new_quantity = old_quantity + delta
        if new_quantity < 0:
            raise HTTPException(status_code=409, detail={
                "code": "stocktake_insufficient_quantity", "item_id": str(row.item_id),
            })
        if delta < 0:
            await loans_service.ensure_available(session, item.id, new_quantity)
        if item.track_batches:
            alert = await batches_service.apply_stocktake_delta(session, item, st.id, delta)
        else:
            if delta < 0:
                await food_service.consume_openings(session, item.id, None, -delta, stock_before=old_quantity)
            item.quantity = new_quantity
            item_history_service.record_quantity_change(
                session,
                item_id=item.id,
                user_id=actor_id,
                old_quantity=old_quantity,
                new_quantity=new_quantity,
                reason=f"stocktake:{st.name}",
            )
            alert = await low_stock_service.stage_transition(session, item, old_quantity)
        if alert is not None:
            alerts.append(alert)
    return alerts


async def cancel_stocktake(
    session: AsyncSession, owner_id: UUID, stocktake_id: UUID
) -> StocktakeRead:
    st = await _get_stocktake(session, owner_id, stocktake_id, for_update=True, write=True)
    if not await _can_manage(session, st, owner_id):
        raise HTTPException(404, "stocktake not found")
    if st.status != "open":
        raise HTTPException(status_code=409, detail="stocktake already resolved")
    st.status = "cancelled"
    st.completed_at = _utcnow()
    await session.commit()
    await session.refresh(st)
    return await _summary(session, st, owner_id)
