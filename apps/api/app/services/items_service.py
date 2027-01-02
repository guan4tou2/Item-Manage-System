from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import today_taipei
from app.db.base import _utcnow
from app.models.idempotency_key import IdempotencyKey
from app.models.image import Image
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.loan import ItemLoan
from app.models.user import User
from app.models.warehouse import Warehouse
from app.repositories import (
    categories_repository,
    items_repository,
    locations_repository,
    tags_repository,
)
from app.schemas.item import (
    ItemBulkDelete,
    ItemBulkResult,
    ItemBulkUpdate,
    ItemCreate,
    ItemListResponse,
    ItemRead,
    ItemUpdate,
)
from app.services import (
    audit_service,
    barcode_service,
    expiry_scan,
    household_service,
    food_service,
    images_service,
    loans_service,
    item_history_service,
    low_stock_service,
    notifications_service,
    versioning,
    webhooks_service,
)


def _location_view(loc, *, path: str | None) -> dict:
    return {
        "id": loc.id,
        "parent_id": loc.parent_id,
        "name": loc.name,
        "kind": loc.kind,
        "sort_order": loc.sort_order,
        "floor_plan_image_id": loc.floor_plan_image_id,
        "path": path or loc.name,
        "owner_id": loc.owner_id,
        "household_id": loc.household_id,
    }


async def paths_for_items(session: AsyncSession, items) -> dict[int, str]:
    """物品所在位置的完整路徑（物品可能屬於他人，位置也可能是家庭共用的樹）。"""
    return await locations_repository.paths_for_ids(
        session, [item.location_id for item in items if item.location_id is not None]
    )


def _to_read(
    item: Item,
    *,
    viewer_id: UUID | None = None,
    soonest_expiry: date | None = None,
    location_path: str | None = None,
    write_groups: set[UUID] | None = None,
    admin_groups: set[UUID] | None = None,
    loan: tuple[int, date | None] | None = None,
) -> ItemRead:
    household_view = viewer_id not in (None, item.owner_id)
    loans_active, loan_due = loan or (0, None)
    cost, notes = household_service.visible_cost_and_notes(
        item.cost, item.notes, hide_cost=household_view and item.hide_cost, hide_notes=household_view and item.hide_notes,
    )
    return ItemRead.model_validate({
        "id": item.id,
        "name": item.name,
        "description": item.description,
        "barcode": item.barcode,
        "quantity": item.quantity,
        "min_quantity": item.min_quantity,
        "unit": item.unit,
        "pack_size": item.pack_size,
        "target_quantity": item.target_quantity,
        "cost": cost,
        "track_batches": item.track_batches,
        "soonest_expiry": soonest_expiry,
        "loans_active": loans_active,
        "loan_due": loan_due,
        "loan_overdue": loan_due is not None and loan_due < today_taipei(),
        "notes": notes,
        "is_favorite": item.is_favorite,
        "image_id": item.image_id,
        "warehouse_id": item.warehouse_id,
        "household_id": item.household_id,
        "hide_cost": item.hide_cost,
        "hide_notes": item.hide_notes,
        "owner_id": item.owner_id,
        "owner_username": item.owner.username,
        # 擁有者，或物品所屬家庭的擁有者／管理員／編輯者。
        "can_edit": not household_view or item.household_id in (write_groups or ()),
        # 擁有者，或物品所屬家庭的擁有者／管理員：可以移到垃圾桶與還原。
        "can_delete": not household_view or item.household_id in (admin_groups or ()),
        "created_at": item.created_at,
        "updated_at": item.updated_at,
        "category": item.category,
        "location": (
            _location_view(item.location, path=location_path)
            if item.location is not None
            else None
        ),
        "tags": item.tags,
    })


