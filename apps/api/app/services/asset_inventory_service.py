"""Phase 58：財產清冊匯出（保險理賠／搬家用）的資料組裝與 CSV。

權限口徑（與既有 API 完全一致，不另開讀取面）：

- 列範圍：`scope="mine"` 只含本人擁有的物品；`scope="visible"` 另含
  `household_service.visible_item` 判定可見的家庭共享物品。
- 資產檔案（品牌／型號／序號／購買資訊）沿用 `/api/living/assets/{item_id}`
  的擁有者限定：只在「物品擁有者＝請求者」且該列 `asset_files.owner_id＝請求者`
  時讀取；他人共享物品的這些欄位一律留白。
- 估值沿用 `repositories.valuation.item_value`（Phase 49 D3），並套用月報的
  成本可見規則：他人物品 `hide_cost` 時不輸出金額、不計入合計、也不參與
  最低估值篩選（避免由篩選結果反推金額）。
- 照片沿用 `images_service.get_visible` 的條件：圖片擁有者須為物品擁有者。
- 保固取自 `home_records`（kind=warranty），與 `/api/home/records` 的可見範圍相同。
"""
from __future__ import annotations

import csv
import io
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.clock import TAIPEI, today_taipei
from app.models.asset import AssetFile
from app.models.category import Category
from app.models.group import Group
from app.models.home import HomeRecord
from app.models.image import Image
from app.models.item import Item
from app.models.user import User
from app.repositories import locations_repository, preferences_repository
from app.repositories.valuation import item_unpriced, item_value
from app.schemas.living import AssetData
from app.schemas.preferences import currency_from_raw
from app.services import household_service, items_service
from app.services.audit_service import _csv_cell
from app.services.report_render import money

Scope = Literal["mine", "visible"]
Language = Literal["zh-TW", "en"]

#: PDF 每份最多列出的物品數（含照片縮圖，需限制頁數與產製時間）
MAX_PDF_ITEMS = 1000
#: CSV 每份最多列數（無圖片；與稽核匯出同一量級）
MAX_CSV_ITEMS = 5000


@dataclass(frozen=True, slots=True)
class InventoryFilters:
    scope: Scope = "mine"
    location_id: int | None = None
    category_id: int | None = None
    min_value: Decimal | None = None
    with_asset_file: bool = False


@dataclass(slots=True)
class InventoryRow:
    item_id: UUID
    name: str
    category: str
    location_path: str
    quantity: int
    unit: str
    owner: str
    own: bool
    has_asset_file: bool = False
    brand: str = ""
    model: str = ""
    serial: str = ""
    store: str = ""
    bought: date | None = None
    purchase_total: Decimal | None = None
    warranty_due: date | None = None
    #: None＝請求者不可讀成本（他人物品且 hide_cost）
    value: Decimal | None = None
    unpriced: bool = False
    image_path: str | None = None
    image_bytes: int = 0


@dataclass(slots=True)
class Inventory:
    rows: list[InventoryRow]
    filters: InventoryFilters
    owner: str
    households: list[str]
    currency: str
    language: Language
    generated_at: datetime
    #: 以下四項為「符合條件的全部物品」，不受列數上限影響
    item_count: int
    total_value: Decimal
    unpriced_items: int
    hidden_value_items: int
    limit: int
    location_label: str | None = None
    category_label: str | None = None
    listed_value: Decimal = field(default=Decimal("0.00"))

    @property
    def truncated(self) -> bool:
        return self.item_count > len(self.rows)

    @property
    def today(self) -> date:
        return today_taipei(self.generated_at)


def _money(value) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _cost_readable(user_id: UUID):
    """與月報估值相同的成本可見規則（reports_repository.valuation_parts）。"""
    return or_(Item.owner_id == user_id, Item.hide_cost.is_(False))


def _own_asset(user_id: UUID):
    """與 GET /api/living/assets/{item_id} 相同：物品與資產檔案皆屬請求者。"""
    return and_(
        AssetFile.item_id == Item.id,
        AssetFile.owner_id == user_id,
        Item.owner_id == user_id,
    )


async def _criteria(
    session: AsyncSession, user_id: UUID, filters: InventoryFilters
) -> list:
    criteria = [Item.is_deleted.is_(False), household_service.visible_item(user_id)]
    if filters.scope == "mine":
        criteria.append(Item.owner_id == user_id)
    if filters.location_id is not None:
        # 與物品列表相同：節點不存在／非本人 → 空集合（明確無結果）
        ids = await locations_repository.descendant_ids(
            session, user_id, [filters.location_id]
        )
        criteria.append(Item.location_id.in_(sorted(ids) or [-1]))
    if filters.category_id is not None:
        criteria.append(Item.category_id == filters.category_id)
    if filters.min_value is not None and filters.min_value > 0:
        # 不可讀成本的物品不參與金額篩選（NULL 比較為假）
        criteria.append(_cost_readable(user_id))
        criteria.append(item_value() >= filters.min_value)
    if filters.with_asset_file:
        # 另取別名：主查詢也 join 了 asset_files，避免自動關聯把子查詢的 FROM 吃掉
        own = aliased(AssetFile)
        criteria.append(
            select(own.item_id)
            .where(own.item_id == Item.id, own.owner_id == user_id, Item.owner_id == user_id)
            .correlate(Item)
            .exists()
        )
    return criteria


