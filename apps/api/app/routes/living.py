from datetime import datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.base import _utcnow
from app.db.session import get_db
from app.models.asset import AssetFile
from app.models.group import Group, GroupMember
from app.models.image import Image
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.item_history import ItemVersion
from app.models.list import List, ListEntry
from app.models.loan import ItemLoan
from app.models.location import Location
from app.models.user import User
from app.models.warehouse import Warehouse
from app.repositories import items_repository
from app.schemas.living import AssetData, FileUpdate
from app.services import household_service, item_history_service, items_service

router = APIRouter(prefix="/api/living", tags=["living"], route_class=WriterGuardRoute)
Db = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post("/attachments", status_code=201)
async def upload_document(file: UploadFile, session: Db, user: Actor) -> UUID:
    from app.services.images_service import upload
    image = await upload(session, user.id, file, document=True)
    return image.id


class FileRead(FileUpdate):
    photo: UUID | None
    place: int | None
    last_move: datetime | None
    last_used: datetime | None
    last_user: str | None


@router.get("/assets/{item_id}")
async def get_asset(item_id: UUID, session: Db, user: Actor) -> FileRead:
    item = await items_repository.get_owned(session, user.id, item_id)
    if item is None:
        raise HTTPException(404, "item_not_found")
    row = await session.get(AssetFile, (item.id, user.id))
    data = AssetData.model_validate(row.data) if row else AssetData()
    loc = await session.get(Location, item.location_id) if item.location_id else None
    if data.location_id != item.location_id:
        data.pin = None
    movement = (await session.execute(select(InventoryMovement.created_at, User.username)
        .outerjoin(User, User.id == InventoryMovement.actor_id)
        .where(InventoryMovement.item_id == item_id, InventoryMovement.reason == "use",
               InventoryMovement.reversed_at.is_(None))
        .order_by(InventoryMovement.created_at.desc()).limit(1))).first()
    versions = await session.execute(select(ItemVersion.created_at, ItemVersion.snapshot)
        .where(ItemVersion.item_id == item_id, ItemVersion.user_id == user.id)
        .order_by(ItemVersion.created_at.desc()))
    last_move = next((at for at, state in versions if "location_id" in state
                      and state["location_id"] != item.location_id), None)
    return FileRead(
        data=data, version=row.version if row else 0, place=item.location_id,
        photo=loc.floor_plan_image_id if loc and loc.owner_id == user.id else None,
        last_used=movement[0] if movement else None, last_user=movement[1] if movement else None,
        last_move=last_move,
    )


@router.put("/assets/{item_id}", status_code=204)
async def update_asset(item_id: UUID, body: FileUpdate, session: Db, user: Actor) -> None:
    item = await items_repository.get_owned(session, user.id, item_id, for_update=True)
    if item is None:
        raise HTTPException(404, "item_not_found")
    row = await session.get(AssetFile, (item.id, user.id))
    if body.version != (row.version if row else 0):
        raise HTTPException(409, "changed")
    data = body.data
    if data.pin:
        if item.location_id is None or data.location_id != item.location_id:
            raise HTTPException(409, "location_changed")
        if any(not 0 <= axis <= 1 for axis in data.pin):
            raise HTTPException(422, "invalid_pin")
    files = {doc.image_id for doc in data.files}
    if files and set(await session.scalars(select(Image.id).where(
        Image.owner_id == user.id, Image.id.in_(files)
    ))) != files:
        raise HTTPException(422, "invalid_image")
    links = set(data.linked)
    if item_id in links or (links and set(await session.scalars(select(Item.id).where(
        Item.id.in_(links), Item.owner_id == user.id, Item.is_deleted.is_(False)
    ))) != links):
        raise HTTPException(422, "invalid_supply")
    if row is None:
        row = AssetFile(item_id=item.id, owner_id=user.id)
        session.add(row)
    row.version = body.version + 1
    row.data = data.model_dump(mode="json")
    await session.commit()


class Result(BaseModel):
    kind: Literal["item", "place", "list", "group", "member", "warehouse"]
    id: str
    name: str
    quantity: int | None = None
    unit: str = ""
    context: str = ""
    available: int | None = None
    image_id: UUID | None = None


class Availability(BaseModel):
    total: int
    on_loan: int
    reserved: int
    available: int
    location: str


async def stock_details(session: Db, items: list[Item]) -> dict[UUID, Availability]:
    from app.services.handoff_service import reserved_quantities
    if not items:
        return {}
    ids = [item.id for item in items]
    paths = await items_service.paths_for_items(session, items)
    loans = dict((await session.execute(select(
        ItemLoan.item_id, func.sum(ItemLoan.quantity - ItemLoan.returned_quantity)
    ).where(ItemLoan.item_id.in_(ids), ItemLoan.returned_at.is_(None)).group_by(ItemLoan.item_id))).all())
    held = await reserved_quantities(session, ids)
    return {item.id: Availability(
        total=item.quantity, on_loan=loans.get(item.id, 0), reserved=held.get(item.id, 0),
        available=max(0, item.quantity - loans.get(item.id, 0) - held.get(item.id, 0)),
        location=paths.get(item.location_id, "") if item.location_id is not None else "",
    ) for item in items}