async def _read_with_location(
    session: AsyncSession, item: Item, *, viewer_id: UUID | None = None, soonest_expiry: date | None = None
) -> ItemRead:
    paths = await paths_for_items(session, [item])
    path = paths.get(item.location_id) if item.location_id is not None else None
    write_groups = admin_groups = None
    if viewer_id is not None and viewer_id != item.owner_id:
        write_groups = await household_service.group_ids(session, viewer_id, write=True)
        admin_groups = await household_service.group_ids(session, viewer_id, admin=True)
    return _to_read(
        item, viewer_id=viewer_id, soonest_expiry=soonest_expiry, location_path=path,
        write_groups=write_groups, admin_groups=admin_groups,
        loan=(await _loan_summaries(session, [item.id])).get(item.id),
    )


async def _loan_summaries(session: AsyncSession, item_ids: list[UUID]) -> dict[UUID, tuple[int, date | None]]:
    """未歸還的借出：每件物品的筆數與最早的預計歸還日（清單用來標示借出中／逾期）。"""
    if not item_ids:
        return {}
    rows = await session.execute(
        select(ItemLoan.item_id, func.count(ItemLoan.id), func.min(ItemLoan.expected_return))
        .where(ItemLoan.item_id.in_(item_ids), ItemLoan.returned_at.is_(None))
        .group_by(ItemLoan.item_id)
    )
    return {item_id: (int(count), due) for item_id, count, due in rows.all()}


async def toggle_favorite(
    session: AsyncSession, owner_id: UUID, item_id: UUID
) -> ItemRead:
    item = await items_repository.get_owned(session, owner_id, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="item not found")
    item.is_favorite = not item.is_favorite
    saved = await items_repository.save(session, item)
    return await _read_with_location(session, saved)


async def _validate_refs(
    session: AsyncSession,
    actor_id: UUID,
    category_id: int | None,
    location_id: int | None,
    *,
    owner_id: UUID | None = None,
) -> None:
    """分類與位置必須是操作者看得到的（本人的或家庭共用的）。

    代家人修改共享物品時（`owner_id` 為物品擁有者），物品擁有者也必須看得到，
    否則物品會落在擁有者自己選不到的位置。
    """
    users = {actor_id, owner_id or actor_id}
    for user_id in users:
        if category_id is not None:
            if await categories_repository.get_visible(session, user_id, category_id) is None:
                raise HTTPException(status_code=422, detail="category_id not found")
        if location_id is not None:
            if await locations_repository.get_visible(session, user_id, location_id) is None:
                raise HTTPException(status_code=422, detail="location_id not found")


async def list_items(
    session: AsyncSession,
    owner_id: UUID,
    *,
    q: str | None,
    category_id: int | None,
    location_id: int | None,
    location_scope: str = "subtree",
    warehouse_id: int | None = None,
    tag_ids: list[int] | None,
    favorite: bool | None = None,
    expiry: str | None = None,
    loan: str | None = None,
    min_quantity: int | None = None,
    max_quantity: int | None = None,
    sort: str | None = None,
    page: int,
    per_page: int,
    owner_scope: Literal["visible", "mine", "private", "household"] = "visible",
    household_id: UUID | None = None,
    low_stock: bool | None = None,
    unplaced: bool | None = None,
    item_ids: list[UUID] | None = None,
) -> ItemListResponse:
    criteria = [household_service.visible_item(owner_id)]
    if item_ids is not None:
        criteria.append(Item.id.in_(item_ids))
    if owner_scope in ("mine", "private"):
        criteria.append(Item.owner_id == owner_id)
    if owner_scope == "private":
        criteria.append(Item.household_id.is_(None))
    if owner_scope == "household":
        criteria.append(Item.household_id.in_(household_service.group_id_query(owner_id)))
    if household_id is not None:
        criteria.extend((
            Item.household_id == household_id,
            Item.household_id.in_(household_service.group_id_query(owner_id)),
        ))
    resolved_location_ids: list[int] | None = None
    if location_id is not None:
        if location_scope == "exact":
            resolved_location_ids = [location_id]
        else:
            # 預設含子孫；節點不存在／非本人 → 空集合（明確無結果）
            resolved_location_ids = sorted(
                await locations_repository.descendant_ids(
                    session, owner_id, [location_id]
                )
            )
    rows, total = await items_repository.list_paginated(
        session,
        owner_id,
        visibility=criteria,
        q=q,
        category_id=category_id,
        location_ids=resolved_location_ids,
        warehouse_id=warehouse_id,
        tag_ids=tag_ids,
        favorite=favorite,
        expiry=expiry,
        loan=loan,
        min_quantity=min_quantity,
        max_quantity=max_quantity,
        sort=sort,
        page=page,
        per_page=per_page,
        low_stock=low_stock,
        unplaced=unplaced,
        viewer_id=owner_id,
    )
    paths = await paths_for_items(session, [row[0] for row in rows])
    write_groups = await household_service.group_ids(session, owner_id, write=True)
    admin_groups = await household_service.group_ids(session, owner_id, admin=True)
    loans = await _loan_summaries(session, [row[0].id for row in rows])
    return ItemListResponse(
        items=[
            _to_read(
                row[0],
                viewer_id=owner_id,
                write_groups=write_groups,
                admin_groups=admin_groups,
                loan=loans.get(row[0].id),
                soonest_expiry=row[1],
                location_path=(
                    paths.get(row[0].location_id)
                    if row[0].location_id is not None
                    else None
                ),
            )
            for row in rows
        ],
        total=total,
        page=page,
        per_page=per_page,
    )


