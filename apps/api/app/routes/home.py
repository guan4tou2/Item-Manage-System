from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.clock import today_taipei
from app.db.base import _utcnow
from app.db.session import get_db
from app.models.asset import AssetFile
from app.models.home import HomeRecord
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.list import List, ListEntry
from app.models.user import User
from app.services import food_service, inventory_service, low_stock_service
from app.services.household_service import can_read_cost, get_item, group_ids, visible_item
from app.services.visibility_service import is_read_only

router = APIRouter(prefix="/api/home", tags=["home"], route_class=WriterGuardRoute)
Db = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]
Kind = Literal["opened", "maintenance", "warranty", "away", "missing", "storage"]
StorageZone = Literal["ambient", "chilled", "frozen"]
report_router = APIRouter()



class Reminder(BaseModel):
    kind: Kind
    note: str = Field(default="", max_length=240)
    due_on: date
    opened_on: date | None = None
    interval_days: int | None = Field(default=None, ge=1, le=3650)
    batch_id: UUID | None = None
    opening_quantity: int | None = Field(default=None, ge=1, le=2_147_483_647)
    storage_zone: StorageZone | None = None
    assignee_id: UUID | None = None


class Record(Reminder):
    id: UUID
    item_id: UUID
    item_name: str
    created_at: datetime
    completed_at: datetime | None
    can_edit: bool
    can_use_supply: bool = False
    days_left: int
    remaining_quantity: int | None
    can_report: bool
    assignee_name: str | None
    last_user_name: str | None
    completion_note: str | None
    completed_by_name: str | None


@router.get("/records")
async def records(session: Db, user: Actor, item_id: UUID | None = None) -> list[Record]:
    stmt = (
        select(HomeRecord, Item, food_service.effective_opening_due())
        .join(Item, Item.id == HomeRecord.item_id)
        .outerjoin(ItemBatch, ItemBatch.id == HomeRecord.batch_id)
        .where(Item.is_deleted.is_(False), visible_item(user.id))
    )
    if item_id is not None:
        stmt = stmt.where(Item.id == item_id)
    else:
        stmt = stmt.where(HomeRecord.completed_at.is_(None))
    stmt = stmt.order_by(HomeRecord.completed_at.desc().nulls_first(), food_service.effective_opening_due(), HomeRecord.id)
    editable = await group_ids(session, user.id, write=True)
    readonly = await is_read_only(session, user.id)
    today = today_taipei()
    rows = (await session.execute(stmt)).all()
    people = {
        person for row, _, _ in rows
        for person in (row.assignee_id, row.last_user_id, row.completed_by)
        if person is not None
    }
    names = dict((await session.execute(select(User.id, User.username).where(User.id.in_(people)))).all()) if people else {}
    allowed_people = {item.id: await food_service.assignee_ids(session, item) for item in {
        item.id: item for row, item, _ in rows if row.assignee_id or row.last_user_id or row.completed_by
    }.values()}
    maintenance = {item.id for record, item, _ in rows if record.kind == "maintenance"
                   and not record.completed_at and item.owner_id == user.id}
    linked = {asset.item_id for asset in await session.scalars(select(AssetFile).where(
        AssetFile.owner_id == user.id, AssetFile.item_id.in_(maintenance)
    )) if asset.data.get("linked")} if maintenance and not readonly else set()
    return [
        Record.model_validate({
            **record.__dict__, "item_name": item.name, "due_on": due,
            "kind": "storage" if record.kind == "storage_history" else record.kind,
            "assignee_id": record.assignee_id if record.assignee_id in allowed_people.get(item.id, set()) else None,
            "can_use_supply": record.kind == "maintenance" and item.id in linked,
            "can_edit": not readonly and (item.owner_id == user.id or item.household_id in editable),
            "can_report": record.assignee_id == user.id and record.completed_at is None and record.kind != "opened",
            "assignee_name": names.get(record.assignee_id) if record.assignee_id in allowed_people.get(item.id, set()) else None,
            "last_user_name": names.get(record.last_user_id) if record.last_user_id in allowed_people.get(item.id, set()) else None,
            "completed_by_name": names.get(record.completed_by) if record.completed_by in allowed_people.get(item.id, set()) else None,
            "days_left": (due - today).days,
        })
        for record, item, due in rows
    ]


