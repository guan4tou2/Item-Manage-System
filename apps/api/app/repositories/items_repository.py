from __future__ import annotations

from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.clock import EXPIRING_SOON_DAYS, today_taipei
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.loan import ItemLoan
from app.models.tag import Tag, item_tags
from app.repositories.item_aliases_repository import alias_match
from app.services.household_service import group_id_query, visible_item


def _base_filter_owners(base, owner_ids):
    """Apply an owner filter, accepting either a single UUID or an iterable."""
    if isinstance(owner_ids, (set, frozenset, list, tuple)):
        ids_list = list(owner_ids)
        if not ids_list:
            return base.where(Item.id.is_(None))  # no matches
        return base.where(Item.owner_id.in_(ids_list))
    return base.where(Item.owner_id == owner_ids)


def _base_query(owner_ids):
    base = select(Item).where(Item.is_deleted.is_(False))
    return _base_filter_owners(base, owner_ids)


def _load_options():
    return (
        selectinload(Item.tags),
        selectinload(Item.category),
        selectinload(Item.location),
        selectinload(Item.owner),
    )


async def get_owned(
    session: AsyncSession,
    owner_id: UUID,
    item_id: UUID,
    *,
    for_update: bool = False,
) -> Item | None:
    rows = await get_owned_many(session, owner_id, [item_id], for_update=for_update)
    return rows[0] if rows else None


async def get_owned_many(
    session: AsyncSession,
    owner_id: UUID,
    item_ids: list[UUID],
    *,
    for_update: bool = False,
) -> list[Item]:
    if not item_ids:
        return []
    criteria = (
        Item.owner_id == owner_id,
        Item.is_deleted.is_(False),
        Item.id.in_(item_ids),
    )
    stmt = select(Item).where(*criteria).options(*_load_options())
    if for_update:
        if session.get_bind().dialect.name == "sqlite":
            # SQLite omits FOR UPDATE. Acquire its write lock before reading the
            # version, without advancing updated_at on a rejected request.
            await session.execute(
                update(Item.__table__).where(*criteria).values(updated_at=Item.updated_at)
            )
        # A stable lock order also serializes overlapping bulk edits.
        stmt = stmt.order_by(Item.id).with_for_update().execution_options(populate_existing=True)
    return list((await session.execute(stmt)).scalars().all())


def _soonest_expiry_subquery():
    """每個 item 的最急到期（未耗盡批次）；單一聚合子查詢、走 (item_id,is_depleted) 索引。

    列表聚合走單一 SQL，杜絕對每個 item 逐列查詢（Phase 22 驗收 3）。
    """
    return (
        select(func.min(ItemBatch.expiry_date))
        .where(
            ItemBatch.item_id == Item.id,
            ItemBatch.is_depleted.is_(False),
        )
        .correlate(Item)
        .scalar_subquery()
    )


async def count_items_in_locations(
    session: AsyncSession, owner_id: UUID, location_ids: list[int]
) -> int:
    """指定位置（含多個）下的未刪除物品數（Phase 36 位置標籤用）。"""
    if not location_ids:
        return 0
    stmt = select(func.count(Item.id)).where(
        visible_item(owner_id),
        Item.is_deleted.is_(False),
        Item.location_id.in_(location_ids),
    )
    return int((await session.execute(stmt)).scalar_one())


async def list_by_barcode(
    session: AsyncSession, owner_id: UUID, code: str
) -> list[Item]:
    """內查：owner 範圍、canonical 精確比對（同條碼可多件）。"""
    stmt = (
        select(Item).where(Item.is_deleted.is_(False), visible_item(owner_id), Item.barcode == code)
        .order_by(Item.name.asc(), Item.created_at.desc())
        .options(*_load_options())
    )
    return list((await session.execute(stmt)).scalars().all())