async def list_deleted_items(
    session: AsyncSession, user_id: UUID, *, page: int, per_page: int
) -> ItemListResponse:
    items, total = await items_repository.list_deleted(session, user_id, page=page, per_page=per_page)
    paths = await paths_for_items(session, items)
    managed = await household_service.group_ids(session, user_id, admin=True)
    return ItemListResponse(
        items=[
            _to_read(
                item, viewer_id=user_id, write_groups=managed, admin_groups=managed,
                location_path=paths.get(item.location_id) if item.location_id is not None else None,
            )
            for item in items
        ],
        total=total,
        page=page,
        per_page=per_page,
    )


async def purge_item(session: AsyncSession, owner_id: UUID, item_id: UUID) -> None:
    """永久刪除：只限擁有者、只限已在回收站的物品；合併留下的來源紀錄不在此列。

    批次、數量紀錄、借出、提醒等附屬資料由資料庫的 ON DELETE CASCADE 一併移除；
    採買項目與 AI 草稿只解除連結。照片檔案不在這裡刪（可能被其他物品使用）。
    """
    item = await session.scalar(select(Item).where(
        Item.id == item_id, Item.owner_id == owner_id,
        Item.is_deleted.is_(True), Item.merged_into_id.is_(None),
    ).with_for_update())
    if item is None:
        raise HTTPException(status_code=404, detail="deleted item not found")
    name = item.name
    await low_stock_service.dismiss_for_items(session, [item.id])
    await session.delete(item)
    await session.commit()
    await audit_service.log(
        session, user_id=owner_id, action="item.purged", resource_type="item",
        resource_id=str(item_id), meta={"name": name},
    )


async def restore_item(session: AsyncSession, actor_id: UUID, item_id: UUID) -> None:
    if not await items_repository.restore_deleted(session, actor_id, item_id):
        raise HTTPException(status_code=404, detail="deleted item not found")
    # 刪除時通知已撤下；還原回來仍低於門檻就補一則站內通知（不重發外部推播）。
    item = await household_service.get_item(session, actor_id, item_id)
    if await low_stock_service.stage_current(session, item):
        await session.commit()
    await audit_service.log(
        session, user_id=actor_id, action="item.restored", resource_type="item", resource_id=str(item_id)
    )


async def get_item(session: AsyncSession, owner_id: UUID, item_id: UUID) -> ItemRead:
    item = await household_service.get_item(session, owner_id, item_id)
    return await _read_with_location(session, item, viewer_id=owner_id)


