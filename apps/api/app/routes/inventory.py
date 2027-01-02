from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.base import _utcnow
from app.db.session import get_db
from app.models.inventory import InventoryMovement as Movement
from app.models.item import Item
from app.models.user import User
from app.routes.living import stock_details
from app.services import daily_use_service, expiry_scan, household_service, inventory_service, low_stock_service

#: 首頁「常取用」：這段期間內至少記錄過幾次取用、最多列幾件
FREQUENT_DAYS = 60
FREQUENT_MIN_TIMES = 3
FREQUENT_LIMIT = 5

router = APIRouter(prefix="/api/inventory", tags=["inventory"], route_class=WriterGuardRoute)


class Adjustment(BaseModel):
    request_id: UUID
    reason: Literal["use", "restock", "expired", "damaged", "waste", "correction", "correction_remove", "fill"]
    amount: int = Field(1, ge=1, le=inventory_service.MAX_QUANTITY)
    measure: Literal["unit", "pack"] = "unit"
    expiry_date: date | None = None
    #: 一人一罐：替誰開新的一罐（`DailyUseRead.people[].id`）
    daily_use_person_id: UUID | None = None
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_expiry(self) -> Adjustment:
        if self.expiry_date is not None and self.reason not in ("fill", "restock"):
            raise ValueError("expiry date is only valid for restocking")
        if self.daily_use_person_id is not None and (self.reason, self.amount, self.measure) != ("use", 1, "unit"):
            raise ValueError("opening a bottle for someone uses exactly one unit")
        return self


class AdjustmentResult(BaseModel):
    id: UUID
    quantity: int
    delta: int
    model_config = ConfigDict(from_attributes=True)


class ActivityResult(BaseModel):
    id: UUID
    item_id: UUID
    item_name: str
    actor_name: str | None
    reason: str
    delta: int
    created_at: datetime
    reversed_at: datetime | None


class Insight(BaseModel):
    item_id: UUID
    item_name: str
    unit: str
    consumed: int
    expired: int
    damaged: int
    estimated_days_left: float | None


class FrequentUse(BaseModel):
    item_id: UUID
    item_name: str
    unit: str
    location: str
    #: 扣掉借出與預留後，現在能用的量
    available: int
    #: 最常一次用多少；不會超過現有的量（全部用完時仍是平常的量）
    amount: int


