from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.readonly import WriterGuardRoute
from app.db.session import get_db
from app.models.consolidate import ItemAlias, ItemMerge
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.user import User
from app.repositories.item_aliases_repository import name_key
from app.schemas.customization import ItemVersionRead, QuantityLogRead
from app.services import consolidate_service as service
from app.services import household_service, inventory_service, item_history_service, low_stock_service

router = APIRouter(prefix="/api/consolidate", tags=["consolidate"], route_class=WriterGuardRoute)
Db = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


class AliasInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class AliasRead(AliasInput):
    id: UUID
    model_config = ConfigDict(from_attributes=True)


class MergeInput(BaseModel):
    source_id: UUID
    request_id: UUID
    model_config = ConfigDict(extra="forbid")


class MergeRead(BaseModel):
    id: UUID
    source_id: UUID
    source_name: str
    target_id: UUID
    quantity: int
    created_at: datetime
    reversed_at: datetime | None
    can_undo: bool


class CandidateItem(BaseModel):
    id: UUID
    name: str
    barcode: str | None
    quantity: int
    unit: str
    model_config = ConfigDict(from_attributes=True)


class DuplicatePair(BaseModel):
    first: CandidateItem
    second: CandidateItem
    reason: Literal["barcode", "name"]


class MergeCandidate(BaseModel):
    item: CandidateItem
    reason: Literal["barcode", "name"]
    blocked: str | None


class MeasureInput(BaseModel):
    label: str = Field(min_length=1, max_length=32)
    factor: int = Field(ge=2, le=1_000_000)
    rescale_to_unit: str | None = Field(default=None, min_length=1, max_length=32)
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class ItemConsolidation(BaseModel):
    item: CandidateItem
    owner: bool
    can_adjust: bool
    aliases: list[AliasRead]
    measure_label: str | None
    measure_factor: int | None
    candidates: list[MergeCandidate]
    merges: list[MergeRead]


class Portion(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=16, decimal_places=6)
    reason: Literal["use", "restock"]
    request_id: UUID
    model_config = ConfigDict(extra="forbid")


class PortionResult(BaseModel):
    id: UUID
    quantity: int
    delta: int
    model_config = ConfigDict(from_attributes=True)


class SourceHistory(BaseModel):
    name: str
    note: str | None
    quantity_logs: list[QuantityLogRead]
    versions: list[ItemVersionRead]


def _merge_read(event: ItemMerge, source: Item, target: Item) -> MergeRead:
    return MergeRead(
        id=event.id, source_id=event.source_id, source_name=source.name, target_id=event.target_id,
        quantity=event.quantity, created_at=service.at_utc(event.created_at),
        reversed_at=service.at_utc(event.reversed_at) if event.reversed_at else None,
        can_undo=event.reversed_at is None and service.at_utc(target.updated_at) == service.at_utc(event.target_version),
    )


async def _owned_active(session: Db, user: Actor) -> list[Item]:
    return list(await session.scalars(select(Item).where(
        Item.owner_id == user.id, Item.is_deleted.is_(False),
    ).order_by(Item.name, Item.id)))


@router.get("/duplicates")
async def duplicates(session: Db, user: Actor) -> list[DuplicatePair]:
    groups: dict[tuple, list[Item]] = {}
    seen: set[frozenset[UUID]] = set()
    result = []
    for item in await _owned_active(session, user):
        keys = [("name", name_key(item.name))]
        if item.barcode:
            keys.insert(0, ("barcode", item.barcode))
        for key in keys:
            group = groups.setdefault((item.household_id, *key), [])
            for previous in group:
                pair = frozenset((item.id, previous.id))
                reason = service.duplicate_reason(previous, item)
                if reason is None or pair in seen:
                    continue
                seen.add(pair)
                result.append(DuplicatePair(
                    first=CandidateItem.model_validate(previous), second=CandidateItem.model_validate(item), reason=reason,
                ))
                if len(result) == 50:
                    return result
            group.append(item)
    return result


@router.get("/items/{item_id}")
async def consolidation(item_id: UUID, session: Db, user: Actor) -> ItemConsolidation:
    item = await household_service.get_item(session, user.id, item_id)
    aliases = list(await session.scalars(select(ItemAlias).where(ItemAlias.item_id == item.id).order_by(ItemAlias.name)))
    owner = item.owner_id == user.id
    can_adjust = owner or item.household_id in await household_service.group_ids(session, user.id, write=True)
    candidates = []
    merges = []
    if owner:
        for candidate in await _owned_active(session, user):
            if candidate.id == item_id or candidate.household_id != item.household_id:
                continue
            reason = service.duplicate_reason(candidate, item)
            if reason is not None:
                candidates.append(MergeCandidate(
                    item=CandidateItem.model_validate(candidate), reason=reason,
                    blocked=await service.merge_blocker(session, candidate, item),
                ))
                if len(candidates) == 20:
                    break
        rows = await session.execute(
            select(ItemMerge, Item).join(Item, Item.id == ItemMerge.source_id)
            .where(ItemMerge.target_id == item.id, Item.owner_id == user.id)
            .order_by(ItemMerge.created_at.desc()).limit(20)
        )
        merges = [_merge_read(event, source, item) for event, source in rows]
    return ItemConsolidation(
        item=CandidateItem.model_validate(item), owner=owner, can_adjust=can_adjust,
        aliases=[AliasRead.model_validate(alias) for alias in aliases],
        measure_label=item.measure_label, measure_factor=item.measure_factor,
        candidates=candidates, merges=merges,
    )


