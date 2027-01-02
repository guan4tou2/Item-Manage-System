from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.clock import days_left, expiry_status, today_taipei
from app.models.category import Category
from app.models.expiry_alert import ExpiryAlert
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.item_history import ItemVersion, QuantityLog
from app.models.loan import ItemLoan
from app.models.location import Location
from app.models.tag import Tag, item_tags
from app.models.warehouse import Warehouse
from app.repositories.valuation import item_unpriced, item_value
from app.services.household_service import visible_item, visible_taxonomy


def _scope(user_id: UUID):
    """統計範圍＝物品列表的可見範圍：本人的物品，加上所屬家庭共享的物品。"""
    return visible_item(user_id)


def _value_scope(user_id: UUID):
    """估值範圍：可見物品中成本對此人公開者（他人隱藏成本的物品不列入估值）。"""
    return and_(visible_item(user_id), or_(Item.owner_id == user_id, Item.hide_cost.is_(False)))


async def overview(session: AsyncSession, owner_id: UUID) -> dict[str, int]:
    item_stmt = select(
        func.count(Item.id),
        func.coalesce(func.sum(Item.quantity), 0),
    ).where(_scope(owner_id), Item.is_deleted.is_(False))
    total_items, total_quantity = (await session.execute(item_stmt)).one()

    total_categories = (await session.execute(
        select(func.count(Category.id)).where(visible_taxonomy(Category, owner_id))
    )).scalar_one()
    total_locations = (await session.execute(
        select(func.count(Location.id)).where(visible_taxonomy(Location, owner_id))
    )).scalar_one()
    total_tags = (await session.execute(
        select(func.count(Tag.id)).where(Tag.owner_id == owner_id)
    )).scalar_one()
    total_warehouses = (await session.execute(
        select(func.count(Warehouse.id)).where(Warehouse.owner_id == owner_id)
    )).scalar_one()

    low_stock_items = (await session.execute(
        select(func.count(Item.id)).where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            Item.min_quantity.is_not(None),
            Item.quantity < Item.min_quantity,
        )
    )).scalar_one()

    active_loans = (await session.execute(
        select(func.count(ItemLoan.id))
        .select_from(ItemLoan)
        .join(Item, Item.id == ItemLoan.item_id)
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            ItemLoan.returned_at.is_(None),
        )
    )).scalar_one()

    return {
        "total_items": int(total_items),
        "total_quantity": int(total_quantity),
        "total_categories": int(total_categories),
        "total_locations": int(total_locations),
        "total_tags": int(total_tags),
        "total_warehouses": int(total_warehouses),
        "low_stock_items": int(low_stock_items),
        "active_loans": int(active_loans),
    }