async def _idempotent_result(
    session: AsyncSession, owner_id: UUID, key: str
) -> ItemRead | None:
    record = await session.get(IdempotencyKey, (owner_id, key))
    if record is None:
        return None
    item = await items_repository.get_owned(session, owner_id, record.item_id)
    if item is None:
        raise HTTPException(status_code=410, detail={"code": "idempotent_item_deleted"})
    result = await _read_with_location(session, item)
    # SQLite 的 DateTime 不保留時區；重送的序列化須與首次建立一致。
    if result.created_at.tzinfo is None:
        result.created_at = result.created_at.replace(tzinfo=UTC)
    if result.updated_at.tzinfo is None:
        result.updated_at = result.updated_at.replace(tzinfo=UTC)
    return result


async def create_item_idempotent(
    session: AsyncSession, owner_id: UUID, body: ItemCreate, key: UUID
) -> tuple[ItemRead, bool]:
    # 先寫入清理：SQLite 取得寫鎖後才查詢，避免讀取快照升級寫入的競爭。
    # PostgreSQL 另以複合主鍵收斂並行請求；失敗者整筆 rollback。
    await session.execute(
        delete(IdempotencyKey).where(IdempotencyKey.created_at < _utcnow() - timedelta(days=7))
    )
    existing = await _idempotent_result(session, owner_id, str(key))
    if existing is not None:
        await session.commit()
        return existing, False
    try:
        result = await create_item(session, owner_id, body, idempotency_key=str(key))
    except IntegrityError:
        await session.rollback()
        existing = await _idempotent_result(session, owner_id, str(key))
        if existing is None:
            raise
        return existing, False
    return result, True


async def _validate_household(session: AsyncSession, owner_id: UUID, household_id: UUID | None) -> None:
    if household_id is not None and household_id not in await household_service.group_ids(
        session, owner_id, write=True
    ):
        raise HTTPException(404, "household not found")


async def _validate_warehouse(session: AsyncSession, owner_id: UUID, warehouse_id: int | None) -> None:
    if warehouse_id is not None:
        warehouse = await session.get(Warehouse, warehouse_id)
        if warehouse is None or warehouse.owner_id != owner_id:
            raise HTTPException(404, "warehouse not found")


async def _validate_image(
    session: AsyncSession, owner_id: UUID, image_id: UUID | None, *, actor_id: UUID | None = None,
) -> None:
    """照片必須是物品擁有者的。家人（`actor_id`）替他換照片時，把剛上傳的那張交給物品擁有者：
    備份、財產清冊與權限都以「照片屬於物品擁有者」為準。已經用在別處的照片不能這樣轉手，
    也不能指定物品擁有者的其他照片——那可能是他沒有共用的。"""
    if image_id is None:
        return
    image = await session.get(Image, image_id)
    if image is None or image.owner_id != (actor_id or owner_id):
        raise HTTPException(404, "image not found")
    if image.owner_id == owner_id:
        return
    if await images_service.is_used(session, image_id):
        raise HTTPException(404, "image not found")
    image.owner_id = owner_id


