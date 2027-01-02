from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from datetime import date
from typing import Literal
from decimal import Decimal, InvalidOperation
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.clock import today_taipei
from app.models.category import Category
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.location import Location
from app.models.tag import Tag
from app.models.user import User
from app.models.warehouse import Warehouse
from app.repositories import locations_repository, preferences_repository
from app.schemas.preferences import currency_from_raw
from app.schemas.types import INT32_MAX
from app.services import barcode_service, household_service
from app.services.audit_service import _FORMULA_PREFIXES, _csv_cell


# Separator used in the pipe-delimited tag_names column ("kitchen|sharp|red").
TAG_SEPARATOR = "|"
BOM = "\ufeff"

Language = Literal["en", "zh-TW"]
Scope = Literal["mine", "visible"]

EXPORT_COLUMNS = [
    "id",
    "name",
    "description",
    "barcode",
    "quantity",
    "min_quantity",
    "cost",
    "currency",
    "category_name",
    "location_path",
    "warehouse_name",
    "tag_names",
    "notes",
    "is_favorite",
    "unit",
    "owner",
    "created_at",
    "updated_at",
    "expiry_date",
]

#: 匯出檔裡不會寫入物品的欄位。`id` 與 `owner` 用來認出已經存在或別人的物品（`_skip_code`）。
EXPORT_ONLY = {"id", "owner", "created_at", "updated_at"}

#: 匯入範本＝匯出欄位去掉唯讀欄：匯出的檔案可以原樣匯回。
TEMPLATE_COLUMNS = [column for column in EXPORT_COLUMNS if column not in EXPORT_ONLY]

# 舊檔相容（Phase 26 前的三欄格式；與 location_path 併為同一路徑邏輯）
LEGACY_LOCATION_COLUMNS = ("location_floor", "location_room", "location_zone")

#: `?lang=zh-TW` 的標題列；匯入時中英文標題都接受。
HEADERS_ZH: dict[str, str] = {
    "id": "編號",
    "name": "名稱",
    "description": "說明",
    "barcode": "條碼",
    "quantity": "數量",
    "min_quantity": "低庫存提醒門檻",
    "unit": "單位",
    "cost": "成本",
    "currency": "幣別",
    "category_name": "分類",
    "location_path": "位置",
    "warehouse_name": "倉庫",
    "tag_names": "標籤",
    "notes": "備註",
    "is_favorite": "最愛",
    "owner": "擁有者",
    "created_at": "建立時間",
    "updated_at": "更新時間",
    "expiry_date": "到期日",
}
_HEADER_KEYS = {label: key for key, label in HEADERS_ZH.items()}

#: 一次匯入的列數上限（不含標題列與空白列）。家用規模綽綽有餘；更多請分檔。
MAX_IMPORT_ROWS = 5000
#: 每這麼多列送出一次，避免整個檔案的物件都堆在記憶體裡等最後一次寫入。
IMPORT_BATCH_ROWS = 500

MAX_NAME, MAX_BARCODE, MAX_UNIT = 200, 32, 32
MAX_CATEGORY, MAX_LOCATION, MAX_WAREHOUSE, MAX_TAG = 100, 50, 100, 50
_TRUE = {"true", "1", "yes", "y", "是", "✓"}
_FALSE = {"false", "0", "no", "n", "否", ""}


@dataclass
class RowError:
    """`row` 是使用者檔案裡的列號（標題列是第 1 列；0 表示整個檔案）。

    `code` 是穩定的錯誤代碼、`field` 是欄位鍵（英文），介面據此組出在地化訊息；
    `reason` 保留英文說明供舊用戶端與 API 使用者閱讀。
    """

    row: int
    reason: str
    field: str | None = None
    code: str = "invalid"
    value: str | None = None


class _CellError(ValueError):
    def __init__(self, field: str, code: str, reason: str, value: str | None = None):
        super().__init__(reason)
        self.field, self.code, self.reason, self.value = field, code, reason, value