async def by_category(session: AsyncSession, owner_id: UUID) -> list[dict]:
    cat = aliased(Category)
    stmt = (
        select(
            Item.category_id,
            cat.name,
            func.count(Item.id).label("count"),
        )
        .select_from(Item)
        .outerjoin(cat, cat.id == Item.category_id)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .group_by(Item.category_id, cat.name)
        .order_by(func.count(Item.id).desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        {"category_id": r.category_id, "name": r.name, "count": int(r.count)}
        for r in rows
    ]


async def by_location(session: AsyncSession, owner_id: UUID) -> list[dict]:
    """各位置節點的**直接**物品數（label 由 service 以樹路徑組裝）。"""
    loc = aliased(Location)
    stmt = (
        select(Item.location_id, func.count(Item.id).label("count"))
        .select_from(Item)
        .outerjoin(loc, loc.id == Item.location_id)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .group_by(Item.location_id)
        .order_by(func.count(Item.id).desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        {"location_id": r.location_id, "count": int(r.count)}
        for r in rows
    ]


async def by_tag(session: AsyncSession, owner_id: UUID, *, limit: int) -> list[dict]:
    """可見物品的標籤分布。家人各自的同名標籤合併成一列，id 優先用本人的標籤。"""
    stmt = (
        select(Tag.id, Tag.name, Tag.owner_id, func.count(item_tags.c.item_id).label("count"))
        .select_from(Tag)
        .join(item_tags, item_tags.c.tag_id == Tag.id)
        .join(Item, Item.id == item_tags.c.item_id)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .group_by(Tag.id, Tag.name, Tag.owner_id)
    )
    merged: dict[str, dict] = {}
    for r in (await session.execute(stmt)).all():
        bucket = merged.setdefault(r.name, {"tag_id": r.id, "name": r.name, "count": 0, "own": False})
        bucket["count"] += int(r.count)
        if r.owner_id == owner_id and not bucket["own"]:
            bucket["tag_id"], bucket["own"] = r.id, True
    rows = sorted(merged.values(), key=lambda bucket: (-bucket["count"], bucket["name"]))[:limit]
    return [{"tag_id": r["tag_id"], "name": r["name"], "count": r["count"]} for r in rows]


async def recent_items(session: AsyncSession, owner_id: UUID, *, limit: int) -> list[Item]:
    stmt = (
        select(Item)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .order_by(Item.created_at.desc())
        .limit(limit)
        .options(
            selectinload(Item.tags),
            selectinload(Item.category),
            selectinload(Item.location),
            selectinload(Item.owner),
        )
    )
    return list((await session.execute(stmt)).scalars().all())


async def by_warehouse(session: AsyncSession, owner_id: UUID) -> list[dict]:
    wh = aliased(Warehouse)
    stmt = (
        select(
            Item.warehouse_id,
            wh.name,
            func.count(Item.id).label("count"),
        )
        .select_from(Item)
        .outerjoin(wh, wh.id == Item.warehouse_id)
        # 倉庫是個人設定，不跨帳號彙總。
        .where(Item.owner_id == owner_id, Item.is_deleted.is_(False))
        .group_by(Item.warehouse_id, wh.name)
        .order_by(func.count(Item.id).desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        {
            "warehouse_id": r.warehouse_id,
            "name": r.name,
            "count": int(r.count),
        }
        for r in rows
    ]


async def low_stock(
    session: AsyncSession, owner_id: UUID, *, limit: int
) -> list[dict]:
    stmt = (
        select(
            Item.id,
            Item.name,
            Item.quantity,
            Item.min_quantity,
        )
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            Item.min_quantity.is_not(None),
            Item.quantity < Item.min_quantity,
        )
        .order_by((Item.min_quantity - Item.quantity).desc(), Item.name)
        .limit(limit)
    )
    rows = (await session.execute(stmt)).all()
    return [
        {
            "item_id": r.id,
            "name": r.name,
            "quantity": int(r.quantity),
            "min_quantity": int(r.min_quantity),
            "deficit": int(r.min_quantity) - int(r.quantity),
        }
        for r in rows
    ]


async def active_loans(
    session: AsyncSession, owner_id: UUID, *, limit: int
) -> list[dict]:
    today = date.today()
    stmt = (
        select(
            ItemLoan.id,
            ItemLoan.item_id,
            Item.name,
            ItemLoan.borrower_label,
            ItemLoan.lent_at,
            ItemLoan.expected_return,
        )
        .select_from(ItemLoan)
        .join(Item, Item.id == ItemLoan.item_id)
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            ItemLoan.returned_at.is_(None),
        )
        .order_by(
            ItemLoan.expected_return.is_(None),  # non-null first
            ItemLoan.expected_return.asc(),
            ItemLoan.lent_at.asc(),
        )
        .limit(limit)
    )
    rows = (await session.execute(stmt)).all()
    out = []
    for r in rows:
        overdue = bool(r.expected_return and r.expected_return < today)
        out.append({
            "loan_id": r.id,
            "item_id": r.item_id,
            "item_name": r.name,
            "borrower_label": r.borrower_label,
            "lent_at": r.lent_at,
            "expected_return": r.expected_return,
            "is_overdue": overdue,
        })
    return out


async def trend_daily(
    session: AsyncSession, owner_id: UUID, *, days: int
) -> list[dict]:
    """Count items created per day over the last `days` days (inclusive today).

    Returns a dense series: every day gets an entry even if count is 0.
    """
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=days - 1)
    start_dt = datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc)

    stmt = (
        select(
            func.date(Item.created_at).label("day"),
            func.count(Item.id).label("count"),
        )
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            Item.created_at >= start_dt,
        )
        .group_by(func.date(Item.created_at))
    )
    rows = (await session.execute(stmt)).all()
    counts: dict[date, int] = {}
    for r in rows:
        day_val = r.day
        if isinstance(day_val, str):
            day_val = date.fromisoformat(day_val)
        elif isinstance(day_val, datetime):
            day_val = day_val.date()
        counts[day_val] = int(r.count)

    out: list[dict] = []
    for i in range(days):
        d = start + timedelta(days=i)
        out.append({"day": d, "count": counts.get(d, 0)})
    return out


def activity_reason(reason: str | None) -> tuple[str | None, str | None]:
    """數量紀錄的內部原因 → (穩定代碼, 附註)。

    內部原因帶有批次 id（`batch:add:<uuid>`）或盤點名稱；前端用代碼顯示在地化文字，
    不必把原始字串攤給使用者。不認得的（使用者自填）原因放在附註。
    """
    if not reason:
        return None, None
    head, _, tail = reason.partition(":")
    if head == "batch":
        return f"batch:{tail.partition(':')[0]}", None
    if head == "stocktake":
        return "stocktake", tail or None
    if head == "inventory" and tail:
        return reason, None
    if reason == "shopping_receipt":
        return "inventory:shopping_receipt", None
    return "other", reason