async def create_item(
    session: AsyncSession, owner_id: UUID, body: ItemCreate, *, idempotency_key: str | None = None
) -> ItemRead:
    await _validate_refs(session, owner_id, body.category_id, body.location_id)
    household_id = body.household_id
    if "household_id" in body.model_fields_set:
        await _validate_household(session, owner_id, household_id)
    else:
        household_id = await household_service.default_household_for_item(session, owner_id, body.location_id)
    await _validate_image(session, owner_id, body.image_id)
    await _validate_warehouse(session, owner_id, body.warehouse_id)
    tags = await tags_repository.get_or_create_many(session, owner_id, body.tag_names)
    # 批次追蹤的物品只有在用戶端明確送出數量時才有第一批；表單的隱藏預設值 1
    # 不得變成一筆無到期日的批次（RO-03）。
    quantity = body.quantity
    if body.track_batches and "quantity" not in body.model_fields_set:
        quantity = 0
    item = Item(
        owner_id=owner_id,
        name=body.name,
        description=body.description,
        barcode=barcode_service.canonicalize(body.barcode) or None,
        category_id=body.category_id,
        location_id=body.location_id,
        warehouse_id=body.warehouse_id,
        household_id=household_id,
        hide_cost=body.hide_cost,
        hide_notes=body.hide_notes,
        quantity=quantity,
        min_quantity=body.min_quantity,
        unit=body.unit,
        pack_size=body.pack_size,
        target_quantity=body.target_quantity,
        cost=body.cost,
        track_batches=body.track_batches,
        notes=body.notes,
        image_id=body.image_id,
        tags=tags,
    )
    session.add(item)
    await session.flush()
    if body.track_batches and quantity > 0:
        session.add(ItemBatch(
            item_id=item.id, quantity=quantity, expiry_date=body.expiry_date,
            received_at=today_taipei(),
        ))
    if idempotency_key is not None:
        session.add(IdempotencyKey(owner_id=owner_id, key=idempotency_key, item_id=item.id))
    created = await items_repository.create(session, item)
    if (
        # 尚未進貨的批次物品不是「庫存不足」，第一次進貨後才開始判斷。
        not (created.track_batches and created.quantity == 0)
        and created.min_quantity is not None
        and created.min_quantity > 0
        and created.quantity < created.min_quantity
    ):
        await low_stock_service.emit_low(session, created)
    if body.expiry_date is not None:
        await expiry_scan.check_item(session, created.id)
    result = await _read_with_location(
        session, created, soonest_expiry=body.expiry_date if created.quantity else None,
    )
    await webhooks_service.dispatch(
        session, owner_id, "item.created",
        {"id": str(created.id), "name": created.name},
    )
    return result


def _as_utc(value: datetime) -> datetime:
    # SQLite 不保留時區；資料庫中的 naive 時間一律視為 UTC。
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _advance_version(item: Item) -> None:
    # 同值或僅更新標籤也要讓離線草稿失效，即使時鐘回撥。
    item.updated_at = max(_utcnow(), _as_utc(item.updated_at) + timedelta(microseconds=1))


async def _check_if_match(
    session: AsyncSession, item: Item, if_match: str | None, *, viewer_id: UUID | None = None,
) -> None:
    if versioning.is_stale(if_match, item.updated_at):
        current = await _read_with_location(session, item, viewer_id=viewer_id)
        raise HTTPException(
            status_code=412,
            detail={"code": "item_modified", "current": current.model_dump(mode="json")},
        )


#: 只有物品擁有者可以改的欄位：分享範圍與隱藏設定是擁有者的決定；倉庫屬於個人。
OWNER_ONLY_FIELDS = ("household_id", "hide_cost", "hide_notes", "warehouse_id")