async def _labels(
    session: AsyncSession, user_id: UUID, filters: InventoryFilters
) -> tuple[str | None, str | None]:
    location_label = category_label = None
    if filters.location_id is not None:
        locations = await locations_repository.fetch_all(session, user_id)
        location_label = locations_repository.paths_for(
            locations, [filters.location_id]
        ).get(filters.location_id)
    if filters.category_id is not None:
        category_label = await session.scalar(
            select(Category.name).where(
                Category.id == filters.category_id, household_service.visible_taxonomy(Category, user_id)
            )
        )
    return location_label, category_label


def _asset_fields(raw: dict | None) -> AssetData | None:
    if raw is None:
        return None
    try:
        return AssetData.model_validate(raw)
    except ValidationError:
        # 舊資料不合現行 schema 時只略過資產欄位，不影響整份清冊
        return AssetData()


async def build(
    session: AsyncSession,
    user: User,
    filters: InventoryFilters,
    *,
    limit: int,
    language: Language | None = None,
    now: datetime | None = None,
) -> Inventory:
    """組出清冊。`limit=0` 只算摘要（不讀任何列）。"""
    user_id = user.id
    raw_prefs = await preferences_repository.get_raw_preferences(session, user_id)
    currency = currency_from_raw(raw_prefs)
    if language is None:
        language = "en" if raw_prefs.get("language") == "en" else "zh-TW"

    criteria = await _criteria(session, user_id, filters)
    readable = _cost_readable(user_id)
    value = item_value()
    visible_value = case((readable, value), else_=None)

    totals = (
        await session.execute(
            select(
                func.count(Item.id),
                func.coalesce(func.sum(visible_value), 0),
                func.coalesce(
                    func.sum(case((and_(readable, item_unpriced()), 1), else_=0)), 0
                ),
                func.coalesce(func.sum(case((readable, 0), else_=1)), 0),
            ).where(*criteria)
        )
    ).one()

    households: list[str] = []
    if filters.scope == "visible":
        households = list(
            await session.scalars(
                select(Group.name)
                .where(Group.id.in_(household_service.group_id_query(user_id)))
                .order_by(Group.name)
            )
        )
    location_label, category_label = await _labels(session, user_id, filters)

    inventory = Inventory(
        rows=[],
        filters=filters,
        owner=user.username,
        households=households,
        currency=currency,
        language=language,
        generated_at=now or datetime.now(UTC),
        item_count=int(totals[0]),
        total_value=_money(totals[1]),
        unpriced_items=int(totals[2]),
        hidden_value_items=int(totals[3]),
        limit=limit,
        location_label=location_label,
        category_label=category_label,
    )
    if limit <= 0 or inventory.item_count == 0:
        return inventory

    warranty_due = (
        select(func.max(HomeRecord.due_on))
        .where(HomeRecord.item_id == Item.id, HomeRecord.kind == "warranty")
        .correlate(Item)
        .scalar_subquery()
    )
    stmt = (
        select(
            Item.id,
            Item.name,
            Item.quantity,
            Item.unit,
            Item.owner_id,
            Item.location_id,
            Category.name.label("category"),
            User.username.label("owner"),
            visible_value.label("value"),
            case((and_(readable, item_unpriced()), True), else_=False).label("unpriced"),
            warranty_due.label("warranty_due"),
            AssetFile.data.label("asset"),
            Image.storage_path.label("image_path"),
            Image.mime_type.label("image_mime"),
            Image.size_bytes.label("image_bytes"),
        )
        .select_from(Item)
        .join(User, User.id == Item.owner_id)
        .outerjoin(Category, Category.id == Item.category_id)
        .outerjoin(AssetFile, _own_asset(user_id))
        # 與 images_service.get_visible 相同：圖片須屬於物品擁有者
        .outerjoin(Image, and_(Image.id == Item.image_id, Image.owner_id == Item.owner_id))
        .where(*criteria)
        # 超過上限時保留估值最高者；呈現順序另依位置排序
        .order_by(visible_value.desc().nulls_last(), Item.name, Item.id)
        .limit(limit)
    )
    records = (await session.execute(stmt)).all()
    paths = await items_service.paths_for_items(session, records)

    rows: list[InventoryRow] = []
    for record in records:
        asset = _asset_fields(record.asset)
        is_image = (record.image_mime or "").startswith("image/")
        row = InventoryRow(
            item_id=record.id,
            name=record.name,
            category=record.category or "",
            location_path=paths.get(record.location_id, "") if record.location_id else "",
            quantity=record.quantity,
            unit=record.unit or "",
            owner=record.owner,
            own=record.owner_id == user_id,
            value=_money(record.value) if record.value is not None else None,
            unpriced=bool(record.unpriced),
            warranty_due=record.warranty_due,
            image_path=record.image_path if is_image else None,
            image_bytes=record.image_bytes or 0,
        )
        if asset is not None:
            row.has_asset_file = True
            row.brand, row.model, row.serial = asset.brand, asset.model, asset.serial
            row.store, row.bought = asset.store, asset.bought
            if asset.purchase_total is not None:
                # 資產檔案金額以偏好幣別的百分之一為單位
                row.purchase_total = _money(Decimal(asset.purchase_total) / 100)
        rows.append(row)

    rows.sort(key=lambda r: (r.location_path == "", r.location_path, r.name, str(r.item_id)))
    inventory.rows = rows
    inventory.listed_value = _money(
        sum((r.value for r in rows if r.value is not None), Decimal("0"))
    )
    return inventory