#: 回應最多列出幾個略過的列（`skipped_existing` 仍是總數）。
MAX_SKIPPED_ROWS = 50


@dataclass
class SkippedRow:
    """沒有匯入、但也不是錯誤的列。`name` 取自檔案本身，不取資料庫裡的名稱。"""

    row: int
    code: Literal["already_exists", "not_yours"]
    name: str


@dataclass
class ImportSummary:
    created_count: int
    errors: list[RowError]
    total_rows: int
    would_create: int = 0
    skipped_existing: int = 0
    skipped_rows: list[SkippedRow] = field(default_factory=list)


def _safe_row(cells: list) -> list:
    """寫入檔案前的最後一步：每個文字儲存格都中和試算表公式，不靠逐欄記得呼叫。

    新增欄位時不必另外處理；條碼、單位這類「看起來不是自由文字」的欄位也一樣
    （共享物品的編輯者可以把它們改成 `=HYPERLINK(...)`）。
    """
    return [_csv_cell(cell) if isinstance(cell, str) else cell for cell in cells]


def header_row(columns: list[str], language: Language) -> list[str]:
    return [HEADERS_ZH[column] for column in columns] if language == "zh-TW" else list(columns)


def template_csv(language: Language = "en") -> str:
    """只有標題列的匯入範本（含 BOM，Excel 直接開啟不亂碼）。"""
    buf = io.StringIO()
    csv.writer(buf, lineterminator="\r\n").writerow(header_row(TEMPLATE_COLUMNS, language))
    return BOM + buf.getvalue()


# ---------- export --------------------------------------------------------


async def export_csv(
    session: AsyncSession, owner_id: UUID, *, language: Language = "en", scope: Scope = "mine",
) -> str:
    """物品清單 CSV：UTF-8 含 BOM；文字儲存格以單引號中和試算表公式。

    `scope="visible"` 另含家人分享到家庭的物品（對檢視者隱藏的成本與備註留空）。
    """
    where = (
        household_service.visible_item(owner_id) if scope == "visible" else Item.owner_id == owner_id
    )
    stmt = (
        select(Item)
        .where(where, Item.is_deleted.is_(False))
        .order_by(Item.created_at.asc(), Item.id)
        .options(
            selectinload(Item.category),
            selectinload(Item.location),
            selectinload(Item.tags),
        )
    )
    rows = list((await session.execute(stmt)).scalars().all())

    # warehouse is a plain FK without a relationship on Item; fetch names in bulk
    # 倉庫是個人的：只查自己物品的倉庫，家人的倉庫名稱不出現在匯出檔。
    wh_ids = {r.warehouse_id for r in rows if r.warehouse_id is not None and r.owner_id == owner_id}
    wh_names: dict[int, str] = {}
    if wh_ids:
        w_stmt = select(Warehouse).where(Warehouse.id.in_(wh_ids))
        for w in (await session.execute(w_stmt)).scalars().all():
            wh_names[w.id] = w.name

    owner_ids = {r.owner_id for r in rows}
    owner_names: dict[UUID, str] = {}
    if owner_ids:
        for user_id, username in (await session.execute(
            select(User.id, User.username).where(User.id.in_(owner_ids))
        )).all():
            owner_names[user_id] = username

    # Phase 22 stretch：恰一筆未耗盡批次時帶出到期日（完整批次匯出留待後續）
    item_ids = [r.id for r in rows]
    single_batch_expiry: dict[UUID, date | None] = {}
    if item_ids:
        agg_stmt = (
            select(
                ItemBatch.item_id,
                func.count(ItemBatch.id),
                func.min(ItemBatch.expiry_date),
            )
            .where(
                ItemBatch.item_id.in_(item_ids),
                ItemBatch.is_depleted.is_(False),
            )
            .group_by(ItemBatch.item_id)
        )
        for item_id, batch_count, soonest in (await session.execute(agg_stmt)).all():
            if int(batch_count) == 1:
                single_batch_expiry[item_id] = soonest

    # 物品可能放在家人共用的位置：路徑不限擁有者。
    location_paths = await locations_repository.paths_for_ids(
        session, sorted({r.location_id for r in rows if r.location_id is not None}),
    )

    raw_prefs = await preferences_repository.get_raw_preferences(session, owner_id)
    account_currency = currency_from_raw(raw_prefs)

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(header_row(EXPORT_COLUMNS, language))
    for item in rows:
        mine = item.owner_id == owner_id
        tag_names = TAG_SEPARATOR.join(sorted(t.name for t in item.tags)) if item.tags else ""
        expiry_date = single_batch_expiry.get(item.id)
        cost = item.cost if mine or not item.hide_cost else None
        notes = item.notes if mine or not item.hide_notes else None
        record = {
            "id": str(item.id),
            "name": item.name,
            "description": item.description or "",
            "barcode": item.barcode or "",
            "quantity": item.quantity,
            "min_quantity": item.min_quantity if item.min_quantity is not None else "",
            "unit": item.unit or "",
            "cost": str(cost) if cost is not None else "",
            "currency": account_currency,
            "category_name": item.category.name if item.category else "",
            "location_path": location_paths.get(item.location_id, "") if item.location_id else "",
            "warehouse_name": wh_names.get(item.warehouse_id, "") if mine and item.warehouse_id else "",
            "tag_names": tag_names,
            "notes": notes or "",
            "is_favorite": "true" if item.is_favorite else "false",
            "owner": owner_names.get(item.owner_id, ""),
            "created_at": item.created_at.isoformat(),
            "updated_at": item.updated_at.isoformat(),
            "expiry_date": expiry_date.isoformat() if expiry_date else "",
        }
        writer.writerow(_safe_row([record[column] for column in EXPORT_COLUMNS]))
    return BOM + buf.getvalue()