@router.post("/items/{item_id}", status_code=201)
async def add_record(item_id: UUID, body: Reminder, session: Db, user: Actor) -> UUID:
    item = await get_item(session, user.id, item_id, write=True, for_update=True)
    if body.kind in ("opened", "storage"):
        batch = await food_service.get_batch(session, item, body.batch_id)
    else:
        batch = None
        if body.batch_id is not None:
            raise HTTPException(422, "unexpected_batch")
    if body.kind == "opened":
        if not body.opened_on or body.opened_on > min(today_taipei(), body.due_on):
            raise HTTPException(422, "invalid_opening_date")
        quantity = body.opening_quantity or 1
        stock = batch.quantity if batch is not None else item.quantity
        opened = sum(
            row.remaining_quantity or 0 for row in await food_service.active_openings(session, [item.id])
            if row.batch_id == body.batch_id
        )
        if quantity > stock - opened:
            raise HTTPException(409, "out_of_stock")
    elif body.opened_on or body.opening_quantity is not None:
        raise HTTPException(422, "unexpected_opening_date")
    else:
        quantity = None
    if (body.kind == "storage") != (body.storage_zone is not None):
        raise HTTPException(422, "invalid_storage_zone")
    if body.kind != "maintenance" and body.interval_days:
        raise HTTPException(422, "not_recurring")
    if body.assignee_id is not None and (
        body.kind == "storage" or body.assignee_id not in await food_service.assignee_ids(session, item)
    ):
        raise HTTPException(422, "invalid_assignee")
    if body.kind in ("away", "missing"):
        active = select(HomeRecord.id).where(
            HomeRecord.item_id == item.id, HomeRecord.kind.in_(("away", "missing")),
            HomeRecord.completed_at.is_(None),
        )
        if await session.scalar(active):
            raise HTTPException(409, "already_away")
    last_user_id = None
    assignee_id = body.assignee_id
    if body.kind == "away":
        last_user_id = await session.scalar(
            select(InventoryMovement.actor_id).where(
                InventoryMovement.item_id == item.id, InventoryMovement.reason == "use",
                InventoryMovement.reversed_at.is_(None), InventoryMovement.actor_id.is_not(None),
                InventoryMovement.household_id.is_not_distinct_from(item.household_id),
            ).order_by(InventoryMovement.created_at.desc(), InventoryMovement.id.desc()).limit(1)
        ) or user.id
        if assignee_id is None and last_user_id in await food_service.assignee_ids(session, item):
            assignee_id = last_user_id
    row = HomeRecord(
        item_id=item.id, **body.model_dump(exclude={"opening_quantity", "assignee_id"}),
        opening_quantity=quantity, remaining_quantity=quantity, created_by=user.id,
        assignee_id=assignee_id, last_user_id=last_user_id,
    )
    if body.kind == "storage":
        row.completed_at = _utcnow()
        row.completed_by = user.id
        row.due_on = today_taipei()
    notice = None
    if assignee_id is not None and assignee_id != user.id:
        notice = (assignee_id, f"家庭提醒已指派給你：{item.name}", "請至家庭提醒查看與回報。", "/home")
        await food_service.stage_notice(session, *notice)
    session.add(row)
    await session.commit()
    if notice is not None:
        await food_service.deliver_notice(session, *notice)
    return row.id


class Assignee(BaseModel):
    id: UUID
    username: str


@router.get("/items/{item_id}/assignees")
async def assignees(item_id: UUID, session: Db, user: Actor) -> list[Assignee]:
    item = await get_item(session, user.id, item_id, write=True)
    ids = await food_service.assignee_ids(session, item)
    return [
        Assignee(id=row.id, username=row.username)
        for row in await session.scalars(select(User).where(User.id.in_(ids)).order_by(User.username))
    ]