@router.get("/availability/{item_id}")
async def availability(item_id: UUID, session: Db, user: Actor) -> Availability:
    item = await household_service.get_item(session, user.id, item_id)
    return (await stock_details(session, [item]))[item_id]


@router.get("/search")
async def search(q: Annotated[str, Query(min_length=1, max_length=200)], session: Db, user: Actor) -> list[Result]:
    q = q.strip().lower()
    if not q:
        return []
    def matches(col):
        return func.lower(col).contains(q, autoescape=True)
    from app.repositories.item_aliases_repository import alias_match
    hits = []
    items = list(await session.scalars(select(Item).where(
        household_service.visible_item(user.id), Item.is_deleted.is_(False),
        or_(matches(Item.name), matches(Item.barcode), matches(Item.description), alias_match(q)),
    ).order_by(Item.name, Item.id).limit(20)))
    stock = await stock_details(session, items)
    for item in items:
        hits.append(Result(kind="item", id=str(item.id), name=item.name, quantity=item.quantity, unit=item.unit,
                           image_id=item.image_id, context=stock[item.id].location, available=stock[item.id].available))
    for model, kind in ((Location, "place"), (Warehouse, "warehouse")):
        for entry in await session.scalars(select(model).where(
            model.owner_id == user.id, matches(model.name)
        ).order_by(model.name).limit(10)):
            hits.append(Result(kind=kind, id=str(entry.id), name=entry.name))
    lists = await session.scalars(select(List).where(List.owner_id == user.id, or_(
        matches(List.title), List.id.in_(select(ListEntry.list_id).where(matches(ListEntry.name)))
    )).order_by(List.title).limit(10))
    hits.extend(Result(kind="list", id=str(lst.id), name=lst.title) for lst in lists)
    scopes = await household_service.group_ids(session, user.id)
    for group in await session.scalars(select(Group).where(Group.id.in_(scopes), matches(Group.name)).limit(10)):
        hits.append(Result(kind="group", id=str(group.id), name=group.name))
    members = await session.execute(select(User.username, Group.id, Group.name)
        .select_from(GroupMember).join(User, User.id == GroupMember.user_id)
        .join(Group, Group.id == GroupMember.group_id)
        .where(Group.id.in_(scopes), household_service.active_membership(), matches(User.username)).limit(10))
    hits.extend(Result(kind="member", id=str(group), name=name, context=label) for name, group, label in members)
    return hits


class Action(BaseModel):
    item_id: UUID
    name: str
    at: datetime
    movement: UUID | None = None
    delta: int | None = None
    kind: Literal["undo", "idle", "trash", "low"]


@router.get("/review")
async def review(session: Db, user: Actor, days: int = Query(90, ge=7, le=3650)) -> list[Action]:
    actions = []
    own = (Item.owner_id == user.id, Item.is_deleted.is_(False))
    moves = await session.execute(select(InventoryMovement, Item.name)
        .join(Item, Item.id == InventoryMovement.item_id).where(
            InventoryMovement.actor_id == user.id, InventoryMovement.reversed_at.is_(None),
            InventoryMovement.request_id.is_not(None), InventoryMovement.reason.in_(
                ("use", "restock", "fill", "expired", "damaged", "waste", "correction", "correction_remove")),
            InventoryMovement.household_id.is_not_distinct_from(Item.household_id),
            household_service.visible_item(user.id, write=True), Item.is_deleted.is_(False),
        ).order_by(InventoryMovement.created_at.desc()).limit(15))
    for move, name in moves:
        actions.append(Action(kind="undo", item_id=move.item_id, name=name, at=move.created_at,
                              delta=move.delta, movement=move.id))
    for kind, criteria in (
        ("trash", (Item.owner_id == user.id, Item.is_deleted.is_(True))),
        ("idle", (*own, Item.quantity > 0, Item.updated_at < _utcnow() - timedelta(days=days))),
        ("low", (*own, Item.quantity < Item.min_quantity)),
    ):
        order = Item.updated_at.asc() if kind == "idle" else Item.updated_at.desc()
        for item in await session.scalars(select(Item).where(*criteria).order_by(order).limit(20)):
            actions.append(Action(kind=kind, item_id=item.id, name=item.name, at=item.updated_at))
    return actions


class Unpack(BaseModel):
    destination: int | None


@router.post("/unpack/{location_id}")
async def unpack(location_id: int, body: Unpack, session: Db, user: Actor) -> int:
    ids = {location_id}
    if body.destination is not None:
        ids.add(body.destination)
    if body.destination == location_id:
        raise HTTPException(422, "same_destination")
    places = await session.scalars(select(Location.id).where(
        Location.owner_id == user.id, Location.id.in_(ids)).order_by(Location.id).with_for_update())
    if set(places) != ids:
        raise HTTPException(404, "location_not_found")
    items = list(await session.scalars(select(Item).where(
        Item.location_id == location_id, Item.owner_id == user.id, Item.is_deleted.is_(False)
    ).order_by(Item.id).with_for_update()))
    for item in items:
        item_history_service.record_version(session, item_id=item.id, user_id=user.id,
                                            snapshot={"location_id": location_id})
        item.location_id = body.destination
    await session.commit()
    return len(items)
