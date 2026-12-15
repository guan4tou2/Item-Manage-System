from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.db.base import _utcnow
from app.models.group import Group, GroupMember
from app.models.handoff import Handoff
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.location import Location
from app.models.user import User
from app.repositories import loans_repository
from app.schemas.handoff import (
    HandoffChange,
    HandoffCreate,
    HandoffItemRead,
    HandoffMovementRead,
    HandoffOverview,
    HandoffRead,
)
from app.services import household_service, visibility_service


def _same_item_scope():
    return and_(
        Handoff.item_owner_id == Item.owner_id,
        Handoff.household_id.is_not_distinct_from(Item.household_id),
    )


def _active_holder():
    membership = select(GroupMember.id).where(
        GroupMember.group_id == Handoff.household_id,
        GroupMember.user_id == Handoff.created_by,
        GroupMember.joined_at <= Handoff.created_at,
        household_service.active_membership(),
    ).correlate(Handoff).exists()
    ownership = select(Group.id).where(
        Group.id == Handoff.household_id, Group.owner_id == Handoff.created_by,
    ).correlate(Handoff).exists()
    return func.coalesce(or_(Handoff.created_by == Handoff.item_owner_id, membership, ownership), False)


async def reserved_quantities(session: AsyncSession, item_ids: list[UUID]) -> dict[UUID, int]:
    if not item_ids:
        return {}
    stmt = select(Handoff.item_id, func.sum(Handoff.quantity)).join(Item, Item.id == Handoff.item_id).where(
        Handoff.item_id.in_(item_ids), _same_item_scope(), Handoff.kind == "reserve",
        Handoff.status == "open", Handoff.expires_at > _utcnow(), _active_holder(),
    ).group_by(Handoff.item_id)
    return {item_id: int(total) for item_id, total in (await session.execute(stmt)).all()}


async def reserved_quantity(session: AsyncSession, item_id: UUID) -> int:
    return (await reserved_quantities(session, [item_id])).get(item_id, 0)


async def available_quantity(session: AsyncSession, item: Item) -> int:
    outstanding = await loans_repository.outstanding(session, item.id)
    return max(0, item.quantity - outstanding - await reserved_quantity(session, item.id))


def _utc(at: datetime) -> datetime:
    return at if at.tzinfo else at.replace(tzinfo=UTC)


async def _roles(session: AsyncSession, user_id: UUID) -> tuple[bool, set[UUID], set[UUID]]:
    writer = not await visibility_service.is_read_only(session, user_id)
    groups = await household_service.group_ids(session, user_id, write=True)
    admins = select(GroupMember.group_id).where(
        GroupMember.user_id == user_id, GroupMember.role == "admin", household_service.active_membership(),
    )
    managers = set(await session.scalars(select(Group.id).where(
        or_(Group.owner_id == user_id, Group.id.in_(admins)),
    )))
    return writer, groups, managers


def _can_write(item: Item, user_id: UUID, writer: bool, groups: set[UUID]) -> bool:
    return writer and (item.owner_id == user_id or item.household_id in groups)


def _can_manage(item: Item, user_id: UUID, writer: bool, managers: set[UUID]) -> bool:
    return writer and (item.owner_id == user_id or item.household_id in managers)


def _status(row: Handoff, active_holder: bool):
    if row.status == "open" and row.kind == "reserve":
        if not active_holder or _utc(row.expires_at) <= _utcnow():
            return "expired"
    return row.status


def _actions(row: Handoff, user_id: UUID, status: str, write: bool, manage: bool) -> list[str]:
    if status not in ("open", "reported"):
        return []
    creator = row.created_by == user_id
    result = []
    if status == "open":
        if row.kind == "reserve":
            if creator and write:
                result.append("claim")
        elif row.kind == "find" or (row.kind == "return" and write) or (
            row.kind == "child_return" and row.assignee_id == user_id
        ):
            result.append("report")
    elif row.kind == "child_return":
        if manage and row.reported_by != user_id:
            result.append("confirm")
    elif manage or creator:
        result.append("confirm")
    if manage or creator:
        result.append("cancel")
    return result