# ---------- import --------------------------------------------------------


def _cell(row: dict[str, str], field: str) -> str:
    """去頭尾空白，並還原匯出時為了中和公式加上的單引號。"""
    text = (row.get(field) or "").strip()
    if text.startswith("'") and text[1:].startswith(_FORMULA_PREFIXES):
        text = text[1:]
    return text


def _text(row: dict[str, str], field: str, limit: int | None = None) -> str:
    text = _cell(row, field)
    if limit is not None and len(text) > limit:
        raise _CellError(field, "too_long", f"{field} must be at most {limit} characters", text[:40])
    return text


def _parse_int(row: dict[str, str], field: str) -> int | None:
    """空白 → None；必須是 0 到 2,147,483,647 的整數。"""
    text = _cell(row, field)
    if text == "":
        return None
    try:
        value = int(text)
    except ValueError:
        raise _CellError(field, "invalid_integer", f"{field} must be a whole number", text[:40]) from None
    if value < 0:
        raise _CellError(field, "negative", f"{field} must be >= 0", text[:40])
    if value > INT32_MAX:
        raise _CellError(field, "too_large", f"{field} must be at most {INT32_MAX}", text[:40])
    return value


MAX_COST = Decimal("9999999999.99")  # Numeric(12,2)


def _parse_cost(raw: str | None) -> Decimal | None:
    """Parse a CSV cost cell; empty → None; invalid → ValueError."""
    if raw is None:
        return None
    text = raw.strip()
    if text == "":
        return None
    try:
        value = Decimal(text)
    except InvalidOperation:
        raise ValueError("cost must be a number >= 0 with at most 2 decimals")
    if not value.is_finite() or value < 0:
        raise ValueError("cost must be a number >= 0 with at most 2 decimals")
    normalized = value.quantize(Decimal("0.01"))
    if normalized != value or normalized > MAX_COST:
        raise ValueError("cost must be a number >= 0 with at most 2 decimals")
    return normalized