async def update_item(
    session: AsyncSession, actor_id: UUID, item_id: UUID, body: ItemUpdate,
    *, if_match: str | None = None,
) -> ItemRead:
    """修改物品。擁有者可改全部欄位；物品分享到家庭後，該家庭的擁有者、管理員與
    編輯者可以改內容（名稱、照片、位置、分類、數量、門檻、標籤…），但不能改分享設定。"""
    item = await household_service.get_item(session, actor_id, item_id, write=True, for_update=True)
    owner_id = item.owner_id
    is_owner = owner_id == actor_id
    await _check_if_match(session, item, if_match, viewer_id=actor_id)
    fields = body.model_dump(exclude_unset=True)
    if not is_owner:
        # 對此人隱藏的欄位：他看到的是空值，整張表單送回來時不得把真正的值蓋掉。
        if item.hide_cost:
            fields.pop("cost", None)
        if item.hide_notes:
            fields.pop("notes", None)
        changed = [name for name in OWNER_ONLY_FIELDS if name in fields and fields[name] != getattr(item, name)]
        if changed:
            raise HTTPException(status_code=403, detail={"code": "owner_only_fields", "fields": changed})
        for name in OWNER_ONLY_FIELDS:
            fields.pop(name, None)
    if "household_id" in fields:
        await _validate_household(session, owner_id, fields["household_id"])
    if "image_id" in fields and fields["image_id"] != item.image_id:
        await _validate_image(session, owner_id, fields["image_id"], actor_id=actor_id)
    if "warehouse_id" in fields:
        await _validate_warehouse(session, owner_id, fields["warehouse_id"])
    if "barcode" in fields:
        fields["barcode"] = barcode_service.canonicalize(fields["barcode"]) or None
    if item.track_batches and "quantity" in fields:
        raise HTTPException(
            status_code=409,
            detail="item tracks batches; change quantity via batch endpoints",
        )
    old_quantity = item.quantity
    was_low = low_stock_service.is_low(item)
    # Snapshot pre-update state for version history
    pre_snapshot = {
        "name": item.name,
        "description": item.description,
        "quantity": item.quantity,
        "min_quantity": item.min_quantity,
        "unit": item.unit,
        "pack_size": item.pack_size,
        "target_quantity": item.target_quantity,
        "cost": str(item.cost) if item.cost is not None else None,
        "notes": item.notes,
        "category_id": item.category_id,
        "location_id": item.location_id,
        "image_id": str(item.image_id) if item.image_id else None,
    }
    quantity_changing = "quantity" in fields
    # 只驗證真的改變的參照：沒動到的位置／分類即使已不再共用，也不該擋住其他欄位的儲存。
    new_category = fields["category_id"] if fields.get("category_id", item.category_id) != item.category_id else None
    new_location = fields["location_id"] if fields.get("location_id", item.location_id) != item.location_id else None
    if new_category is not None or new_location is not None:
        await _validate_refs(session, actor_id, new_category, new_location, owner_id=owner_id)
    if "tag_names" in fields:
        new_names = fields.pop("tag_names")
        item.tags = await tags_repository.get_or_create_many(session, owner_id, new_names or [])
    new_quantity = fields.get("quantity")
    if new_quantity is not None and new_quantity < old_quantity:
        await loans_service.ensure_available(session, item.id, new_quantity)
        await food_service.consume_openings(
            session, item.id, None, old_quantity - new_quantity, stock_before=old_quantity,
        )
    for k, v in fields.items():
        setattr(item, k, v)
    _advance_version(item)
    item_history_service.record_version(
        session, item_id=item.id, user_id=actor_id, snapshot=pre_snapshot,
    )
    if quantity_changing:
        item_history_service.record_quantity_change(
            session,
            item_id=item.id,
            user_id=actor_id,
            old_quantity=old_quantity,
            new_quantity=item.quantity,
        )
    now_low = low_stock_service.is_low(item) and item.min_quantity > 0
    if was_low or now_low:
        # 補貨或調低門檻後通知已不成立就撤下；仍不足則更新通知上的數量（與儲存同一筆交易）。
        await low_stock_service.sync_notices(session, item)
    if "household_id" in fields:
        await session.flush()
        await low_stock_service.prune_notices(session, [item.id])
    saved = await items_repository.save(session, item)
    # 只有數量變動跨過門檻才發新通知；單純調高門檻不發（既有行為）。
    if quantity_changing and now_low and old_quantity >= saved.min_quantity:
        await low_stock_service.emit_low(session, saved)
        await webhooks_service.dispatch(session, owner_id, "inventory.low", {
            "id": str(saved.id), "quantity": saved.quantity, "minimum": saved.min_quantity,
        })
    result = await _read_with_location(session, saved, viewer_id=actor_id)
    await webhooks_service.dispatch(
        session, owner_id, "item.updated",
        {"id": str(saved.id), "name": saved.name},
    )
    return result


async def _get_owned_items_or_404(
    session: AsyncSession,
    owner_id: UUID,
    item_ids: list[UUID],
) -> list[Item]:
    unique_ids = list(dict.fromkeys(item_ids))
    items = await items_repository.get_owned_many(session, owner_id, unique_ids, for_update=True)
    if len(items) != len(unique_ids):
        raise HTTPException(status_code=404, detail="item not found")
    by_id = {item.id: item for item in items}
    return [by_id[item_id] for item_id in unique_ids]