@router.post("/items/{item_id}/adjust", response_model=AdjustmentResult)
async def adjust(
    item_id: UUID, body: Adjustment,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> AdjustmentResult:
    item = await household_service.get_item(session, user.id, item_id, write=True, for_update=True)
    request_payload = body.model_dump(mode="json", exclude={"request_id"})
    if body.daily_use_person_id is None:
        del request_payload["daily_use_person_id"]  # 與加入這個欄位之前的紀錄相同，重送時才對得上
    previous = await session.scalar(select(Movement).where(
        Movement.item_id == item.id, Movement.actor_id == user.id, Movement.request_id == body.request_id,
    ))
    if previous is not None:
        if previous.request_payload != request_payload or previous.household_id != item.household_id:
            raise HTTPException(409, "request_id_reused")
        return AdjustmentResult.model_validate(previous)
    if body.reason == "fill":
        if item.target_quantity is None:
            raise HTTPException(422, "target_quantity_required")
        delta = max(0, item.target_quantity - item.quantity)
    else:
        amount = body.amount * (item.pack_size if body.measure == "pack" else 1)
        delta = -amount if body.reason in ("use", "expired", "damaged", "waste", "correction_remove") else amount
    if body.daily_use_person_id is not None:
        await daily_use_service.check_can_open(session, item, body.daily_use_person_id)
    old_quantity = item.quantity
    movement = await inventory_service.adjust_locked(
        session, item, user.id, delta, body.reason, expiry_date=body.expiry_date,
        daily_use_person_id=body.daily_use_person_id,
    )
    movement.request_id = body.request_id
    movement.request_payload = request_payload
    result = AdjustmentResult.model_validate(movement)
    alert = low_stock_service.transition(item, old_quantity)
    await session.commit()
    await low_stock_service.deliver(session, alert)
    if body.expiry_date is not None:
        await expiry_scan.check_item(session, item.id)
    return result


@router.post("/items/{item_id}/undo/{movement_id}", response_model=AdjustmentResult)
async def undo(
    item_id: UUID, movement_id: UUID,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> AdjustmentResult:
    item = await household_service.get_item(session, user.id, item_id, write=True, for_update=True)
    old_quantity = item.quantity
    movement, created = await inventory_service.undo_locked(session, item, user.id, movement_id)
    result = AdjustmentResult.model_validate(movement)
    if created:
        alert = low_stock_service.transition(item, old_quantity)
        await session.commit()
        await low_stock_service.deliver(session, alert)
    return result


@router.get("/activity", response_model=list[ActivityResult])
async def activity(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> list[ActivityResult]:
    stmt = (
        select(Movement, Item.name, User.username)
        .join(Item, Item.id == Movement.item_id)
        .outerjoin(User, User.id == Movement.actor_id)
        .where(
            Item.is_deleted.is_(False), Movement.household_id == Item.household_id,
            Movement.household_id.in_(household_service.group_id_query(user.id)),
        )
        .order_by(Movement.created_at.desc(), Movement.id.desc()).limit(20)
    )
    return [
        ActivityResult(
            id=movement.id, item_id=movement.item_id, item_name=item_name,
            actor_name=username, reason=movement.reason, delta=movement.delta,
            created_at=movement.created_at.replace(tzinfo=movement.created_at.tzinfo or UTC),
            reversed_at=movement.reversed_at,
        )
        for movement, item_name, username in (await session.execute(stmt)).all()
    ]


@router.get("/insights", response_model=list[Insight])
async def insights(
    item_id: UUID | None = None,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> list[Insight]:
    window_days = 30
    if item_id is not None:
        await household_service.get_item(session, user.id, item_id)
    reasons = ("use", "expired", "damaged")
    totals = [func.sum(case((Movement.reason == reason, -Movement.delta), else_=0)) for reason in reasons]
    stmt = (
        select(Item.id, Item.name, Item.unit, Item.quantity, *totals)
        .join(Movement, Movement.item_id == Item.id)
        .where(
            household_service.visible_item(user.id), Item.is_deleted.is_(False),
            Movement.reversed_at.is_(None), Movement.delta < 0, Movement.reason.in_(reasons),
            Movement.household_id.is_not_distinct_from(Item.household_id),
            Movement.created_at >= _utcnow() - timedelta(days=window_days),
        )
        .group_by(Item.id, Item.name, Item.unit, Item.quantity)
        .order_by(sum(totals).desc(), Item.id).limit(10)
    )
    if item_id is not None:
        stmt = stmt.where(Item.id == item_id)
    return [
        Insight(
            item_id=id_, item_name=name, unit=unit, consumed=used, expired=expired, damaged=damaged,
            estimated_days_left=round(quantity * window_days / used, 1) if used else None,
        )
        for id_, name, unit, quantity, used, expired, damaged in (await session.execute(stmt)).all()
    ]


@router.get("/frequent", response_model=list[FrequentUse])
async def frequent(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> list[FrequentUse]:
    """家裡最近常取用、而且這個人可以記錄的物品，給首頁一鍵取用。"""
    usage = (await session.execute(
        select(Item.id, -Movement.delta, func.count(), func.max(Movement.created_at))
        .join(Movement, Movement.item_id == Item.id)
        .where(
            household_service.visible_item(user.id, write=True), Item.is_deleted.is_(False),
            Movement.reason == "use", Movement.reversed_at.is_(None),
            Movement.household_id.is_not_distinct_from(Item.household_id),
            Movement.created_at >= _utcnow() - timedelta(days=FREQUENT_DAYS),
        )
        .group_by(Item.id, Movement.delta)
    )).all()
    times: dict[UUID, int] = {}
    latest: dict[UUID, datetime] = {}
    usual: dict[UUID, tuple[int, datetime, int]] = {}
    for item_id, amount, count, last in usage:
        times[item_id] = times.get(item_id, 0) + count
        latest[item_id] = max(latest.get(item_id, last), last)
        usual[item_id] = max(usual.get(item_id, (0, last, 0)), (count, last, amount))
    chosen = sorted(
        (id_ for id_, count in times.items() if count >= FREQUENT_MIN_TIMES),
        key=lambda id_: (times[id_], latest[id_]), reverse=True,
    )[:FREQUENT_LIMIT]
    # 依名稱排列：按下去次數就會變，若照次數排，下一次按的位置會換成別的物品
    items = list(await session.scalars(select(Item).where(Item.id.in_(chosen)).order_by(Item.name, Item.id)))
    stock = await stock_details(session, items)
    return [
        FrequentUse(
            item_id=item.id, item_name=item.name, unit=item.unit,
            location=stock[item.id].location, available=stock[item.id].available,
            amount=min(usual[item.id][2], stock[item.id].available or usual[item.id][2]),
        )
        for item in items
    ]


class StockLocation(BaseModel):
    location_id: int | None
    location_name: str | None
    quantity: int
    item_ids: list[UUID]


class StockLocations(BaseModel):
    total: int
    unit: str
    current_location_id: int | None
    can_relocate: bool
    positions: list[StockLocation]


class Relocation(BaseModel):
    request_id: UUID
    location_id: int = Field(gt=0, le=2_147_483_647)
    amount: int = Field(ge=1, le=inventory_service.MAX_QUANTITY)
    model_config = ConfigDict(extra="forbid")


class RelocationResult(BaseModel):
    source_quantity: int
    destination_quantity: int
    destination_id: UUID


@router.get("/items/{item_id}/locations", response_model=StockLocations)
async def stock_locations(
    item_id: UUID,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> StockLocations:
    from app.models.location import Location
    from app.services.items_service import paths_for_items

    item = await household_service.get_item(session, user.id, item_id)
    identity = (Item.barcode == item.barcode, Item.unit == item.unit) if item.barcode else (Item.id == item.id,)
    stmt = (
        select(Item, Location.name)
        .outerjoin(Location, Location.id == Item.location_id)
        .where(household_service.visible_item(user.id), Item.is_deleted.is_(False), *identity)
        .order_by(Location.name, Item.location_id, Item.id)
    )
    rows = (await session.execute(stmt)).all()
    paths = await paths_for_items(session, [entry for entry, _ in rows])
    positions: dict[int | None, StockLocation] = {}
    for entry, location_name in rows:
        position = positions.setdefault(
            entry.location_id,
            StockLocation(
                location_id=entry.location_id, location_name=paths.get(entry.location_id, location_name),
                quantity=0, item_ids=[],
            ),
        )
        position.quantity += entry.quantity
        position.item_ids.append(entry.id)
    return StockLocations(
        total=sum(position.quantity for position in positions.values()), unit=item.unit,
        current_location_id=item.location_id,
        can_relocate=bool(item.barcode and item.owner_id == user.id and item.household_id is None and not item.track_batches),
        positions=list(positions.values()),
    )


@router.post("/items/{item_id}/relocate", response_model=RelocationResult)
async def relocate(
    item_id: UUID, body: Relocation,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
) -> RelocationResult:
    result, alert = await inventory_service.relocate_private(
        session, user.id, item_id, location_id=body.location_id, amount=body.amount,
        request_id=body.request_id,
    )
    await session.commit()
    await low_stock_service.deliver(session, alert)
    return RelocationResult.model_validate(result)