def _parse_date(row: dict[str, str], field: str) -> date | None:
    text = _cell(row, field)
    if text == "":
        return None
    try:
        # Excel 存檔時常把 2027-01-31 改寫成 2027/1/31。
        parts = [int(part) for part in text.replace("/", "-").split("-")]
        if len(parts) != 3:
            raise ValueError(text)
        return date(*parts)
    except ValueError:
        raise _CellError(field, "invalid_date", f"{field} must be a date like 2027-01-31", text[:40]) from None


def _parse_bool(row: dict[str, str], field: str) -> bool:
    text = _cell(row, field).lower()
    if text in _TRUE:
        return True
    if text in _FALSE:
        return False
    raise _CellError(field, "invalid_boolean", f"{field} must be true or false", text[:40])


def _check_currency(raw: str | None, account_currency: str) -> str | None:
    """Return an error reason when a non-empty currency cell mismatches."""
    text = (raw or "").strip().upper()
    if not text or text == account_currency:
        return None
    return (
        f"currency mismatch: row uses {text} but account currency is "
        f"{account_currency}"
    )


def _mine_first(model, owner_id: UUID):
    return (case((model.owner_id == owner_id, 0), else_=1), model.id)


async def _ensure_category(
    session: AsyncSession,
    owner_id: UUID,
    name: str,
    cache: dict[str, int],
) -> int:
    if name in cache:
        return cache[name]
    # 家庭共用的分類也算已存在（優先用自己的），不另建一個同名的私人分類。
    stmt = select(Category).where(
        household_service.visible_taxonomy(Category, owner_id, write=True), Category.name == name,
    ).order_by(*_mine_first(Category, owner_id)).limit(1)
    existing = (await session.execute(stmt)).scalar_one_or_none()
    if existing is not None:
        cache[name] = existing.id
        return existing.id
    cat = Category(
        owner_id=owner_id, name=name, parent_id=None,
        household_id=await household_service.default_household_for_new_root(session, owner_id),
    )
    session.add(cat)
    await session.flush()
    cache[name] = cat.id
    return cat.id


async def _ensure_warehouse(
    session: AsyncSession,
    owner_id: UUID,
    name: str,
    cache: dict[str, int],
) -> int:
    if name in cache:
        return cache[name]
    stmt = select(Warehouse).where(
        Warehouse.owner_id == owner_id, Warehouse.name == name
    ).order_by(Warehouse.id).limit(1)
    existing = (await session.execute(stmt)).scalar_one_or_none()
    if existing is not None:
        cache[name] = existing.id
        return existing.id
    wh = Warehouse(owner_id=owner_id, name=name)
    session.add(wh)
    await session.flush()
    cache[name] = wh.id
    return wh.id


async def _ensure_tag(
    session: AsyncSession,
    owner_id: UUID,
    name: str,
    cache: dict[str, Tag],
) -> Tag:
    if name in cache:
        return cache[name]
    stmt = select(Tag).where(Tag.owner_id == owner_id, Tag.name == name)
    existing = (await session.execute(stmt)).scalar_one_or_none()
    if existing is not None:
        cache[name] = existing
        return existing
    tag = Tag(owner_id=owner_id, name=name)
    session.add(tag)
    await session.flush()
    cache[name] = tag
    return tag


def _parse_tag_names(raw: str | None) -> list[str]:
    """Split a pipe-delimited cell into a list of unique trimmed tag names.

    Empty cell → empty list. Duplicate entries are deduplicated while
    preserving first-seen order. Whitespace around each name is stripped.
    """
    if not raw:
        return []
    seen: set[str] = set()
    out: list[str] = []
    for piece in raw.split(TAG_SEPARATOR):
        name = piece.strip()
        if not name or name in seen:
            continue
        seen.add(name)
        out.append(name)
    return out


KIND_BY_DEPTH = {1: "floor", 2: "room"}