async def finish_reminder(
    session: AsyncSession, item: Item, row: HomeRecord, actor_id: UUID, note: str | None = None,
) -> None:
    row.completed_at = _utcnow()
    row.completed_by = actor_id
    row.completion_note = note
    current_members = await food_service.assignee_ids(session, item)
    if row.interval_days:
        session.add(HomeRecord(
            item_id=item.id, kind=row.kind, note=row.note, interval_days=row.interval_days,
            due_on=today_taipei() + timedelta(days=row.interval_days), created_by=row.created_by,
            assignee_id=row.assignee_id if row.assignee_id in current_members else None,
        ))
    recipient = row.created_by if row.created_by in current_members else item.owner_id
    notice = None
    if recipient != actor_id:
        notice = (recipient, f"家庭提醒已回報：{item.name}", "請至物品頁查看回報。", f"/items/{item.id}")
        await food_service.stage_notice(session, *notice)
    await session.commit()
    if notice is not None:
        await food_service.deliver_notice(session, *notice)


class MaintenanceUse(BaseModel):
    supply_id: UUID
    amount: int = Field(ge=1, le=2_147_483_647)
    model_config = ConfigDict(extra="forbid")


@router.post("/maintenance/{record_id}/use", status_code=204)
async def use_supply(record_id: UUID, body: MaintenanceUse, session: Db, user: Actor) -> None:
    """Complete the owner's reminder and consume a linked part in the same transaction."""
    parent = await session.scalar(select(HomeRecord.item_id).where(
        HomeRecord.id == record_id, HomeRecord.kind == "maintenance"))
    if not parent or parent == body.supply_id:
        raise HTTPException(404, "maintenance_not_found")
    # Lock in a stable order even when two appliances link to each other.
    items = {i.id: i for i in await session.scalars(select(Item).where(
        Item.owner_id == user.id, Item.id.in_([parent, body.supply_id]), Item.is_deleted.is_(False)
    ).order_by(Item.id).with_for_update())}
    asset = await session.get(AssetFile, (parent, user.id))
    if len(items) != 2 or not asset or str(body.supply_id) not in asset.data.get("linked", []):
        raise HTTPException(404, "linked_supply_not_found")
    row = await session.scalar(select(HomeRecord).where(
        HomeRecord.id == record_id, HomeRecord.item_id == parent, HomeRecord.kind == "maintenance"
    ).with_for_update())
    if row is None:
        raise HTTPException(404, "maintenance_not_found")
    if row.completed_at:
        raise HTTPException(409, "already_resolved")
    supply = items[body.supply_id]
    before = supply.quantity
    movement = await inventory_service.adjust_locked(session, supply, user.id, -body.amount, "use")
    movement.request_id = record_id
    movement.request_payload = {"maintenance": str(record_id), "amount": body.amount}
    alert = low_stock_service.transition(supply, before)
    # Private part details stay out of shared reminder notes.
    await finish_reminder(session, items[parent], row, user.id)
    await low_stock_service.deliver(session, alert)


class CompletionReport(BaseModel):
    note: str = Field(default="", max_length=240)
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


@report_router.post("/records/{record_id}/report", status_code=204)
async def report_reminder(record_id: UUID, body: CompletionReport, session: Db, user: Actor) -> None:
    item_id = await session.scalar(select(HomeRecord.item_id).where(
        HomeRecord.id == record_id, HomeRecord.assignee_id == user.id,
    ))
    if item_id is None:
        raise HTTPException(404, "record_not_found")
    item = await get_item(session, user.id, item_id, for_update=True)
    row = await session.scalar(select(HomeRecord).where(
        HomeRecord.id == record_id, HomeRecord.assignee_id == user.id,
    ).with_for_update())
    if row is None or row.kind == "opened":
        raise HTTPException(404, "record_not_found")
    if row.completed_at is not None:
        return
    await finish_reminder(session, item, row, user.id, body.note)