# ---------- 顯示字串（PDF 與 CSV 共用） ------------------------------------

TEXT: dict[str, dict[str, str]] = {
    "zh-TW": {
        "warrantyActive": "保固中",
        "warrantyExpired": "已過保",
        "warrantyNone": "無保固紀錄",
        "valueHidden": "不公開",
        "valueUnpriced": "未定價",
    },
    "en": {
        "warrantyActive": "Under warranty",
        "warrantyExpired": "Warranty expired",
        "warrantyNone": "No warranty record",
        "valueHidden": "Not shared",
        "valueUnpriced": "Unpriced",
    },
}


def warranty_status(row: InventoryRow, today: date, language: str) -> str:
    t = TEXT[language]
    if row.warranty_due is None:
        return t["warrantyNone"]
    return t["warrantyActive"] if row.warranty_due >= today else t["warrantyExpired"]


def value_text(row: InventoryRow, currency: str, language: str) -> str:
    t = TEXT[language]
    if row.value is None:
        return t["valueHidden"]
    if row.unpriced and row.value == 0:
        return t["valueUnpriced"]
    return money(str(row.value), currency, language)


CSV_HEADERS: dict[str, tuple[str, ...]] = {
    "zh-TW": (
        "名稱", "分類", "位置", "數量", "單位", "品牌", "型號", "序號",
        "購買日期", "購買金額", "購買商店", "保固狀態", "保固到期日",
        "估計價值", "幣別", "擁有者", "物品編號",
    ),
    "en": (
        "Name", "Category", "Location", "Quantity", "Unit", "Brand", "Model",
        "Serial number", "Purchase date", "Purchase price", "Store",
        "Warranty status", "Warranty until", "Estimated value", "Currency",
        "Owner", "Item ID",
    ),
}


def _plain_amount(value: Decimal | None) -> str:
    """CSV 金額為純數字（無符號／千分位），方便試算表加總。"""
    return "" if value is None else f"{value:.2f}"


def csv_cells(row: InventoryRow, inventory: Inventory) -> list[str]:
    language = inventory.language
    if row.value is None:
        value = TEXT[language]["valueHidden"]
    elif row.unpriced and row.value == 0:
        value = ""
    else:
        value = _plain_amount(row.value)
    return [
        row.name,
        row.category,
        row.location_path,
        str(row.quantity),
        row.unit,
        row.brand,
        row.model,
        row.serial,
        row.bought.isoformat() if row.bought else "",
        _plain_amount(row.purchase_total),
        row.store,
        warranty_status(row, inventory.today, language),
        row.warranty_due.isoformat() if row.warranty_due else "",
        value,
        inventory.currency,
        row.owner,
        str(row.item_id),
    ]


def iter_csv(inventory: Inventory) -> Iterator[bytes]:
    """逐批輸出 UTF-8（含 BOM）CSV；儲存格以單引號中和試算表公式。"""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")

    def flush() -> bytes:
        chunk = buffer.getvalue().encode("utf-8")
        buffer.seek(0)
        buffer.truncate(0)
        return chunk

    buffer.write("\ufeff")
    writer.writerow(CSV_HEADERS[inventory.language])
    for index, row in enumerate(inventory.rows, start=1):
        writer.writerow([_csv_cell(cell) for cell in csv_cells(row, inventory)])
        if index % 200 == 0:
            yield flush()
    yield flush()


def generated_label(inventory: Inventory) -> str:
    return inventory.generated_at.astimezone(TAIPEI).strftime("%Y-%m-%d %H:%M")


def file_stamp(inventory: Inventory) -> str:
    return inventory.generated_at.astimezone(TAIPEI).strftime("%Y%m%d")


def audit_meta(inventory: Inventory, fmt: str) -> dict:
    """稽核只記條件與件數，不落任何物品內容或金額。"""
    filters = inventory.filters
    return {
        "format": fmt,
        "scope": filters.scope,
        "location_id": filters.location_id,
        "category_id": filters.category_id,
        "min_value": str(filters.min_value) if filters.min_value is not None else None,
        "with_asset_file": filters.with_asset_file,
        "item_count": inventory.item_count,
        "listed": len(inventory.rows),
        "truncated": inventory.truncated,
    }
