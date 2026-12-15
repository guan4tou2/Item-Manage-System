from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import and_, case, func, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.clock import TAIPEI, today_taipei
from app.db.base import _utcnow
from app.db.session import get_db
from app.models.category import Category
from app.models.customization import CustomField, ItemCustomValue
from app.models.group import Group
from app.models.image import Image
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.loan import ItemLoan
from app.models.location import Location
from app.models.stocktake import Stocktake, StocktakeItem
from app.models.tag import Tag, item_tags
from app.models.user import User
from app.models.warehouse import Warehouse

router = APIRouter(prefix="/api/inventory-review", tags=["inventory-review"])
Db = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]
StaleDays = Annotated[int, Query(ge=1, le=3650)]
Issue = Literal[
    "broken_links", "quantity_anomaly", "duplicate_barcode", "missing_location",
    "missing_category", "missing_photo", "never_counted", "stale_count",
]
IssueFilter = Literal[
    "all", "broken_links", "quantity_anomaly", "duplicate_barcode", "missing_location",
    "missing_category", "missing_photo", "never_counted", "stale_count",
]
CountState = Literal["never", "stale", "recent"]
TimestampSource = Literal["online", "offline", "recorded"]
LinkIssue = Literal["location", "category", "photo", "warehouse", "household", "tag", "custom_field"]
QuantityIssue = Literal["stock_settings", "batch_mismatch", "loan_overstock"]


class Verification(BaseModel):
    counted_on: date | None
    at: datetime | None
    recorded_at: datetime | None
    source: TimestampSource | None
    state: CountState
    days_since: int | None
    stale_days: int


class ReviewItem(BaseModel):
    id: UUID
    name: str
    barcode: str | None
    quantity: int
    unit: str
    issues: list[Issue]
    broken_links: list[LinkIssue]
    quantity_anomalies: list[QuantityIssue]
    verification: Verification


class InventoryReviewRead(BaseModel):
    items: list[ReviewItem]
    counts: dict[IssueFilter, int]
    page: int
    per_page: int
    total: int
    stale_days: int


def _owned_active(owner_id: UUID):
    return Item.owner_id == owner_id, Item.is_deleted.is_(False)


def _verified_counts(owner_id: UUID, now: datetime, item_id: UUID | None = None):
    effective_at = func.coalesce(StocktakeItem.counted_at, StocktakeItem.scanned_at)
    stmt = (
        select(
            StocktakeItem.item_id, effective_at.label("at"),
            StocktakeItem.scanned_at.label("recorded_at"),
            func.coalesce(StocktakeItem.count_source, "recorded").label("source"),
            func.row_number().over(
                partition_by=StocktakeItem.item_id,
                order_by=(
                    effective_at.desc(), StocktakeItem.counted_at.is_not(None).desc(),
                    Stocktake.completed_at.desc(), StocktakeItem.id.desc(),
                ),
            ).label("rank"),
        )
        .join(Stocktake, Stocktake.id == StocktakeItem.stocktake_id)
        .join(Item, Item.id == StocktakeItem.item_id)
        .where(
            *_owned_active(owner_id), Stocktake.status == "completed",
            Stocktake.completed_at <= now, StocktakeItem.scanned_at <= Stocktake.completed_at,
            StocktakeItem.scanned_at >= Stocktake.started_at,
            effective_at >= Stocktake.started_at, effective_at <= StocktakeItem.scanned_at,
            StocktakeItem.expected_quantity >= 0, StocktakeItem.actual_quantity >= 0,
            or_(
                and_(Stocktake.household_id.is_(None), Stocktake.owner_id == owner_id),
                and_(Item.household_id.is_not(None), Stocktake.household_id == Item.household_id),
            ),
        )
    )
    if item_id is not None:
        stmt = stmt.where(Item.id == item_id)
    return stmt.cte("ranked_inventory_counts")


def _verification(
    at: datetime | None, recorded_at: datetime | None, source: TimestampSource | None,
    today: date, threshold: int,
) -> Verification:
    if at is None or recorded_at is None:
        return Verification(
            counted_on=None, at=None, recorded_at=None, source=None,
            state="never", days_since=None, stale_days=threshold,
        )
    at = at.replace(tzinfo=at.tzinfo or UTC).astimezone(UTC)
    recorded_at = recorded_at.replace(tzinfo=recorded_at.tzinfo or UTC).astimezone(UTC)
    counted_on = at.astimezone(TAIPEI).date()
    days_since = (today - counted_on).days
    return Verification(
        counted_on=counted_on, at=at, recorded_at=recorded_at, source=source,
        state="stale" if days_since >= threshold else "recent", days_since=days_since, stale_days=threshold,
    )


@router.get("/items/{item_id}/verification")
async def verification(item_id: UUID, session: Db, user: Actor, stale_days: StaleDays = 90) -> Verification:
    now = _utcnow()
    counts = _verified_counts(user.id, now, item_id)
    stmt = (
        select(counts.c.at, counts.c.recorded_at, counts.c.source)
        .select_from(Item)
        .outerjoin(counts, and_(counts.c.item_id == Item.id, counts.c.rank == 1))
        .where(Item.id == item_id, *_owned_active(user.id))
    )
    row = (await session.execute(stmt)).one_or_none()
    if row is None:
        raise HTTPException(404, "item_not_found")
    return _verification(row.at, row.recorded_at, row.source, today_taipei(now), stale_days)


def _failed_owned_link(ref, target):
    return and_(
        ref.is_not(None),
        not_(select(target.id).where(target.id == ref, target.owner_id == Item.owner_id).correlate(Item).exists()),
    )