async def recent_activity(
    session: AsyncSession, owner_id: UUID, *, limit: int
) -> list[dict]:
    """Merge quantity logs + loan events + item version snapshots into one feed."""
    entries: list[dict] = []

    qstmt = (
        select(
            QuantityLog.created_at,
            QuantityLog.item_id,
            Item.name,
            QuantityLog.old_quantity,
            QuantityLog.new_quantity,
            QuantityLog.reason,
        )
        .select_from(QuantityLog)
        .join(Item, Item.id == QuantityLog.item_id)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .order_by(QuantityLog.created_at.desc())
        .limit(limit)
    )
    for r in (await session.execute(qstmt)).all():
        delta = r.new_quantity - r.old_quantity
        sign = "+" if delta > 0 else ""
        reason_suffix = f"（{r.reason}）" if r.reason else ""
        code, note = activity_reason(r.reason)
        entries.append({
            "kind": "quantity",
            "at": r.created_at,
            "item_id": r.item_id,
            "item_name": r.name,
            "summary": f"{r.name} {sign}{delta}{reason_suffix}",
            "delta": delta,
            "reason": code,
            "detail": note,
        })

    lstmt_out = (
        select(
            ItemLoan.lent_at,
            ItemLoan.item_id,
            Item.name,
            ItemLoan.borrower_label,
        )
        .select_from(ItemLoan)
        .join(Item, Item.id == ItemLoan.item_id)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .order_by(ItemLoan.lent_at.desc())
        .limit(limit)
    )
    for r in (await session.execute(lstmt_out)).all():
        # 摘要不含動詞：動作由 kind 表示，前端依語系顯示「借出／歸還／變更」。
        borrower_suffix = f"（{r.borrower_label}）" if r.borrower_label else ""
        entries.append({
            "kind": "loan_out",
            "at": r.lent_at,
            "item_id": r.item_id,
            "item_name": r.name,
            "summary": f"{r.name}{borrower_suffix}",
            "detail": r.borrower_label,
        })

    lstmt_back = (
        select(
            ItemLoan.returned_at,
            ItemLoan.item_id,
            Item.name,
        )
        .select_from(ItemLoan)
        .join(Item, Item.id == ItemLoan.item_id)
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            ItemLoan.returned_at.is_not(None),
        )
        .order_by(ItemLoan.returned_at.desc())
        .limit(limit)
    )
    for r in (await session.execute(lstmt_back)).all():
        entries.append({
            "kind": "loan_return",
            "at": r.returned_at,
            "item_id": r.item_id,
            "item_name": r.name,
            "summary": r.name,
        })

    vstmt = (
        select(
            ItemVersion.created_at,
            ItemVersion.item_id,
            Item.name,
        )
        .select_from(ItemVersion)
        .join(Item, Item.id == ItemVersion.item_id)
        .where(_scope(owner_id), Item.is_deleted.is_(False))
        .order_by(ItemVersion.created_at.desc())
        .limit(limit)
    )
    for r in (await session.execute(vstmt)).all():
        entries.append({
            "kind": "item_version",
            "at": r.created_at,
            "item_id": r.item_id,
            "item_name": r.name,
            "summary": r.name,
        })

    entries.sort(key=lambda e: e["at"], reverse=True)
    return entries[:limit]