async def list_paginated(
    session: AsyncSession,
    owner_ids,
    *,
    q: str | None,
    category_id: int | None,
    location_ids: list[int] | None,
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
    visibility=None,
    low_stock: bool | None = None,
    unplaced: bool | None = None,
    viewer_id: UUID | None = None,
    names_only: bool = False,
) -> tuple[list[tuple[Item, date | None]], int]:
    base = (
        _base_query(owner_ids) if visibility is None
        else select(Item).where(Item.is_deleted.is_(False), *visibility)
    )
    soonest = _soonest_expiry_subquery()

    if q and names_only:
        # 結果會交給外部的 AI 助理：只比對看得到的名稱。比對備註或條碼的話，「有沒有結果」就能猜出內容。
        base = base.where(or_(Item.name.icontains(q, autoescape=True), alias_match(q)))
    elif q:
        like = f"%{q}%"
        base = base.where(
            or_(
                Item.name.ilike(like),
                Item.description.ilike(like),
                Item.barcode.ilike(like),
                alias_match(q),
                # 備註：對檢視者隱藏的備註不能被搜尋猜出內容。
                and_(
                    Item.notes.ilike(like),
                    or_(Item.hide_notes.is_(False), Item.owner_id == viewer_id)
                    if viewer_id is not None else Item.hide_notes.is_(False),
                ),
                # 標籤名稱（含家人掛在共享物品上的標籤）。
                Item.id.in_(
                    select(item_tags.c.item_id)
                    .join(Tag, Tag.id == item_tags.c.tag_id)
                    .where(Tag.name.ilike(like))
                ),
            )
        )
    if category_id is not None:
        base = base.where(Item.category_id == category_id)
    if location_ids is not None:
        # 空集合（例如無子孫的）→ 明確無結果，避免退化成「不篩選」
        base = base.where(Item.location_id.in_(location_ids or [-1]))
    if warehouse_id is not None:
        base = base.where(Item.warehouse_id == warehouse_id)
    if tag_ids:
        # 標籤各人各有一份；家人以同名標籤標記的共享物品也要篩得到，所以以名稱比對。
        # 外層已限制在可見物品，這裡只決定「哪些標籤算同一個」。
        if viewer_id is None:
            matching = Tag.id.in_(tag_ids)
        else:
            # 只認查詢者自己的標籤、或掛在他看得到的物品上的標籤。別人的標籤 id 不能拿來
            # 反查名稱（否則「用某個 id 篩選，結果出現我那件同名標籤的物品」就洩漏了名稱）。
            tagged, named = aliased(Item), aliased(Tag)
            known = or_(
                named.owner_id == viewer_id,
                named.id.in_(
                    select(item_tags.c.tag_id)
                    .join(tagged, tagged.id == item_tags.c.item_id)
                    .where(
                        tagged.is_deleted.is_(False),
                        or_(
                            tagged.owner_id == viewer_id,
                            tagged.household_id.in_(group_id_query(viewer_id)),
                        ),
                    )
                ),
            )
            matching = Tag.name.in_(select(named.name).where(named.id.in_(tag_ids), known))
        base = base.where(
            Item.id.in_(
                select(item_tags.c.item_id)
                .join(Tag, Tag.id == item_tags.c.tag_id)
                .where(matching)
            )
        )
    if favorite is not None:
        base = base.where(Item.is_favorite.is_(favorite))
    if loan is not None:
        # Phase 34：借出狀態篩選（僅未歸還的借出紀錄）
        active = select(ItemLoan.item_id).where(ItemLoan.returned_at.is_(None))
        if loan == "overdue":
            active = active.where(
                ItemLoan.expected_return.is_not(None),
                ItemLoan.expected_return < today_taipei(),
            )
        base = base.where(Item.id.in_(active))
    if unplaced is not None:
        base = base.where(Item.location_id.is_(None) if unplaced else Item.location_id.is_not(None))
    if low_stock is not None:
        # 與儀表板「庫存不足」同一個定義：有設門檻且數量低於門檻。
        below = and_(Item.min_quantity.is_not(None), Item.quantity < Item.min_quantity)
        base = base.where(below if low_stock else ~below)
    if min_quantity is not None:
        base = base.where(Item.quantity >= min_quantity)
    if max_quantity is not None:
        base = base.where(Item.quantity <= max_quantity)
    if expiry == "expired":
        base = base.where(soonest < today_taipei())
    elif expiry == "expiring_soon":
        today = today_taipei()
        base = base.where(
            soonest.is_not(None),
            soonest >= today,
            soonest <= today + timedelta(days=EXPIRING_SOON_DAYS),
        )

    total_stmt = select(func.count()).select_from(base.subquery())
    total = (await session.execute(total_stmt)).scalar_one()

    stmt = base.add_columns(soonest.label("soonest_expiry"))
    if sort == "expiry_asc":
        stmt = stmt.order_by(
            case((soonest.is_(None), 1), else_=0),
            soonest.asc(),
            Item.created_at.desc(),
        )
    elif sort == "name_asc":
        stmt = stmt.order_by(Item.name.asc(), Item.id.asc())
    elif sort == "name_desc":
        stmt = stmt.order_by(Item.name.desc(), Item.id.asc())
    elif sort == "quantity_asc":
        stmt = stmt.order_by(Item.quantity.asc(), Item.name.asc(), Item.id.asc())
    elif sort == "quantity_desc":
        stmt = stmt.order_by(Item.quantity.desc(), Item.name.asc(), Item.id.asc())
    elif sort == "updated_desc":
        stmt = stmt.order_by(Item.updated_at.desc(), Item.id.asc())
    else:
        # `created_desc`（預設）與舊行為相同
        stmt = stmt.order_by(Item.created_at.desc())
    stmt = (
        stmt.offset((page - 1) * per_page)
        .limit(per_page)
        .options(*_load_options())
    )
    rows = list((await session.execute(stmt)).all())
    return rows, total


async def create(session: AsyncSession, item: Item) -> Item:
    session.add(item)
    await session.commit()
    stmt = select(Item).where(Item.id == item.id).options(*_load_options())
    return (await session.execute(stmt)).scalar_one()


async def save(session: AsyncSession, item: Item) -> Item:
    await session.flush()
    # Changing a foreign key does not refresh an already-loaded ORM relationship.
    stmt = (
        select(Item).where(Item.id == item.id).options(*_load_options())
        .execution_options(populate_existing=True)
    )
    saved = (await session.execute(stmt)).scalar_one()
    await session.commit()
    return saved


async def soft_delete(session: AsyncSession, item: Item) -> None:
    item.is_deleted = True
    await session.commit()


async def list_deleted(
    session: AsyncSession, user_id: UUID, *, page: int, per_page: int
) -> tuple[list[Item], int]:
    """回收站：自己的，加上自己管理的家庭共用的。"""
    criteria = (visible_item(user_id, admin=True), Item.is_deleted.is_(True), Item.merged_into_id.is_(None))
    total = await session.scalar(select(func.count()).select_from(Item).where(*criteria))
    rows = await session.scalars(
        select(Item).where(*criteria).options(*_load_options())
        .order_by(Item.updated_at.desc(), Item.id)
        .offset((page - 1) * per_page).limit(per_page)
    )
    return list(rows), total or 0


async def restore_deleted(session: AsyncSession, user_id: UUID, item_id: UUID) -> bool:
    restored = await session.scalar(
        update(Item)
        .where(
            Item.id == item_id, visible_item(user_id, admin=True),
            Item.is_deleted.is_(True), Item.merged_into_id.is_(None),
        )
        .values(is_deleted=False)
        .returning(Item.id)
        .execution_options(synchronize_session=False)
    )
    await session.commit()
    return restored is not None