async def _ensure_location_path(
    session: AsyncSession,
    owner_id: UUID,
    parts: list[str],
    cache: dict[tuple[str, ...], Location],
) -> int | None:
    """依路徑逐層建立／重用位置樹節點；回傳最深節點 id（無層級 → None）。

    深度 1→`floor`、2→`room`、≥3→`other`；快取以「路徑前綴」為鍵，同一匯入檔
    內共用中間節點。家庭共用、自己可以修改的樹也會被重用（優先用自己的）；
    在共用的樹下新建的節點屬於那棵樹。
    """
    normalized = [part.strip() for part in parts if part and part.strip()]
    if not normalized:
        return None
    parent: Location | None = None
    for depth, name in enumerate(normalized, start=1):
        prefix = tuple(normalized[:depth])
        cached = cache.get(prefix)
        if cached is not None:
            parent = cached
            continue
        stmt = select(Location).where(
            household_service.visible_taxonomy(Location, owner_id, write=True), Location.name == name,
        )
        stmt = (
            stmt.where(Location.parent_id.is_(None))
            if parent is None
            else stmt.where(Location.parent_id == parent.id)
        )
        node = (await session.execute(
            stmt.order_by(*_mine_first(Location, owner_id)).limit(1)
        )).scalar_one_or_none()
        if node is None:
            node = Location(
                owner_id=parent.owner_id if parent is not None else owner_id,
                household_id=(
                    parent.household_id if parent is not None
                    else await household_service.default_household_for_new_root(session, owner_id)
                ),
                parent_id=parent.id if parent is not None else None,
                name=name,
                kind=KIND_BY_DEPTH.get(depth, "other"),
            )
            session.add(node)
            await session.flush()
        cache[prefix] = node
        parent = node
    return parent.id if parent is not None else None


def _is_blank(row: dict) -> bool:
    return not any((value or "").strip() for value in row.values() if isinstance(value, str))