async def expiry(
    session: AsyncSession, owner_id: UUID, *, days: int, limit: int = 10
) -> dict:
    """到期統計（Phase 22）：單一聚合子查詢取每物品最急到期。

    範圍比照 `low_stock`（本人可見、未刪除）；`days` 為 expiring 視窗
    （today ≤ soonest ≤ today+days）；`items` 為視窗內（含已過期）soonest
    最早前 `limit` 筆。全程固定三個查詢（＋Phase 24 `reminded_today`
    EXISTS），不得 per-item 查詢。
    """
    today = today_taipei()
    horizon = today + timedelta(days=days)
    soonest = (
        select(func.min(ItemBatch.expiry_date))
        .where(
            ItemBatch.item_id == Item.id,
            ItemBatch.is_depleted.is_(False),
        )
        .correlate(Item)
        .scalar_subquery()
    )

    counts_stmt = (
        select(
            func.coalesce(func.sum(case((soonest < today, 1), else_=0)), 0),
            func.coalesce(
                func.sum(
                    case((and_(soonest >= today, soonest <= horizon), 1), else_=0)
                ),
                0,
            ),
        )
        .select_from(Item)
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            soonest.is_not(None),
        )
    )
    expired_count, expiring_count = (await session.execute(counts_stmt)).one()

    items_stmt = (
        select(Item.id, Item.name, Item.quantity, soonest.label("soonest_expiry"))
        .where(
            _scope(owner_id),
            Item.is_deleted.is_(False),
            soonest.is_not(None),
            soonest <= horizon,
        )
        .order_by(soonest.asc(), Item.name)
        .limit(limit)
    )
    rows = (await session.execute(items_stmt)).all()

    # 「今天已彙總提醒」：該 owner 的批次今日有任一 expiry_alerts（不限物品
    # 刪除狀態——提醒確實發生過）。常數查詢，不隨列數成長。
    reminded_stmt = (
        select(ExpiryAlert.id)
        .join(ItemBatch, ItemBatch.id == ExpiryAlert.batch_id)
        .join(Item, Item.id == ItemBatch.item_id)
        .where(_scope(owner_id), ExpiryAlert.sent_on == today)
        .limit(1)
    )
    reminded_today = (
        await session.execute(reminded_stmt)
    ).scalar_one_or_none() is not None

    return {
        "expired_count": int(expired_count),
        "expiring_count": int(expiring_count),
        "reminded_today": reminded_today,
        "items": [
            {
                "item_id": r.id,
                "name": r.name,
                "quantity": int(r.quantity),
                "soonest_expiry": r.soonest_expiry,
                "days_left": days_left(r.soonest_expiry, today=today),
                "status": expiry_status(r.soonest_expiry, today=today),
            }
            for r in rows
        ],
    }


# ---------- 庫存估值（Phase 27） -----------------------------------------

def _value_expr():
    """依共用物品估值定義加總。"""
    return func.coalesce(func.sum(item_value()), 0)


async def value_totals(session: AsyncSession, owner_id: UUID) -> dict:
    stmt = (
        select(
            _value_expr().label("total_value"),
            func.count(Item.id).label("total_items"),
            func.coalesce(
                func.sum(case((item_unpriced(), 1), else_=0)), 0
            ).label("unpriced_items"),
        )
        .select_from(Item)
        .where(_value_scope(owner_id), Item.is_deleted.is_(False))
    )
    row = (await session.execute(stmt)).one()
    total_items = int(row.total_items)
    unpriced_items = int(row.unpriced_items)
    return {
        "total_value": row.total_value,
        "total_items": total_items,
        "unpriced_items": unpriced_items,
        "priced_items": total_items - unpriced_items,
    }


async def value_by_category(session: AsyncSession, owner_id: UUID) -> list[dict]:
    cat = aliased(Category)
    stmt = (
        select(
            Item.category_id,
            cat.name,
            _value_expr().label("value"),
            func.count(Item.id).label("count"),
        )
        .select_from(Item)
        .outerjoin(cat, cat.id == Item.category_id)
        .where(_value_scope(owner_id), Item.is_deleted.is_(False))
        .group_by(Item.category_id, cat.name)
        .order_by(_value_expr().desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        {
            "category_id": r.category_id,
            "name": r.name,
            "value": r.value,
            "count": int(r.count),
        }
        for r in rows
    ]


async def value_by_location(session: AsyncSession, owner_id: UUID) -> list[dict]:
    """各位置節點的估值（label 由 service 以樹路徑組裝）。"""
    stmt = (
        select(
            Item.location_id,
            _value_expr().label("value"),
            func.count(Item.id).label("count"),
        )
        .select_from(Item)
        .where(_value_scope(owner_id), Item.is_deleted.is_(False))
        .group_by(Item.location_id)
        .order_by(_value_expr().desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        {"location_id": r.location_id, "value": r.value, "count": int(r.count)}
        for r in rows
    ]


async def value_by_warehouse(session: AsyncSession, owner_id: UUID) -> list[dict]:
    wh = aliased(Warehouse)
    stmt = (
        select(
            Item.warehouse_id,
            wh.name,
            _value_expr().label("value"),
            func.count(Item.id).label("count"),
        )
        .select_from(Item)
        .outerjoin(wh, wh.id == Item.warehouse_id)
        # 倉庫是個人設定，不跨帳號彙總。
        .where(Item.owner_id == owner_id, Item.is_deleted.is_(False))
        .group_by(Item.warehouse_id, wh.name)
        .order_by(_value_expr().desc())
    )
    rows = (await session.execute(stmt)).all()
    return [
        {
            "warehouse_id": r.warehouse_id,
            "name": r.name,
            "value": r.value,
            "count": int(r.count),
        }
        for r in rows
    ]