def _detail():
    creator, assignee, reporter = aliased(User), aliased(User), aliased(User)
    return (
        select(Handoff, Item, creator.username, assignee.username, reporter.username, Location.name, _active_holder())
        .join(Item, Item.id == Handoff.item_id)
        .outerjoin(creator, creator.id == Handoff.created_by)
        .outerjoin(assignee, assignee.id == Handoff.assignee_id)
        .outerjoin(reporter, reporter.id == Handoff.reported_by)
        .outerjoin(Location, Location.id == Handoff.location_id)
        .where(Item.is_deleted.is_(False), _same_item_scope())
    )


def _serialize(raw, user_id: UUID, roles: tuple[bool, set[UUID], set[UUID]]) -> HandoffRead:
    row, item, creator, assignee, reporter, loc, active_holder = raw
    writer, groups, managers = roles
    status = _status(row, bool(active_holder))
    return HandoffRead(
        id=row.id, item_id=item.id, item_name=item.name, kind=row.kind, status=status, quantity=row.quantity,
        note=row.note, report_note=row.report_note, assignee_name=assignee, creator_name=creator,
        reported_by_name=reporter, location_name=loc, expires_at=_utc(row.expires_at) if row.expires_at else None,
        updated_at=_utc(row.updated_at), actions=_actions(
            row, user_id, status, _can_write(item, user_id, writer, groups),
            _can_manage(item, user_id, writer, managers),
        ),
    )


async def _one(session: AsyncSession, actor: UUID, handoff_id: UUID) -> HandoffRead:
    row = (await session.execute(_detail().where(Handoff.id == handoff_id, household_service.visible_item(actor)))).one_or_none()
    if row is None:
        raise HTTPException(404, "handoff_not_found")
    return _serialize(row, actor, await _roles(session, actor))


async def overview(session: AsyncSession, user_id: UUID, item_id: UUID | None = None) -> HandoffOverview:
    scopes = await _roles(session, user_id)
    visible = (household_service.visible_item(user_id),)
    if item_id is not None:
        visible += (Item.id == item_id,)
    current = and_(
        Handoff.status.in_(("open", "reported")),
        or_(Handoff.kind != "reserve", and_(Handoff.expires_at > _utcnow(), _active_holder())),
    )
    stmt = _detail().where(*visible).order_by(Handoff.updated_at.desc(), Handoff.id.desc())
    work = (await session.execute(stmt.where(current).limit(40))).all()
    history = (await session.execute(stmt.where(~current).limit(20))).all()
    movements = (await session.execute(
        select(InventoryMovement, Item.name, User.username).join(Item, Item.id == InventoryMovement.item_id)
        .outerjoin(User, User.id == InventoryMovement.actor_id)
        .where(
            *visible, Item.is_deleted.is_(False), InventoryMovement.reversed_at.is_(None),
            InventoryMovement.household_id.is_not_distinct_from(Item.household_id),
            or_(Item.household_id.is_not(None), InventoryMovement.actor_id == user_id),
            or_(
                and_(InventoryMovement.delta > 0, InventoryMovement.reason.in_(("shopping_receipt", "restock"))),
                and_(InventoryMovement.delta < 0, InventoryMovement.reason == "use"),
            ),
        ).order_by(InventoryMovement.created_at.desc(), InventoryMovement.id.desc()).limit(20)
    )).all()
    return HandoffOverview(
        work=[_serialize(row, user_id, scopes) for row in work],
        history=[_serialize(row, user_id, scopes) for row in history],
        movements=[HandoffMovementRead(
            id=row.id, item_id=row.item_id, item_name=name, actor_name=actor,
            kind="buy" if row.delta > 0 else "use", quantity=abs(row.delta), at=_utc(row.created_at),
        ) for row, name, actor in movements],
    )


async def item_overview(session: AsyncSession, user_id: UUID, item_id: UUID) -> HandoffItemRead:
    item = await household_service.get_item(session, user_id, item_id)
    writer, groups, managers = await _roles(session, user_id)
    reserved = await reserved_quantity(session, item_id)
    loaned = await loans_repository.outstanding(session, item_id)
    data = await overview(session, user_id, item_id)
    return HandoffItemRead(
        **data.model_dump(), available=max(0, item.quantity - reserved - loaned), reserved=reserved,
        can_reserve=_can_write(item, user_id, writer, groups),
        can_assign_child=bool(item.household_id and item.location_id and _can_manage(item, user_id, writer, managers)),
        household_id=item.household_id,
    )