router.include_router(report_router)


@router.post("/records/{record_id}/{action}", status_code=204)
async def resolve(
    record_id: UUID, action: Literal["complete", "later", "cancel"], session: Db, user: Actor,
) -> None:
    item_id = await session.scalar(select(HomeRecord.item_id).where(HomeRecord.id == record_id))
    if not item_id:
        raise HTTPException(404, "not found")
    item = await get_item(session, user.id, item_id, write=True, for_update=True)
    row = await session.scalar(select(HomeRecord).where(
        HomeRecord.id == record_id, HomeRecord.item_id == item_id,
    ).with_for_update())
    if not row or row.completed_at:
        raise HTTPException(409, "already_resolved")
    if action == "later":
        if row.kind not in ("away", "missing", "maintenance"):
            raise HTTPException(422, "fixed_date")
        if row.due_on == date.max:
            raise HTTPException(422, "invalid_date")
        row.due_on = max(today_taipei(), row.due_on) + timedelta(days=1)
        row.notified_on = None
    elif action == "cancel":
        await session.delete(row)
    elif row.kind == "opened" and row.remaining_quantity is not None:
        raise HTTPException(422, "consume_opened_stock")
    else:
        await finish_reminder(session, item, row, user.id)
        return
    await session.commit()


class ChecklistReview(BaseModel):
    item_id: UUID
    due_on: date
    interval_days: int = Field(ge=1, le=3650)


class Checklist(BaseModel):
    review: ChecklistReview | None = None
    model_config = ConfigDict(str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=120)
    entries: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(min_length=1, max_length=100)


@router.post("/checklists", status_code=201)
async def checklist(body: Checklist, session: Db, user: Actor) -> UUID:
    if body.review:
        item = await get_item(session, user.id, body.review.item_id, write=True, for_update=True)
        if item.owner_id != user.id or item.household_id is not None:
            # Checklist names are private. Keep the reminder private as well.
            raise HTTPException(422, "private_item_required")
        session.add(HomeRecord(
            item_id=item.id, created_by=user.id, kind="maintenance",
            interval_days=body.review.interval_days, due_on=body.review.due_on, note=body.title,
        ))
    row = List(
        owner_id=user.id, kind="generic", title=body.title,
        entries=[ListEntry(position=i, name=name) for i, name in enumerate(body.entries)],
    )
    session.add(row)
    await session.commit()
    return row.id


@router.post("/checklists/{list_id}/reset", status_code=204)
async def reset(list_id: UUID, session: Db, user: Actor) -> None:
    source = await session.scalar(select(List).where(
        List.id == list_id, List.owner_id == user.id,
    ).with_for_update())
    if not source:
        raise HTTPException(404, "not found")
    for row in await session.scalars(select(ListEntry).where(ListEntry.list_id == list_id).with_for_update()):
        row.is_done = False
    source.updated_at = _utcnow()
    await session.commit()


class FoodStock(BaseModel):
    item_id: UUID
    item_name: str
    unit: str
    batch_id: UUID | None
    opening_id: UUID | None
    quantity: int
    expiry: date | None
    storage_zone: StorageZone | None


async def food_stock(
    session: Db, items: list[Item],
) -> list[FoodStock]:
    if not items:
        return []
    storage = {}
    for row in await session.scalars(select(HomeRecord).where(
        HomeRecord.item_id.in_([item.id for item in items]), HomeRecord.kind == "storage",
    ).order_by(HomeRecord.created_at.desc(), HomeRecord.id.desc())):
        storage.setdefault((row.item_id, row.batch_id), row.storage_zone)
    parts = await food_service.stock_slices_for_items(session, items)
    return [
        FoodStock(
            item_id=item.id, item_name=item.name, unit=item.unit, batch_id=part.batch_id,
            opening_id=part.opening.id if part.opening else None, quantity=part.quantity,
            expiry=part.expiry, storage_zone=storage.get((item.id, part.batch_id)),
        )
        for item in items for part in sorted(parts[item.id], key=food_service.slice_order)
    ]