@router.post("/items/{item_id}/aliases", status_code=201)
async def add_alias(item_id: UUID, body: AliasInput, session: Db, user: Actor) -> AliasRead:
    item = (await service.lock_owned(session, user.id, {item_id}))[item_id]
    if item.is_deleted:
        raise HTTPException(404, "item_not_found")
    key = name_key(body.name)
    if not key or key == name_key(item.name) or len(key) > 240:
        raise HTTPException(422, "invalid_alias")
    rows = list(await session.scalars(select(ItemAlias).where(ItemAlias.item_id == item_id).limit(25)))
    existing = next((row for row in rows if row.name_key == key), None)
    if existing is not None:
        return AliasRead.model_validate(existing)
    if len(rows) == 25:
        raise HTTPException(409, "too_many_aliases")
    alias = ItemAlias(item_id=item_id, name=body.name, name_key=key)
    session.add(alias)
    await session.commit()
    return AliasRead.model_validate(alias)


@router.delete("/items/{item_id}/aliases/{alias_id}", status_code=204)
async def delete_alias(item_id: UUID, alias_id: UUID, session: Db, user: Actor) -> None:
    item = (await service.lock_owned(session, user.id, {item_id}))[item_id]
    alias = await session.get(ItemAlias, alias_id)
    if item.is_deleted or alias is None or alias.item_id != item_id:
        raise HTTPException(404, "alias_not_found")
    await session.delete(alias)
    await session.commit()


@router.post("/items/{item_id}/merge")
async def merge(item_id: UUID, body: MergeInput, session: Db, user: Actor) -> MergeRead:
    try:
        event = await service.merge(session, user.id, body.source_id, item_id, body.request_id)
    except IntegrityError:
        await session.rollback()
        raise HTTPException(409, "merge_conflict") from None
    source = await session.get(Item, event.source_id)
    target = await session.get(Item, event.target_id)
    return _merge_read(event, source, target)


@router.post("/items/{item_id}/merges/{merge_id}/undo")
async def undo(item_id: UUID, merge_id: UUID, session: Db, user: Actor) -> MergeRead:
    event = await service.undo_merge(session, user.id, item_id, merge_id)
    source = await session.get(Item, event.source_id)
    target = await session.get(Item, event.target_id)
    return _merge_read(event, source, target)


@router.get("/items/{item_id}/merges/{merge_id}/history")
async def archived_history(item_id: UUID, merge_id: UUID, session: Db, user: Actor) -> SourceHistory:
    target = await household_service.get_item(session, user.id, item_id)
    if target.owner_id != user.id:
        raise HTTPException(404, "merge_not_found")
    source = await session.scalar(
        select(Item).join(ItemMerge, ItemMerge.source_id == Item.id).where(
            ItemMerge.id == merge_id, ItemMerge.target_id == item_id, Item.owner_id == user.id,
        )
    )
    if source is None:
        raise HTTPException(404, "merge_not_found")
    return SourceHistory(
        name=source.name, note=source.notes,
        quantity_logs=[
            QuantityLogRead.model_validate(row).model_copy(update={"created_at": service.at_utc(row.created_at)})
            for row in await item_history_service.list_quantity_logs(session, source.id)
        ],
        versions=[
            ItemVersionRead.model_validate(row).model_copy(update={"created_at": service.at_utc(row.created_at)})
            for row in await item_history_service.list_item_versions(session, source.id)
        ],
    )


@router.patch("/items/{item_id}/measure", status_code=204)
async def configure(item_id: UUID, body: MeasureInput, session: Db, user: Actor) -> None:
    await service.configure_measure(session, user.id, item_id, body.label, body.factor, body.rescale_to_unit)


@router.post("/items/{item_id}/portion")
async def portion(item_id: UUID, body: Portion, session: Db, user: Actor) -> PortionResult:
    item = await household_service.get_item(session, user.id, item_id, write=True, for_update=True)
    payload = {"portion": format(body.amount.normalize(), "f"), "reason": body.reason}
    previous = await session.scalar(select(InventoryMovement).where(
        InventoryMovement.item_id == item.id,
        InventoryMovement.actor_id == user.id,
        InventoryMovement.request_id == body.request_id,
    ))
    if previous is not None:
        if previous.request_payload != payload or previous.household_id != item.household_id:
            raise HTTPException(409, "request_id_reused")
        return PortionResult.model_validate(previous)
    if item.measure_factor is None:
        raise HTTPException(409, "measure_required")
    amount = service.to_base_units(body.amount, item.measure_factor)
    old_quantity = item.quantity
    movement = await inventory_service.adjust_locked(
        session, item, user.id, -amount if body.reason == "use" else amount, body.reason,
    )
    movement.request_id = body.request_id
    movement.request_payload = payload
    result = PortionResult.model_validate(movement)
    alert = low_stock_service.transition(item, old_quantity)
    await session.commit()
    await low_stock_service.deliver(session, alert)
    return result