async def bulk_update_items(
    session: AsyncSession,
    owner_id: UUID,
    body: ItemBulkUpdate,
) -> ItemBulkResult:
    items = await _get_owned_items_or_404(session, owner_id, body.item_ids)
    fields_set = body.model_fields_set
    if body.versions is not None:
        for item in items:
            if _as_utc(item.updated_at) != _as_utc(body.versions[item.id]):
                raise HTTPException(412, "share_preview_changed")

    if "category_id" in fields_set or "location_id" in fields_set:
        await _validate_refs(
            session,
            owner_id,
            body.category_id if "category_id" in fields_set else None,
            body.location_id if "location_id" in fields_set else None,
        )

    if "household_id" in fields_set:
        await _validate_household(session, owner_id, body.household_id)
    tags = None
    if "tag_names" in fields_set:
        tags = await tags_repository.get_or_create_many(session, owner_id, body.tag_names or [])

    for item in items:
        for field in ("household_id", "hide_cost", "hide_notes"):
            if field in fields_set:
                setattr(item, field, getattr(body, field))
        if "category_id" in fields_set:
            item.category_id = body.category_id
        if "location_id" in fields_set:
            item.location_id = body.location_id
        if tags is not None:
            if body.tag_mode == "append":
                merged = {tag.name: tag for tag in item.tags}
                for tag in tags:
                    merged[tag.name] = tag
                item.tags = list(merged.values())
            else:
                item.tags = tags
        _advance_version(item)

    if "household_id" in fields_set:
        await session.flush()
        await low_stock_service.prune_notices(session, [item.id for item in items])
    await session.commit()
    for item in items:
        await webhooks_service.dispatch(
            session, owner_id, "item.updated",
            {"id": str(item.id), "name": item.name},
        )
    return ItemBulkResult(updated=len(items))


async def bulk_delete_items(
    session: AsyncSession,
    owner_id: UUID,
    body: ItemBulkDelete,
) -> ItemBulkResult:
    items = await _get_owned_items_or_404(session, owner_id, body.item_ids)
    for item in items:
        item.is_deleted = True
    await low_stock_service.dismiss_for_items(session, [item.id for item in items])
    await session.commit()
    # 一次批次操作只留一筆摘要（避免 100 筆事件洗版）；不記名稱以免單列膨脹
    await audit_service.log(
        session,
        user_id=owner_id,
        action="item.bulk_deleted",
        resource_type="item",
        resource_id=None,
        meta={"count": len(items), "item_ids": [str(item.id) for item in items]},
    )
    for item in items:
        await webhooks_service.dispatch(
            session, owner_id, "item.deleted",
            {"id": str(item.id), "name": item.name},
        )
    return ItemBulkResult(deleted=len(items))


async def delete_item(
    session: AsyncSession, actor_id: UUID, item_id: UUID, *, if_match: str | None = None
) -> None:
    """移到垃圾桶：物品擁有者，或物品所屬家庭的擁有者／管理員。別人刪的會通知擁有者。"""
    item = await household_service.get_item(session, actor_id, item_id, admin=True, for_update=True)
    owner_id, name = item.owner_id, item.name
    await _check_if_match(session, item, if_match, viewer_id=actor_id)
    await low_stock_service.dismiss_for_items(session, [item.id])
    await items_repository.soft_delete(session, item)
    # 刪除後名稱就查不到了，留在稽核；webhook 之前寫，避免等外部 HTTP
    await audit_service.log(
        session,
        user_id=actor_id,
        action="item.deleted",
        resource_type="item",
        resource_id=str(item_id),
        meta={"name": name},
    )
    if owner_id != actor_id:
        actor = await session.get(User, actor_id)
        await notifications_service.emit(
            session, user_id=owner_id, type="item.trashed",
            title=f"{actor.username if actor else '家人'} 把你的「{name}」移到垃圾桶",
            body="需要的話可以從垃圾桶還原。", link="/items/trash",
        )
    await webhooks_service.dispatch(
        session, owner_id, "item.deleted",
        {"id": str(item_id), "name": name},
    )