@router.get("/items/{item_id}/food")
async def item_food(item_id: UUID, session: Db, user: Actor) -> list[FoodStock]:
    item = await get_item(session, user.id, item_id)
    return await food_stock(session, [item])


class WasteLine(BaseModel):
    item_id: UUID
    item_name: str
    unit: str
    reason: Literal["expired", "damaged", "waste"]
    quantity: int
    cost: Decimal | None


class RecipeIngredient(BaseModel):
    id: UUID
    name: str


class Recipe(BaseModel):
    key: str
    items: list[RecipeIngredient]


class FoodOverview(BaseModel):
    today: date
    month: str
    priority: list[FoodStock]
    expired: list[FoodStock]
    waste: list[WasteLine]
    total_known_cost: Decimal | None
    recipes: list[Recipe]


@router.get("/food")
async def food_overview(session: Db, user: Actor, month: str | None = None) -> FoodOverview:
    from datetime import UTC, timezone

    today = today_taipei()
    month = month or today.strftime("%Y-%m")
    tw = timezone(timedelta(hours=8))
    try:
        month_start = date.fromisoformat(f"{month}-01")
        next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
        start = datetime.combine(month_start, datetime.min.time(), tw).astimezone(UTC)
        end = datetime.combine(next_month, datetime.min.time(), tw).astimezone(UTC)
    except (ValueError, OverflowError):
        raise HTTPException(422, "invalid_month") from None
    visible = (Item.is_deleted.is_(False), visible_item(user.id))
    items = list(await session.scalars(
        select(Item).where(*visible, Item.quantity > 0).order_by(Item.name, Item.id)
    ))
    stock = await food_stock(session, items)
    priority = sorted(
        (row for row in stock if row.expiry is not None and today <= row.expiry <= today + timedelta(days=7)),
        key=lambda row: (row.expiry, row.opening_id is None, row.item_name),
    )
    expired = sorted(
        (row for row in stock if row.expiry is not None and row.expiry < today),
        key=lambda row: (row.expiry, row.item_name),
    )
    rank: dict[UUID, date] = {}
    for part in stock:
        if part.expiry is None or part.expiry >= today:
            expiry = part.expiry or date.max
            rank[part.item_id] = min(expiry, rank.get(part.item_id, date.max))
    available = sorted((item for item in items if item.id in rank), key=lambda item: rank[item.id])
    stmt = (
        select(InventoryMovement, Item).join(Item, Item.id == InventoryMovement.item_id)
        .where(
            *visible, InventoryMovement.household_id.is_not_distinct_from(Item.household_id),
            InventoryMovement.created_at >= start, InventoryMovement.created_at < end,
            InventoryMovement.reversed_at.is_(None), InventoryMovement.delta < 0,
            InventoryMovement.reason.in_(("expired", "damaged", "waste")),
        ).order_by(Item.name, InventoryMovement.reason, Item.id)
    )
    by_reason: dict[tuple[UUID, str], WasteLine] = {}
    for movement, item in (await session.execute(stmt)).all():
        line = by_reason.setdefault((item.id, movement.reason), WasteLine(
            item_id=item.id, item_name=item.name, unit=item.unit, reason=movement.reason, quantity=0, cost=None,
        ))
        line.quantity -= movement.delta
        if can_read_cost(item, user.id) and movement.waste_cost is not None:
            line.cost = (line.cost or Decimal("0")) + movement.waste_cost
    waste = list(by_reason.values())
    known = [line.cost for line in waste if line.cost is not None]
    return FoodOverview(
        today=today, month=month, priority=priority[:20], expired=expired[:20],
        waste=waste, total_known_cost=sum(known, start=Decimal("0")) if known else None,
        recipes=[
            Recipe(key=key, items=[RecipeIngredient(id=item.id, name=item.name) for item in ingredients])
            for key, ingredients in food_service.recipe_matches(available).items()
        ],
    )