def _broken_links():
    return {
        "location": _failed_owned_link(Item.location_id, Location),
        "category": _failed_owned_link(Item.category_id, Category),
        "photo": _failed_owned_link(Item.image_id, Image),
        "warehouse": _failed_owned_link(Item.warehouse_id, Warehouse),
        "household": and_(Item.household_id.is_not(None), not_(
            select(Group.id).where(Group.id == Item.household_id).correlate(Item).exists()
        )),
        "tag": (
            select(item_tags.c.item_id)
            .outerjoin(Tag, Tag.id == item_tags.c.tag_id)
            .where(item_tags.c.item_id == Item.id, or_(Tag.id.is_(None), Tag.owner_id != Item.owner_id))
            .correlate(Item).exists()
        ),
        "custom_field": (
            select(ItemCustomValue.item_id)
            .outerjoin(CustomField, CustomField.id == ItemCustomValue.custom_field_id)
            .where(ItemCustomValue.item_id == Item.id, or_(CustomField.id.is_(None), CustomField.owner_id != Item.owner_id))
            .correlate(Item).exists()
        ),
    }


def _quantity_anomalies():
    active_batch_sum = select(func.coalesce(func.sum(ItemBatch.quantity), 0)).where(
        ItemBatch.item_id == Item.id, ItemBatch.is_depleted.is_(False),
    ).correlate(Item).scalar_subquery()
    bad_batch = select(ItemBatch.id).where(
        ItemBatch.item_id == Item.id,
        or_(ItemBatch.quantity < 0, ItemBatch.is_depleted.is_distinct_from(ItemBatch.quantity == 0)),
    ).correlate(Item).exists()
    live_loan_sum = select(func.coalesce(func.sum(ItemLoan.quantity - ItemLoan.returned_quantity), 0)).where(
        ItemLoan.item_id == Item.id, ItemLoan.returned_at.is_(None),
    ).correlate(Item).scalar_subquery()
    return {
        "stock_settings": or_(
            Item.quantity < 0, Item.quantity > 2_147_483_647, Item.min_quantity < 0, Item.target_quantity < 0,
            Item.pack_size < 1, Item.target_quantity < Item.min_quantity,
            and_(Item.measure_label.is_(None), Item.measure_factor.is_not(None)),
            and_(Item.measure_label.is_not(None), Item.measure_factor.is_(None)),
            Item.measure_factor < 1,
        ),
        "batch_mismatch": or_(
            and_(Item.track_batches.is_(True), Item.quantity != active_batch_sum),
            and_(Item.track_batches.is_(False), active_batch_sum != 0),
            bad_batch,
        ),
        "loan_overstock": live_loan_sum > Item.quantity,
    }


@router.get("")
async def review(
    session: Db, user: Actor,
    issue: IssueFilter = "all", stale_days: StaleDays = 90,
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    per_page: Annotated[int, Query(ge=1, le=100)] = 20,
) -> InventoryReviewRead:
    now = _utcnow()
    today = today_taipei(now)
    next_day = today - timedelta(days=stale_days - 1)
    cutoff = datetime.combine(next_day, time.min, TAIPEI).astimezone(UTC)
    verified = _verified_counts(user.id, now)
    repeated = (
        select(Item.barcode).where(*_owned_active(user.id), Item.barcode.is_not(None), Item.barcode != "")
        .group_by(Item.barcode).having(func.count() > 1)
    )
    links = _broken_links()
    amounts = _quantity_anomalies()
    checks = {
        "broken_links": or_(*links.values()),
        "quantity_anomaly": or_(*amounts.values()),
        "duplicate_barcode": Item.barcode.in_(repeated),
        "missing_location": Item.location_id.is_(None),
        "missing_category": Item.category_id.is_(None),
        "missing_photo": Item.image_id.is_(None),
        "never_counted": verified.c.at.is_(None),
        "stale_count": verified.c.at < cutoff,
    }
    raw = (
        select(
            Item.id, Item.name, Item.barcode, Item.quantity, Item.unit,
            verified.c.at, verified.c.recorded_at, verified.c.source,
            *(expr.label(key) for key, expr in checks.items()),
            *(expr.label(f"link_{key}") for key, expr in links.items()),
            *(expr.label(f"amount_{key}") for key, expr in amounts.items()),
        )
        .outerjoin(verified, and_(verified.c.item_id == Item.id, verified.c.rank == 1))
        .where(*_owned_active(user.id))
        .cte("inventory_review_rows")
    )
    filters = {key: raw.c[key].is_(True) for key in checks}
    filters["all"] = or_(*filters.values())
    counts = (await session.execute(select(*(
        func.count(case((condition, 1))).label(key) for key, condition in filters.items()
    )).select_from(raw))).mappings().one()
    stmt = (
        select(raw).where(filters[issue])
        .order_by(
            case((filters["broken_links"], 0), (filters["quantity_anomaly"], 1),
                 (filters["duplicate_barcode"], 2), else_=3),
            raw.c.at.asc().nulls_first(), raw.c.name, raw.c.id,
        ).limit(per_page).offset((page - 1) * per_page)
    )
    rows = (await session.execute(stmt)).mappings().all()
    return InventoryReviewRead(
        items=[ReviewItem(
            id=row.id, name=row.name, barcode=row.barcode, quantity=row.quantity, unit=row.unit,
            issues=[key for key in checks if row[key]],
            broken_links=[key for key in links if row[f"link_{key}"]],
            quantity_anomalies=[key for key in amounts if row[f"amount_{key}"]],
            verification=_verification(row.at, row.recorded_at, row.source, today, stale_days),
        ) for row in rows],
        counts=dict(counts), page=page, per_page=per_page, total=counts[issue], stale_days=stale_days,
    )