def _decode(raw_bytes: bytes) -> str | None:
    """UTF-8（可含 BOM）；不是的話試 Big5——台灣的 Excel 另存 CSV 預設就是它。"""
    for encoding in ("utf-8-sig", "cp950"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return None


def _normalize_headers(fieldnames: list[str]) -> list[str]:
    """標題去空白、英文不分大小寫、中文標題換回欄位鍵。"""
    out = []
    for raw in fieldnames:
        label = (raw or "").strip().lstrip(BOM)
        out.append(_HEADER_KEYS.get(label, label.lower()))
    return out


def _export_id(row: dict[str, str]) -> UUID | None:
    """匯出檔的編號；自己編的「1、2、3」不是物品編號，當作沒有。"""
    try:
        return UUID(_cell(row, "id"))
    except ValueError:
        return None


async def _known_owners(
    session: AsyncSession, owner_id: UUID, item_ids: set[UUID]
) -> dict[UUID, UUID]:
    """`item_ids` 裡呼叫者看得到的物品 → 擁有者。含自己回收站裡的，不含別人回收站裡的。"""
    known: dict[UUID, UUID] = {}
    ordered = sorted(item_ids)
    for start in range(0, len(ordered), IMPORT_BATCH_ROWS):
        rows = await session.execute(
            select(Item.id, Item.owner_id).where(
                Item.id.in_(ordered[start:start + IMPORT_BATCH_ROWS]),
                or_(
                    Item.owner_id == owner_id,
                    and_(household_service.visible_item(owner_id), Item.is_deleted.is_(False)),
                ),
            )
        )
        known.update({item_id: item_owner for item_id, item_owner in rows})
    return known


def _skip_code(
    row: dict[str, str], owner_id: UUID, username: str, known: dict[UUID, UUID]
) -> Literal["already_exists", "not_yours"] | None:
    """這一列是不是已經存在（或屬於別人）的物品；None 表示當作新物品處理。

    呼叫者看不到的編號一律回答 None（檔案的擁有者欄寫著別人時除外，那是檔案自己說的），
    不透露「這個編號存在，只是你看不到」。擁有者欄同樣只和自己的名稱比對，不查有沒有這個人。
    """
    item_id = _export_id(row)
    if item_id is None:
        return None
    if item_id in known:
        return "already_exists" if known[item_id] == owner_id else "not_yours"
    exported_owner = _cell(row, "owner")
    if exported_owner and exported_owner.casefold() != username.casefold():
        return "not_yours"
    return None


async def import_csv(
    session: AsyncSession, owner_id: UUID, raw_bytes: bytes, *, dry_run: bool = False
) -> ImportSummary:
    """Parse CSV bytes and create items for each valid row.

    Partial-success model: every row is validated independently. Rows that
    fail validation are reported in `errors`. Valid rows are persisted in a
    single commit at the end for performance.

    匯出檔裡已經存在的物品、家人的物品不重複建立，記在 `skipped_rows`。
    `dry_run` 走完全相同的解析與驗證，但不建立任何東西（包括位置、分類、標籤、倉庫）。
    """
    text = _decode(raw_bytes)
    if text is None:
        return ImportSummary(
            created_count=0,
            errors=[RowError(row=0, reason="file is not UTF-8 or Big5 text", code="invalid_encoding")],
            total_rows=0,
        )

    # 先數列數（只數、不建立任何東西）：超過上限整個檔案拒收，不做到一半。
    counted = 0
    file_ids: set[UUID] = set()
    probes = csv.DictReader(io.StringIO(text))
    if probes.fieldnames is not None:
        probes.fieldnames = _normalize_headers(list(probes.fieldnames))
    for probe in probes:
        if _is_blank(probe):
            continue
        if (file_id := _export_id(probe)) is not None:
            file_ids.add(file_id)
        counted += 1
        if counted > MAX_IMPORT_ROWS:
            return ImportSummary(
                created_count=0,
                errors=[RowError(
                    row=0, code="too_many_rows", value=str(MAX_IMPORT_ROWS),
                    reason=f"file has more than {MAX_IMPORT_ROWS} rows; split it and import in parts",
                )],
                total_rows=counted,
            )

    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames is not None:
        reader.fieldnames = _normalize_headers(list(reader.fieldnames))
    if reader.fieldnames is None or "name" not in reader.fieldnames:
        return ImportSummary(
            created_count=0,
            errors=[RowError(
                row=1, reason="required column 'name' missing", field="name", code="missing_column",
            )],
            total_rows=0,
        )

    errors: list[RowError] = []
    created = 0  # 預覽時是「將會建立」的列數
    skipped = 0
    skipped_rows: list[SkippedRow] = []
    cat_cache: dict[str, int] = {}
    wh_cache: dict[str, int] = {}
    loc_cache: dict[tuple[str, ...], Location] = {}
    household_by_location: dict[int | None, UUID | None] = {}
    tag_cache: dict[str, Tag] = {}
    total = 0

    raw_prefs = await preferences_repository.get_raw_preferences(session, owner_id)
    account_currency = currency_from_raw(raw_prefs)
    known = await _known_owners(session, owner_id, file_ids)
    username = await session.scalar(select(User.username).where(User.id == owner_id)) or ""

    for idx, row in enumerate(reader, start=2):  # start=2 because row 1 is header
        if _is_blank(row):
            continue  # Excel 常在檔尾留下只有逗號的空白列
        total += 1
        skip = _skip_code(row, owner_id, username, known)
        if skip is not None:
            # 先認出既有物品再驗證：舊資料（例如空白名稱）不該讓自己的匯出檔匯回時報錯。
            skipped += 1
            if len(skipped_rows) < MAX_SKIPPED_ROWS:
                skipped_rows.append(SkippedRow(row=idx, code=skip, name=_cell(row, "name")[:MAX_NAME]))
            continue
        try:
            name = _text(row, "name", MAX_NAME)
            if not name:
                raise _CellError("name", "required", "name is required")

            currency_error = _check_currency(row.get("currency"), account_currency)
            if currency_error is not None:
                raise _CellError(
                    "currency", "currency_mismatch", currency_error, _cell(row, "currency")[:40],
                )

            quantity = _parse_int(row, "quantity")
            qty = 1 if quantity is None else quantity  # 空白＝1；明寫的 0 就是 0
            min_qty = _parse_int(row, "min_quantity")
            try:
                cost = _parse_cost(row.get("cost"))
            except ValueError as exc:
                raise _CellError("cost", "invalid_cost", str(exc), _cell(row, "cost")[:40]) from None
            expiry = _parse_date(row, "expiry_date")
            if expiry is not None and qty < 1:
                raise _CellError(
                    "expiry_date", "expiry_needs_quantity", "expiry_date requires quantity >= 1",
                )
            favorite = _parse_bool(row, "is_favorite")
            barcode = barcode_service.canonicalize(_text(row, "barcode")) or None
            if barcode is not None and len(barcode) > MAX_BARCODE:
                raise _CellError(
                    "barcode", "too_long", f"barcode must be at most {MAX_BARCODE} characters", barcode[:40],
                )
            unit = _text(row, "unit", MAX_UNIT)
            cat_name = _text(row, "category_name", MAX_CATEGORY)
            wh_name = _text(row, "warehouse_name", MAX_WAREHOUSE)
            raw_path = _text(row, "location_path")
            if raw_path:
                parts = [part.strip() for part in raw_path.split("/")]
            else:
                # 舊檔相容：三欄格式（floor/room/zone）併為同一路徑
                parts = [_text(row, column) for column in LEGACY_LOCATION_COLUMNS]
            for part in parts:
                if len(part) > MAX_LOCATION:
                    raise _CellError(
                        "location_path", "too_long",
                        f"each location level must be at most {MAX_LOCATION} characters", part[:40],
                    )
            tag_names = _parse_tag_names(_text(row, "tag_names"))
            for tag_name in tag_names:
                if len(tag_name) > MAX_TAG:
                    raise _CellError(
                        "tag_names", "too_long", f"each tag must be at most {MAX_TAG} characters", tag_name[:40],
                    )
        except _CellError as exc:
            errors.append(RowError(
                row=idx, reason=exc.reason, field=exc.field, code=exc.code, value=exc.value,
            ))
            continue

        created += 1
        if dry_run:
            continue

        category_id: int | None = None
        if cat_name:
            category_id = await _ensure_category(session, owner_id, cat_name, cat_cache)

        warehouse_id: int | None = None
        if wh_name:
            warehouse_id = await _ensure_warehouse(
                session, owner_id, wh_name, wh_cache
            )

        location_id = await _ensure_location_path(session, owner_id, parts, loc_cache)
        if location_id not in household_by_location:
            household_by_location[location_id] = await household_service.default_household_for_item(
                session, owner_id, location_id,
            )

        item = Item(
            owner_id=owner_id,
            household_id=household_by_location[location_id],
            name=name,
            description=_cell(row, "description") or None,
            barcode=barcode,
            quantity=qty,
            min_quantity=min_qty,
            unit=unit,
            cost=cost,
            category_id=category_id,
            location_id=location_id,
            warehouse_id=warehouse_id,
            notes=_cell(row, "notes") or None,
            is_favorite=favorite,
            track_batches=expiry is not None,
        )

        if tag_names:
            tags = [
                await _ensure_tag(session, owner_id, tn, tag_cache) for tn in tag_names
            ]
            item.tags = tags

        session.add(item)
        if expiry is not None:
            # 有到期日的列以批次追蹤建立，數量放在同一批（與匯出的 expiry_date 對應）。
            await session.flush()
            session.add(ItemBatch(
                item_id=item.id, quantity=qty, expiry_date=expiry, received_at=today_taipei(),
            ))
        if created % IMPORT_BATCH_ROWS == 0:
            await session.flush()  # 分批送出，待寫入的物件數量有上限

    if created and not dry_run:
        await session.commit()

    return ImportSummary(
        created_count=0 if dry_run else created,
        errors=errors,
        total_rows=total,
        would_create=created,
        skipped_existing=skipped,
        skipped_rows=skipped_rows,
    )