async def create(session: AsyncSession, user_id: UUID, item_id: UUID, body: HandoffCreate) -> HandoffRead:
    item = await household_service.get_item(session, user_id, item_id, for_update=True)
    writer, groups, managers = await _roles(session, user_id)
    if body.kind in ("reserve", "return") and not _can_write(item, user_id, writer, groups):
        raise HTTPException(403, "handoff_forbidden")
    if body.kind == "child_return":
        if not item.household_id or not item.location_id or not _can_manage(item, user_id, writer, managers):
            raise HTTPException(403, "handoff_forbidden")
        if body.assignee_id == user_id or item.household_id not in await household_service.group_ids(
            session, body.assignee_id,
        ):
            raise HTTPException(422, "handoff_invalid_assignee")
    note = body.note.strip() if body.note else None
    existing = await session.get(Handoff, body.request_id)
    if existing is not None:
        expected_hours = (
            (_utc(existing.expires_at) - _utc(existing.created_at)) / timedelta(hours=1)
            if existing.expires_at else None
        )
        if (
            existing.item_id != item.id or existing.created_by != user_id or existing.kind != body.kind
            or existing.household_id != item.household_id or existing.item_owner_id != item.owner_id
            or existing.assignee_id != body.assignee_id or existing.quantity != body.quantity
            or existing.note != note or expected_hours != body.hours
        ):
            raise HTTPException(409, "handoff_request_changed")
        return await _one(session, user_id, existing.id)
    if body.kind == "reserve" and body.quantity > await available_quantity(session, item):
        raise HTTPException(409, "handoff_insufficient_stock")
    now = _utcnow()
    row = Handoff(
        id=body.request_id, item_id=item.id, item_owner_id=item.owner_id, household_id=item.household_id,
        created_by=user_id, assignee_id=body.assignee_id, kind=body.kind, note=note,
        quantity=body.quantity, expires_at=now + timedelta(hours=body.hours) if body.hours else None,
        location_id=item.location_id if body.kind in ("return", "child_return") else None,
        created_at=now, updated_at=now,
    )
    session.add(row)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(409, "handoff_request_changed") from exc
    return await _one(session, user_id, row.id)


async def change(
    session: AsyncSession, user_id: UUID, item_id: UUID, handoff_id: UUID, body: HandoffChange,
) -> HandoffRead:
    item = await household_service.get_item(session, user_id, item_id, for_update=True)
    result = await session.execute(select(Handoff, _active_holder()).join(Item, Item.id == Handoff.item_id).where(
        Handoff.id == handoff_id, Handoff.item_id == item.id, _same_item_scope(),
    ))
    raw = result.one_or_none()
    if raw is None:
        raise HTTPException(404, "handoff_not_found")
    row, holder = raw
    writer, groups, managers = await _roles(session, user_id)
    status = _status(row, bool(holder))
    write = _can_write(item, user_id, writer, groups)
    manage = _can_manage(item, user_id, writer, managers)
    if body.action == "claim" and row.status == "completed" and row.created_by == user_id:
        return await _one(session, user_id, row.id)
    if status not in ("open", "reported"):
        raise HTTPException(409, "handoff_inactive")
    if body.action not in _actions(row, user_id, status, write, manage):
        raise HTTPException(403, "handoff_forbidden")

    alert = None
    if body.action == "claim":
        from app.services import inventory_service, low_stock_service

        old_quantity = item.quantity
        async with session.begin_nested():
            row.status = "completed"
            row.completed_by = user_id
            await session.flush()
            await inventory_service.adjust_locked(session, item, user_id, -row.quantity, "use")
        alert = low_stock_service.transition(item, old_quantity)
    elif body.action == "report":
        report_note = body.note.strip() if body.note else None
        if row.kind == "find" and not report_note:
            raise HTTPException(422, "handoff_location_required")
        row.status = "reported"
        row.report_note = report_note
        row.reported_by = user_id
    elif body.action == "confirm":
        row.status = "completed"
        row.completed_by = user_id
    else:
        row.status = "cancelled"
        row.completed_by = user_id
    row.updated_at = _utcnow()
    await session.commit()
    if alert:
        from app.services import low_stock_service

        await low_stock_service.deliver(session, alert)
    return await _one(session, user_id, row.id)
