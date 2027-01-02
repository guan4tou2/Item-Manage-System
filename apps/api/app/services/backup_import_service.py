"""備份匯入（Phase 29）。

兩段式：`build_plan` 為純讀（dry-run 即零寫入；含驗證／名稱匹配／id-map／對帳），
`apply_plan`（T1.3/T1.4）依 plan 寫入。plan 內先配發 UUID，apply 具決定性。

歧異決策見 `docs/plans/2026-10-17-phase29-backup-restore.md` 盤點定案。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from collections.abc import Iterable
from typing import Any, Literal, Optional, get_args
from uuid import UUID, uuid4

from pydantic import ValidationError
from sqlalchemy import and_, delete, exists, func, insert, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.asset import AssetFile
from app.schemas.living import AssetData
from app.models.category import Category
from app.models.consolidate import ItemAlias, ItemMerge
from app.models.customization import CustomField, ItemCustomValue, ItemTemplate, ItemType
from app.models.daily_use import DailyUse, DailyUsePerson
from app.models.group import Group, GroupMember
from app.models.home import HomeRecord
from app.models.inventory import InventoryMovement
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.item_history import ItemVersion, QuantityLog
from app.models.list import List as UserList, ListEntry
from app.models.loan import ItemLoan
from app.models.location import Location
from app.models.notification_preference import NotificationPreference
from app.models.shopping import ShoppingBudget, ShoppingEntry, ShoppingEvent
from app.models.stocktake import Stocktake, StocktakeItem
from app.models.tag import Tag, item_tags
from app.models.user import User
from app.models.voucher import Voucher
from app.models.warehouse import Warehouse
from app.models.webhook import Webhook, WebhookDelivery
from app.repositories.item_aliases_repository import name_key
from app.schemas.daily_use import DailyUseBackup
from app.schemas.backup import (
    BackupImportEntitySummary,
    BackupImportError,
    BackupImportResult,
    BackupPlaceholder,
    BackupReconciliationItem,
)
from app.schemas.location import PlanRegion
from app.schemas.preferences import currency_from_raw
from app.schemas.shopping import ShoppingAction, ShoppingStatus
from app.schemas.customization import FieldType
from app.schemas.list import ListKind
from app.schemas.types import INT32_MAX
from app.schemas.voucher import VoucherCreate
from app.services import audit_service, backup_retention, daily_use_service
from app.services.backup_service import FORMAT_VERSION

#: 上傳大小上限（nginx `client_max_body_size 32m` 之下）
MAX_BACKUP_BYTES = 20 * 1024 * 1024
#: replace 非 dry-run 的確認字串（UI 與 API 雙重防誤用）
CONFIRM_PHRASE = "REPLACE"
#: 單一物品的標籤數；介面與 API 沒有上限，這裡只擋明顯不合理的檔案
MAX_ITEM_TAGS = 1000
#: 回應中列出的錯誤上限（`errors_total` 仍為總數）
MAX_ERRORS = 100

ENTITY_KEYS: tuple[str, ...] = (
    "items",
    "categories",
    "locations",
    "tags",
    "warehouses",
    "item_types",
    "custom_fields",
    "item_templates",
    "item_custom_values",
    "item_batches",
    "home_records",
    "shopping_entries",
    "shopping_budgets",
    "loans",
    "quantity_logs",
    "item_versions",
    "lists",
    "vouchers",
    "stocktakes",
    "webhooks",
    "notification_preferences",
    "groups_owned",
    "preferences",
)

STOCKTAKE_STATUSES = ("open", "completed", "cancelled")


class BackupFormatError(Exception):
    """檔案層級的硬錯誤（route 轉 400）。"""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


class BackupConflictError(Exception):
    """預覽之後家人的資料變了，照原計畫清空會動到別人的東西（route 轉 409；零寫入）。"""


class _RowError(Exception):
    """單列驗證錯誤（列入 errors、不中斷整檔）。

    `code` 是穩定的錯誤代碼、`field` 是備份檔裡的欄位名稱；介面可據此組出在地化訊息。
    """

    def __init__(self, message: str, *, code: str = "invalid", field: str | None = None) -> None:
        super().__init__(message)
        self.code, self.field = code, field


class _ParentRejected(_RowError):
    """所屬的物品那一列本身不合格：問題已經在物品列回報，附屬列不重複報錯。"""


#: 空白名稱的替代名稱。舊版本允許只有空白的名稱，所以系統自己產生的備份裡會有這種列；
#: 還原時補上名稱，不讓一筆舊資料擋住整份備份。平常的新增與修改仍然拒絕空白名稱。
PLACEHOLDER_NAMES = {
    "items": "未命名物品",
    "categories": "未命名分類",
    "locations": "未命名位置",
    "tags": "未命名標籤",
    "warehouses": "未命名倉庫",
    "item_types": "未命名類型",
    "custom_fields": "未命名欄位",
    "item_templates": "未命名範本",
    "shopping_entries": "未命名物品",
    "lists": "未命名清單",
    "vouchers": "未命名票券",
    "list_entries": "未命名項目",
    "stocktakes": "未命名盤點",
    "webhooks": "未命名 Webhook",
    "groups_owned": "未命名家庭",
}


# ---------------------------------------------------------------------------
# 驗證小工具
# ---------------------------------------------------------------------------


def _str_(
    row: dict[str, Any],
    key: str,
    *,
    required: bool = False,
    max_len: int | None = None,
    default: str | None = None,
) -> str | None:
    value = row.get(key, default)
    if value is None:
        if required:
            raise _RowError(f"{key} 為必填", code="required", field=key)
        return None
    if not isinstance(value, str):
        raise _RowError(f"{key} 必須為字串", code="wrong_type", field=key)
    if "\x00" in value:  # PostgreSQL 的文字欄位存不了；在清空之前就擋下
        raise _RowError(f"{key} 含有無法儲存的字元", code="invalid", field=key)
    if required and not value.strip():
        raise _RowError(f"{key} 不可為空", code="blank", field=key)
    if max_len is not None and len(value) > max_len:
        raise _RowError(f"{key} 超過 {max_len} 字元", code="too_long", field=key)
    return value


def _int_(
    row: dict[str, Any],
    key: str,
    *,
    required: bool = False,
    default: int | None = None,
    min_value: int | None = None,
    max_value: int = INT32_MAX,
) -> int | None:
    value = row.get(key, default)
    if value is None:
        if required:
            raise _RowError(f"{key} 為必填", code="required", field=key)
        return None
    if isinstance(value, bool):
        raise _RowError(f"{key} 必須為整數", code="wrong_type", field=key)
    if isinstance(value, str):
        try:
            value = int(value)
        except ValueError as exc:
            raise _RowError(f"{key} 必須為整數", code="wrong_type", field=key) from exc
    if not isinstance(value, int):
        raise _RowError(f"{key} 必須為整數", code="wrong_type", field=key)
    if min_value is not None and value < min_value:
        raise _RowError(f"{key} 必須 ≥ {min_value}", code="out_of_range", field=key)
    if value > max_value:
        raise _RowError(f"{key} 必須 ≤ {max_value}", code="out_of_range", field=key)
    return value


def _bool_(row: dict[str, Any], key: str, *, default: bool = False) -> bool:
    value = row.get(key)
    if value is None:
        return default
    if not isinstance(value, bool):
        raise _RowError(f"{key} 必須為布林值", code="wrong_type", field=key)
    return value


def _decimal_(row: dict[str, Any], key: str, *, max_digits: int = 12) -> Decimal | None:
    value = row.get(key)
    if value is None:
        return None
    if isinstance(value, bool):
        raise _RowError(f"{key} 必須為數字", code="wrong_type", field=key)
    try:
        number = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise _RowError(f"{key} 必須為數字", code="wrong_type", field=key) from exc
    if not number.is_finite() or number < 0:
        raise _RowError(f"{key} 必須為 ≥ 0 的數字", code="out_of_range", field=key)
    try:
        number = number.quantize(Decimal("0.01"))
    except InvalidOperation as exc:
        raise _RowError(f"{key} 數字超出範圍", code="out_of_range", field=key) from exc
    if len(number.as_tuple().digits) > max_digits:
        raise _RowError(f"{key} 數字超出範圍", code="out_of_range", field=key)
    return number


def _dt_(row: dict[str, Any], key: str, *, default: datetime | None = None) -> datetime | None:
    value = row.get(key)
    if value is None:
        return default
    if not isinstance(value, str):
        raise _RowError(f"{key} 必須為 ISO 時間字串", code="wrong_type", field=key)
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise _RowError(f"{key} 時間格式錯誤", code="invalid_date", field=key) from exc


def _date_(row: dict[str, Any], key: str) -> date | None:
    value = row.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise _RowError(f"{key} 必須為 YYYY-MM-DD 字串", code="wrong_type", field=key)
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise _RowError(f"{key} 日期格式錯誤", code="invalid_date", field=key) from exc


def _str_list(row: dict[str, Any], key: str, *, max_items: int, max_len: int) -> list[str]:
    value = row.get(key)
    if value is None:
        return []
    if not isinstance(value, list) or any(not isinstance(v, str) for v in value):
        raise _RowError(f"{key} 必須為字串陣列", code="wrong_type", field=key)
    if len(value) > max_items:
        raise _RowError(f"{key} 最多 {max_items} 項", code="too_many", field=key)
    for item in value:
        if len(item) > max_len:
            raise _RowError(f"{key} 內含超過 {max_len} 字元的項目", code="too_long", field=key)
    # 去重且保序
    return list(dict.fromkeys(value))


# ---------------------------------------------------------------------------
# plan 結構
# ---------------------------------------------------------------------------


@dataclass
class RowError:
    entity: str
    index: int
    name: Optional[str]
    message: str
    code: str = "invalid"
    field: Optional[str] = None


@dataclass
class Placeholder:
    """空白名稱的列與補上的名稱。"""

    entity: str
    index: int
    name: str


@dataclass
class Summary:
    entity: str
    existing: int = 0
    imported: int = 0
    created: int = 0
    reused: int = 0
    renamed: int = 0
    skipped: int = 0
    errors: int = 0


@dataclass
class Plan:
    mode: str
    format_version: int
    summaries: dict[str, Summary]
    records: dict[str, list[dict[str, Any]]]
    errors: list[RowError]
    warnings: list[str]
    reconciliation: list[dict[str, Any]]
    deleted_total: int
    existing_currency: str
    backup_currency: str
    #: 沿用既有列時，apply 需要的名稱→既有 id 對照
    existing_name_ids: dict[str, dict[str, int]] = field(default_factory=dict)
    placeholders: list[Placeholder] = field(default_factory=list)
    #: `replace` 不刪的列；套用前會重新查一次，確認沒有新的
    retention: backup_retention.Retention | None = None


class _Ctx:
    def __init__(self, mode: str, lists: dict[str, list[Any]]) -> None:
        self.mode = mode
        self.placeholders: list[Placeholder] = []
        self._lists = lists
        self._taken_names: dict[str, set[str]] = {}
        self.blank_tag: str | None = None
        #: 本身不合格的物品列的 id；它們的附屬列不重複報錯
        self.rejected_items: set[str] = set()
        self.summaries: dict[str, Summary] = {k: Summary(k) for k in ENTITY_KEYS}
        self.records: dict[str, list[dict[str, Any]]] = {k: [] for k in ENTITY_KEYS}
        self.errors: list[RowError] = []
        self.reconciliation: list[dict[str, Any]] = []
        self._warn_counts: dict[str, int] = {}
        self._warn_texts: list[str] = []
        #: `replace` 時不能動的列；`create_only` 不清空，恆為 None
        self.retention: backup_retention.Retention | None = None

    @property
    def reuse_enabled(self) -> bool:
        # replace 先清空帳號，比對既有列已無意義 → 一律新建。
        return self.mode == "create_only"

    def error(
        self, entity: str, index: int, name: Optional[str], problem: _RowError | str, code: str = "invalid"
    ) -> None:
        if isinstance(problem, _ParentRejected):
            self.summaries[entity].skipped += 1
            return
        field_name = None
        if isinstance(problem, _RowError):
            code, field_name = problem.code, problem.field
        self.summaries[entity].errors += 1
        self.errors.append(RowError(
            entity=entity, index=index, name=name, message=str(problem), code=code, field=field_name,
        ))

    def row_name(
        self, entity: str, index: int, row: dict[str, Any], *, max_len: int, key: str = "name",
        kind: str | None = None,
    ) -> str:
        """必填名稱。只有空白時補上替代名稱（同一份檔案每次得到相同的名稱），其餘照常驗證。"""
        value = row.get(key)
        if not isinstance(value, str) or value.strip():
            return _str_(row, key, required=True, max_len=max_len) or ""
        kind = kind or entity
        base = PLACEHOLDER_NAMES[kind]
        taken = self._taken_names.get(kind)
        if taken is None:
            taken = {
                other[key] for other in self._lists.get(entity, [])
                if isinstance(other, dict) and isinstance(other.get(key), str)
            }
            self._taken_names[kind] = taken
        name, suffix = base, 2
        while name in taken:
            name, suffix = f"{base} ({suffix})", suffix + 1
        taken.add(name)
        self.placeholders.append(Placeholder(entity=entity, index=index, name=name))
        return name

    def tag_name(self, name: str) -> str:
        """物品上的標籤名稱；空白的對應到同一個補上名稱的標籤。"""
        if name.strip():
            return name
        if self.blank_tag is None:
            self.blank_tag = self.row_name("tags", 0, {"name": name}, max_len=50)
        return self.blank_tag

    def item_ref(self, src: str | None, valid: set[str]) -> None:
        if src in valid:
            return
        if src in self.rejected_items:
            raise _ParentRejected("所屬的物品不合格")
        raise _RowError("參照的物品不存在於備份檔內", code="invalid_reference", field="item_id")

    def count(self, key: str, amount: int = 1) -> None:
        self._warn_counts[key] = self._warn_counts.get(key, 0) + amount

    def text(self, text: str) -> None:
        if text not in self._warn_texts:
            self._warn_texts.append(text)

    def warnings(self, backup_currency: str, existing_currency: str) -> list[str]:
        out: list[str] = []
        c = self._warn_counts
        if self.mode == "create_only":
            out.append(
                f"幣別偏好僅於「取代」模式還原（目前 {existing_currency}，備份為 {backup_currency}）"
            )
        if c.get("images"):
            out.append(f"{c['images']} 件物品的圖片不還原（image 二進位檔不在備份內）")
        if c.get("unknown_parent"):
            out.append(
                f"{c['unknown_parent']} 個分類或位置的上一層不存在，已置於最上層"
            )
        if c.get("unknown_refs"):
            out.append(
                f"{c['unknown_refs']} 筆物品的分類／位置／倉庫參照不存在，已設為空"
            )
        if c.get("borrowers"):
            out.append(f"{c['borrowers']} 筆借還記錄的借用人不存在，已改為標籤")
        if c.get("groups"):
            out.append(f"{c['groups']} 個群組僅還原群組本身，成員不還原")
        if c.get("webhooks"):
            out.append(f"{c['webhooks']} 個 Webhook 已以停用狀態還原")
        if c.get("prefs_skipped"):
            out.append(f"{c['prefs_skipped']} 筆通知偏好與現有設定重疊，未覆蓋")
        if c.get("reconcile"):
            out.append(f"{c['reconcile']} 件物品的數量與未耗盡批次總和不一致")
        if self.placeholders:
            sample = list(dict.fromkeys(PLACEHOLDER_NAMES[p.entity] for p in self.placeholders))
            shown = "、".join(f"「{name}」" for name in sample[:3])
            out.append(f"{len(self.placeholders)} 筆資料的名稱是空白，已補上{shown}這類名稱，可在還原後修改")
        if c.get("stocktake_lines"):
            out.append(f"{c['stocktake_lines']} 筆盤點紀錄的物品不在備份中（例如已刪除），已略過這些盤點項目")
        if c.get("custom_values"):
            out.append(f"{c['custom_values']} 個自訂欄位值的欄位不在備份中，已略過")
        if c.get("loans_over_stock"):
            out.append(f"{c['loans_over_stock']} 筆借出紀錄的未歸還數量超過物品庫存，已照原樣還原")
        if c.get("openings_over_stock"):
            out.append(f"{c['openings_over_stock']} 筆開封紀錄的剩餘數量超過庫存，已照原樣還原")
        if c.get("items_unshared"):
            out.append(
                f"目前有 {c['items_unshared']} 件物品與家庭共用；共用設定不在備份中，還原後的物品都是私人的"
            )
        if c.get("shopping_receipts"):
            out.append("採買備份包含金額與退貨紀錄。AI 收據影像和原草稿連結不在備份中。")
        out.extend(self._warn_texts)
        return out


# ---------------------------------------------------------------------------
# 既有資料盤點／清空範圍
# ---------------------------------------------------------------------------


def _owned_item_ids(owner_id: UUID):
    """帳號所有物品（含軟刪除；清空範圍用）。"""
    return select(Item.id).where(Item.owner_id == owner_id)


def _wiped_stocktakes(owner_id: UUID, kept_groups: Iterable[UUID]):
    """取代時會清掉的盤點：家庭盤點是大家的紀錄（也不在備份裡），只清私人的與隨家庭一起消失的。"""
    own_groups = select(Group.id).where(Group.owner_id == owner_id, Group.id.not_in(list(kept_groups)))
    return and_(
        Stocktake.owner_id == owner_id,
        or_(Stocktake.household_id.is_(None), Stocktake.household_id.in_(own_groups)),
    )


async def existing_counts(
    session: AsyncSession, owner_id: UUID, retention: backup_retention.Retention | None = None
) -> dict[str, int]:
    """各實體目前列數（顯示「現有」用）。

    取代模式不算會保留的家庭盤點：它們不在備份裡也不會被清掉，算進來預覽會像是要消失。
    """
    stocktake_scope = Stocktake.owner_id == owner_id
    if retention is not None:
        stocktake_scope = _wiped_stocktakes(owner_id, retention.groups.values())
    not_deleted_item_ids = select(Item.id).where(
        Item.owner_id == owner_id, Item.is_deleted.is_(False)
    )

    async def count(stmt) -> int:
        return int((await session.execute(stmt)).scalar_one())

    return {
        "items": await count(
            select(func.count()).select_from(Item).where(
                Item.owner_id == owner_id, Item.is_deleted.is_(False)
            )
        ),
        "categories": await count(
            select(func.count()).select_from(Category).where(Category.owner_id == owner_id)
        ),
        "locations": await count(
            select(func.count()).select_from(Location).where(Location.owner_id == owner_id)
        ),
        "tags": await count(
            select(func.count()).select_from(Tag).where(Tag.owner_id == owner_id)
        ),
        "warehouses": await count(
            select(func.count()).select_from(Warehouse).where(Warehouse.owner_id == owner_id)
        ),
        "item_types": await count(
            select(func.count()).select_from(ItemType).where(ItemType.owner_id == owner_id)
        ),
        "custom_fields": await count(
            select(func.count()).select_from(CustomField).where(CustomField.owner_id == owner_id)
        ),
        "item_templates": await count(
            select(func.count()).select_from(ItemTemplate).where(ItemTemplate.owner_id == owner_id)
        ),
        "item_custom_values": await count(
            select(func.count()).select_from(ItemCustomValue).where(
                ItemCustomValue.item_id.in_(not_deleted_item_ids)
            )
        ),
        "item_batches": await count(
            select(func.count()).select_from(ItemBatch).where(
                ItemBatch.item_id.in_(not_deleted_item_ids)
            )
        ),
        "home_records": await count(
            select(func.count()).select_from(HomeRecord).where(HomeRecord.item_id.in_(not_deleted_item_ids))
        ),
        "shopping_budgets": await count(
            select(func.count()).select_from(ShoppingBudget).where(ShoppingBudget.owner_id == owner_id)
        ),
        "shopping_entries": await count(
            select(func.count()).select_from(ShoppingEntry).where(ShoppingEntry.owner_id == owner_id)
        ),
        "loans": await count(
            select(func.count()).select_from(ItemLoan).where(
                ItemLoan.item_id.in_(not_deleted_item_ids)
            )
        ),
        "quantity_logs": await count(
            select(func.count()).select_from(QuantityLog).where(
                QuantityLog.item_id.in_(not_deleted_item_ids)
            )
        ),
        "item_versions": await count(
            select(func.count()).select_from(ItemVersion).where(
                ItemVersion.item_id.in_(not_deleted_item_ids)
            )
        ),
        "lists": await count(
            select(func.count()).select_from(UserList).where(UserList.owner_id == owner_id)
        ),
        "vouchers": await count(
            select(func.count()).select_from(Voucher).where(Voucher.owner_id == owner_id)
        ),
        "stocktakes": await count(
            select(func.count()).select_from(Stocktake).where(stocktake_scope)
        ),
        "webhooks": await count(
            select(func.count()).select_from(Webhook).where(Webhook.owner_id == owner_id)
        ),
        "notification_preferences": await count(
            select(func.count()).select_from(NotificationPreference).where(
                NotificationPreference.user_id == owner_id
            )
        ),
        "groups_owned": await count(
            select(func.count()).select_from(Group).where(Group.owner_id == owner_id)
        ),
        "preferences": 1,
    }


def _wipe_statements(
    owner_id: UUID, keep: dict[str, set[Any]]
) -> list[tuple[str, Any, Any]]:
    """replace 清空語句（依賴序；items 之子表在 items 之前）。

    每項為 `(標籤, 表／模型, where 條件)`；`wipe_counts` 以此計數、
    `wipe_owner_data` 以此順序刪除。`keep` 是別人還在用的列
    （`backup_retention.Retention.kept()`），連同屬於那些家庭的採買與盤點都不刪。

    不清除：audit_logs、api_tokens、images、notifications、外部管道綁定、
    item_transfers、「我加入他人群組」的 group_members。
    """
    item_ids = _owned_item_ids(owner_id)
    own_lists = select(UserList.id).where(UserList.owner_id == owner_id)
    own_webhooks = select(Webhook.id).where(Webhook.owner_id == owner_id)
    own_tags = select(Tag.id).where(Tag.owner_id == owner_id, Tag.id.not_in(keep["tags"]))
    own_groups = select(Group.id).where(Group.owner_id == owner_id, Group.id.not_in(keep["groups"]))
    stocktake_scope = _wiped_stocktakes(owner_id, keep["groups"])
    own_stocktakes = select(Stocktake.id).where(stocktake_scope)
    shopping_scope = or_(ShoppingEntry.owner_id == owner_id, ShoppingEntry.household_id.in_(own_groups))
    own_shopping = select(ShoppingEntry.id).where(shopping_scope)

    return [
        ("item_aliases", ItemAlias, ItemAlias.item_id.in_(item_ids)),
        ("item_daily_use_people", DailyUsePerson, DailyUsePerson.item_id.in_(item_ids)),
        ("item_daily_uses", DailyUse, DailyUse.item_id.in_(item_ids)),
        ("item_merges", ItemMerge, or_(ItemMerge.source_id.in_(item_ids), ItemMerge.target_id.in_(item_ids))),
        ("shopping_events", ShoppingEvent, ShoppingEvent.entry_id.in_(own_shopping)),
        ("shopping_entries", ShoppingEntry, shopping_scope),
        ("shopping_budgets", ShoppingBudget,
         or_(ShoppingBudget.owner_id == owner_id, ShoppingBudget.household_id.in_(own_groups))),
        ("home_records", HomeRecord, HomeRecord.item_id.in_(item_ids)),
        ("shopping_inventory_movements", InventoryMovement, InventoryMovement.item_id.in_(item_ids)),
        ("item_batches", ItemBatch, ItemBatch.item_id.in_(item_ids)),
        ("item_loans", ItemLoan, ItemLoan.item_id.in_(item_ids)),
        ("quantity_logs", QuantityLog, QuantityLog.item_id.in_(item_ids)),
        ("item_versions", ItemVersion, ItemVersion.item_id.in_(item_ids)),
        ("item_custom_values", ItemCustomValue, ItemCustomValue.item_id.in_(item_ids)),
        (
            "item_tags",
            item_tags,
            or_(item_tags.c.item_id.in_(item_ids), item_tags.c.tag_id.in_(own_tags)),
        ),
        (
            "stocktake_items",
            StocktakeItem,
            or_(StocktakeItem.stocktake_id.in_(own_stocktakes), StocktakeItem.item_id.in_(item_ids)),
        ),
        ("stocktakes", Stocktake, stocktake_scope),
        ("list_entries", ListEntry, ListEntry.list_id.in_(own_lists)),
        ("lists", UserList, UserList.owner_id == owner_id),
        ("vouchers", Voucher, Voucher.owner_id == owner_id),
        (
            "webhook_deliveries",
            WebhookDelivery,
            WebhookDelivery.webhook_id.in_(own_webhooks),
        ),
        ("webhooks", Webhook, Webhook.owner_id == owner_id),
        ("items", Item, Item.owner_id == owner_id),
        ("categories", Category, _wiped_rows(Category, owner_id, keep["categories"])),
        ("locations", Location, _wiped_rows(Location, owner_id, keep["locations"])),
        ("tags", Tag, _wiped_rows(Tag, owner_id, keep["tags"])),
        ("warehouses", Warehouse, _wiped_rows(Warehouse, owner_id, keep["warehouses"])),
        ("item_types", ItemType, ItemType.owner_id == owner_id),
        ("custom_fields", CustomField, _wiped_rows(CustomField, owner_id, keep["custom_fields"])),
        ("item_templates", ItemTemplate, ItemTemplate.owner_id == owner_id),
        (
            "notification_preferences",
            NotificationPreference,
            NotificationPreference.user_id == owner_id,
        ),
        ("group_members", GroupMember, GroupMember.group_id.in_(own_groups)),
        ("groups_owned", Group, _wiped_rows(Group, owner_id, keep["groups"])),
    ]


def _wiped_rows(model: Any, owner_id: UUID, keep: set[Any]):
    return and_(model.owner_id == owner_id, model.id.not_in(keep))


async def wipe_counts(session: AsyncSession, owner_id: UUID, keep: dict[str, set[Any]]) -> int:
    """回傳 replace 模式將刪除的列數合計（不執行刪除）。"""
    total = 0
    for _label, target, where in _wipe_statements(owner_id, keep):
        count_stmt = select(func.count()).select_from(target).where(where)
        total += int((await session.execute(count_stmt)).scalar_one())
    return total


async def wipe_owner_data(session: AsyncSession, owner_id: UUID, keep: dict[str, set[Any]]) -> int:
    """執行 replace 清空（呼叫端負責交易）；回傳刪除列數合計。"""
    # Keep history in groups owned by others when one of their inventory links is removed.
    await session.execute(update(ShoppingEntry).where(
        ShoppingEntry.item_id.in_(_owned_item_ids(owner_id)),
    ).values(item_id=None))
    # 別人的物品若還掛著他已經看不到的位置／分類（共用早已結束的舊連結），與外鍵的
    # SET NULL 結果相同；不更新 updated_at，那不是對方的修改。
    for model, column, label in (
        (Location, Item.location_id, "locations"), (Category, Item.category_id, "categories"),
    ):
        wiped = select(model.id).where(_wiped_rows(model, owner_id, keep[label]))
        await session.execute(
            update(Item).where(Item.owner_id != owner_id, column.in_(wiped))
            .values({column.key: None, "updated_at": Item.updated_at})
            .execution_options(synchronize_session=False)
        )
    total = 0
    for _label, target, where in _wipe_statements(owner_id, keep):
        if target is Location:
            # parent_id 是 RESTRICT：由葉往根一層一層刪，不依賴資料庫在同一句刪除裡的檢查時機。
            child = aliased(Location)
            where = and_(where, ~exists().where(child.parent_id == Location.id).correlate(Location))
        while True:
            result = await session.execute(
                delete(target).where(where).execution_options(synchronize_session=False)
            )
            total += int(result.rowcount or 0)
            if target is not Location or not result.rowcount:
                break
    return total


# ---------------------------------------------------------------------------
# 名稱匹配解析器
# ---------------------------------------------------------------------------


class _NameMap:
    """名稱匹配解析器（tags／warehouses）：既有列沿用、pending 沿用、否則建立。

    `existing` 是可以沿用的列：`create_only` 是全部既有列，`replace` 只有不會被清掉的
    （別人的物品還在用的）。
    """

    def __init__(self, ctx: _Ctx, entity: str, existing: dict[str, int]) -> None:
        self.ctx = ctx
        self.entity = entity
        self.existing = existing
        self.pending: set[str] = set()
        self.used: set[str] = set()

    def ensure(
        self, name: str, *, implicit: bool = False, extra: dict[str, Any] | None = None
    ) -> dict[str, Any] | None:
        """確保 `name` 有對應列；沿用既有／pending 時回 None（不建列）。"""
        summary = self.ctx.summaries[self.entity]
        self.used.add(name)
        if implicit:
            summary.imported += 1
        if name in self.existing:
            summary.reused += 1
            return None
        if name in self.pending:
            summary.reused += 1
            return None
        self.pending.add(name)
        summary.created += 1
        record: dict[str, Any] = {"action": "create", "name": name}
        if extra:
            record.update(extra)
        self.ctx.records[self.entity].append(record)
        return record


def _obj(raw: Any, *, label: str = "列") -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise _RowError(f"{label}必須是 JSON 物件")
    return raw


def _name_hint(raw: Any) -> Optional[str]:
    if isinstance(raw, dict):
        name = raw.get("name")
        if isinstance(name, str):
            return name
    return None


def _resolve_hierarchy(
    ctx: _Ctx,
    entity: str,
    rows: list[Any],
    *,
    parse_fn,
    existing_keys: dict[tuple, int],
    shared_tree: backup_retention.OwnTree | None = None,
    same_account: bool = False,
) -> dict[int, tuple[str, int]]:
    """解析樹狀 taxonomy（categories／locations）並回傳 src_id → 解析結果。

    回傳值：`("existing", db_id)`（沿用既有列）或 `("create", src_id)`。

    `create_only` 沿用任何同名的既有列（`existing_keys`）。`replace` 會清空，既有的名稱不算
    衝突；只有與家庭共用的樹（`shared_tree`）就地更新，家人放在裡面的物品才不會失去位置。
    """
    nodes: dict[int, dict[str, Any]] = {}
    order: list[int] = []
    index_by_src: dict[int, int] = {}
    for index, raw in enumerate(rows):
        try:
            row = _obj(raw)
            raw_name = row.get("name")
            node = parse_fn(row, index)
            # 對應既有的列時用檔案裡的原始名稱（空白名稱的舊列才找得到自己）。
            node["match_name"] = raw_name if isinstance(raw_name, str) else node["name"]
        except _RowError as exc:
            ctx.error(entity, index, _name_hint(raw), exc)
            continue
        src = node["src_id"]
        if src in nodes:
            ctx.error(entity, index, node["name"], f"id 重複（{src}）", "duplicate")
            continue
        nodes[src] = node
        order.append(src)
        index_by_src[src] = index

    # 上層鏈無法終止於根（含成環）的節點 → 錯誤列；其餘指向它們的節點再視為上層不存在。
    def unresolvable(src: int) -> bool:
        seen: set[int] = set()
        cur: Optional[int] = src
        while cur is not None:
            if cur in seen:
                return True
            seen.add(cur)
            node = nodes.get(cur)
            if node is None:
                return False
            cur = node["parent_src"]
        return False

    bad_srcs = [src for src in order if unresolvable(src)]
    for src in bad_srcs:
        node = nodes.pop(src)
        order.remove(src)
        ctx.error(
            entity, index_by_src[src], node["name"], "上層階層成環，無法解析", "invalid_reference"
        )

    resolved: dict[int, tuple[str, int]] = {}
    taken: set[tuple] = set(existing_keys.keys()) if ctx.reuse_enabled else set()
    src_names = {src: node["match_name"] for src, node in nodes.items()} if same_account else {}
    emitting: set[int] = set()

    def resolve(src: int) -> tuple[str, int]:
        if src in resolved:
            return resolved[src]
        if src in emitting:  # 防禦：成環節點已於前置檢查移除，此處理論上不觸發
            raise BackupFormatError(f"「{entity}」階層成環，無法解析")
        emitting.add(src)
        node = nodes[src]
        parent_src = node["parent_src"]
        if parent_src is not None and parent_src not in nodes:
            ctx.count("unknown_parent")
            parent_src = None
        parent_ref: Optional[tuple[str, int]] = None
        scope: Any = None
        if parent_src is not None:
            parent_res = resolve(parent_src)
            if parent_res[0] == "existing":
                parent_ref = ("existing", parent_res[1])
                scope = ("db", parent_res[1])
            else:
                parent_ref = ("src", parent_src)
                scope = ("src", parent_src)
        key = (scope, node["name"])
        shared_id = None
        if shared_tree is not None:
            shared_id = shared_tree.match(
                src, node["match_name"], scope[1] if scope and scope[0] == "db" else None,
                is_root=parent_ref is None, src_names=src_names,
            )
        if shared_tree is not None and shared_id is not None:
            shared_tree.claimed.add(shared_id)
            if scope is not None:  # 共用的根與私人的根各有各的唯一範圍，不互相佔用名稱
                taken.add(key)
            ctx.records[entity].append({
                "action": "update", "id": shared_id, "src_id": src,
                "name": node["name"], "extra": node.get("extra", {}),
            })
            ctx.summaries[entity].reused += 1
            outcome: tuple[str, int] = ("existing", shared_id)
        elif ctx.reuse_enabled and key in existing_keys:
            outcome = ("existing", existing_keys[key])
            ctx.summaries[entity].reused += 1
        else:
            final_name = node["name"]
            renamed = False
            if key in taken:
                suffix = 2
                while (scope, f"{final_name} ({suffix})") in taken:
                    suffix += 1
                final_name = f"{final_name} ({suffix})"
                renamed = True
            taken.add((scope, final_name))
            record = {
                "action": "create",
                "src_id": src,
                "name": final_name,
                "parent": parent_ref,
                "renamed": renamed,
            }
            record.update(node.get("extra", {}))
            ctx.records[entity].append(record)
            summary = ctx.summaries[entity]
            if renamed:
                summary.renamed += 1
            else:
                summary.created += 1
            outcome = ("create", src)
        resolved[src] = outcome
        emitting.discard(src)
        return outcome

    for src in order:
        if src in nodes:
            resolve(src)
    return resolved


def _parse_category(raw: dict[str, Any], index: int, ctx: _Ctx) -> dict[str, Any]:
    src = _int_(raw, "id", required=True, min_value=1)
    name = ctx.row_name("categories", index, raw, max_len=100)
    parent_src = _int_(raw, "parent_id", min_value=1)
    if parent_src == src:
        raise _RowError("parent_id 不可指向自己", code="invalid_reference", field="parent_id")
    return {"src_id": src, "name": name, "parent_src": parent_src}


def _parse_location(raw: dict[str, Any], index: int, ctx: _Ctx) -> dict[str, Any]:
    src = _int_(raw, "id", required=True, min_value=1)
    name = ctx.row_name("locations", index, raw, max_len=50)
    parent_src = _int_(raw, "parent_id", min_value=1)
    if parent_src == src:
        raise _RowError("parent_id 不可指向自己", code="invalid_reference", field="parent_id")
    region = None
    if raw.get("plan_region") is not None:
        try:
            region = PlanRegion.model_validate(raw["plan_region"]).model_dump()
        except ValidationError:
            ctx.text(f"位置「{name}」的 plan_region 不合格，已略過區域")
    return {
        "src_id": src,
        "name": name,
        "parent_src": parent_src,
        "extra": {
            "plan_region": region,
            "kind": _str_(raw, "kind", max_len=20),
            "sort_order": _int_(raw, "sort_order", default=0, min_value=0) or 0,
        },
    }


# ---------------------------------------------------------------------------
# build_plan
# ---------------------------------------------------------------------------


def _prepare_payload(payload: Any) -> tuple[int, dict[str, list[Any]], dict[str, Any]]:
    if not isinstance(payload, dict):
        raise BackupFormatError("備份檔根層必須是 JSON 物件")
    version = payload.get("format_version")
    if isinstance(version, bool) or not isinstance(version, int):
        raise BackupFormatError("備份檔缺少有效的 format_version")
    if version < 1:
        raise BackupFormatError(f"不支援的備份格式版本（{version}）")
    if version > FORMAT_VERSION:
        raise BackupFormatError(
            f"備份檔版本（{version}）高於本系統支援的版本（{FORMAT_VERSION}）"
        )
    entity_lists: dict[str, list[Any]] = {}
    for key in ENTITY_KEYS:
        if key == "preferences":
            continue
        value = payload.get(key, [])
        if value is None:
            value = []
        if not isinstance(value, list):
            raise BackupFormatError(f"{key} 必須是陣列")
        entity_lists[key] = value
    preferences = payload.get("preferences")
    if preferences is not None and not isinstance(preferences, dict):
        raise BackupFormatError("preferences 必須是物件")
    return version, entity_lists, (preferences or {})


def _parse_home_records(ctx: _Ctx, rows: list[Any], items: set[str], now: datetime) -> None:
    away_items: set[str] = set()
    batches = {(r["item_src"], r["old_id"]): r for r in ctx.records["item_batches"] if r["old_id"]}
    available = {(r["src_id"], None): r["quantity"] for r in ctx.records["items"]}
    available.update({key: rec["quantity"] for key, rec in batches.items()})
    for index, raw in enumerate(rows):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id", required=True)
            ctx.item_ref(item_src, items)
            kind = row.get("kind")
            if kind not in ("opened", "maintenance", "warranty", "away", "missing", "storage", "storage_history"):
                raise _RowError("kind 不是支援的家庭物品紀錄類型")
            due_on = _date_(row, "due_on")
            if due_on is None:
                raise _RowError("due_on 為必填")
            opened_on = _date_(row, "opened_on")
            # 開封已過期的批次時，期限會提早到批次的到期日，可能早於開封日。
            if (opened_on is None) != (kind != "opened"):
                raise _RowError("opened_on 與紀錄類型或到期日不符")
            interval_days = _int_(row, "interval_days", min_value=1, max_value=3650)
            if interval_days and kind != "maintenance":
                raise _RowError("只有保養紀錄可設定週期")
            completed_at = _dt_(row, "completed_at")
            zone = _str_(row, "storage_zone")
            storage = kind in ("storage", "storage_history")
            if (zone is not None) != storage or zone not in (None, "chilled", "ambient", "frozen"):
                raise _RowError("保存區域格式錯誤")
            if storage and completed_at is None:
                raise _RowError("存放方式紀錄須有完成時間")
            batch_src = _str_(row, "batch_id") if kind != "storage_history" else None
            pair = (item_src, batch_src)
            if batch_src and pair not in batches:
                raise _RowError("指定批次不屬於此物品")
            opened = _int_(row, "opening_quantity", min_value=1, max_value=2147483647)
            remaining = _int_(row, "remaining_quantity", min_value=0, max_value=INT32_MAX if opened is None else opened)
            if (opened is None) != (remaining is None) or (opened and kind != "opened"):
                raise _RowError("開封數量不符")
            if remaining and completed_at is None:
                if available[pair] < remaining:
                    ctx.count("openings_over_stock")
                available[pair] -= remaining
            record = {
                "batch_id": batches[pair]["new_id"] if batch_src else None,
                "opening_quantity": opened, "remaining_quantity": remaining, "storage_zone": zone,
                "completion_note": _str_(row, "completion_note", max_len=240),
                "item_src": item_src, "kind": kind, "due_on": due_on, "opened_on": opened_on,
                "note": _str_(row, "note", max_len=240) or "", "interval_days": interval_days,
                "notified_on": _date_(row, "notified_on"), "created_at": _dt_(row, "created_at", default=now),
                "completed_at": completed_at,
            }
            if kind in ("away", "missing") and completed_at is None:
                if item_src in away_items:
                    raise _RowError("同一物品有多筆未完成的外出或遺失紀錄")
                away_items.add(item_src)
        except _RowError as exc:
            ctx.error("home_records", index, None, exc)
            continue
        ctx.summaries["home_records"].created += 1
        ctx.records["home_records"].append(record)


def _shopping_currency(row: dict[str, Any], key: str = "currency") -> str | None:
    currency = _str_(row, key, max_len=3)
    if currency is not None and (len(currency) != 3 or not currency.isascii() or not currency.isalpha() or not currency.isupper()):
        raise _RowError("幣別必須為三個大寫英文字母")
    return currency


async def _parse_shopping_budgets(ctx: _Ctx, session: AsyncSession, owner_id: UUID, rows: list[Any]) -> None:
    wanted = set()
    existing = set()
    if ctx.reuse_enabled and rows:
        existing = set((await session.execute(
            select(ShoppingBudget.month, ShoppingBudget.currency).where(ShoppingBudget.owner_id == owner_id)
        )).all())
    for index, raw in enumerate(rows):
        try:
            row = _obj(raw)
            month = _date_(row, "month")
            currency = _shopping_currency(row)
            amount = _decimal_(row, "amount")
            if month is None or month.day != 1 or month.year == 9999 or currency is None or amount is None:
                raise _RowError("預算須填入月份首日、幣別和金額")
            key = month, currency
            if key in wanted:
                raise _RowError("同一個月份的幣別預算重複")
            wanted.add(key)
        except _RowError as exc:
            ctx.error("shopping_budgets", index, None, exc)
            continue
        if key in existing:
            ctx.summaries["shopping_budgets"].skipped += 1
        else:
            ctx.summaries["shopping_budgets"].created += 1
            ctx.records["shopping_budgets"].append({"month": month, "currency": currency, "amount": amount})


def _parse_shopping(ctx: _Ctx, rows: list[Any], items: set[str], now: datetime) -> None:
    active_items: set[str] = set()
    batch_map = {(rec["item_src"], rec["old_id"]): rec["new_id"]
                 for rec in ctx.records["item_batches"] if rec["old_id"]}
    allowed_actions = (*get_args(ShoppingAction), "add")
    for index, raw in enumerate(rows):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id")
            if item_src is not None:
                ctx.item_ref(item_src, items)
            status = row.get("status")
            if status not in get_args(ShoppingStatus):
                raise _RowError("status 不是支援的採買狀態")
            terminal = status in ("received", "cancelled")
            if item_src is not None and not terminal and item_src in active_items:
                raise _RowError("同一物品有多筆待處理採買紀錄")
            requested = _int_(row, "requested_quantity", required=True, min_value=1, max_value=2_147_483_647)
            received = _int_(row, "received_quantity", required=True, min_value=0, max_value=requested)
            if (status == "received" and received != requested) or (not terminal and received == requested):
                raise _RowError("採買狀態與入庫數量不符")
            if status == "partial" and received == 0:
                raise _RowError("部分入庫狀態需要入庫數量")
            pending = _int_(row, "pending_quantity", min_value=1, max_value=requested - received)
            expiry = _date_(row, "pending_expiry_date")
            if (status == "purchased") != (pending is not None) or (expiry is not None and pending is None):
                raise _RowError("待入庫數量或效期與採買狀態不符")
            event_rows = row.get("events", [])
            if not isinstance(event_rows, list):
                raise _RowError("events 必須是陣列")
            unlisted = _bool_(row, "unlisted")
            if unlisted and (item_src is not None or received > 0):
                raise _RowError("未建檔商品無法參照庫存或有已入庫數量")
            pending_price = _decimal_(row, "pending_price")
            pending_currency = _shopping_currency(row, "pending_currency")
            if (pending_price is None) != (pending_currency is None) or (pending_price is not None and status != "purchased"):
                raise _RowError("待入庫金額或幣別與採買狀態不符")
            events = []
            original_events = {}
            for position, raw_event in enumerate(event_rows):
                event = _obj(raw_event)
                action = event.get("action")
                if action not in allowed_actions:
                    raise _RowError("不支援的採買活動")
                src_event = _str_(event, "id") or f"#{position}"
                if src_event in original_events:
                    raise _RowError("採買活動 id 重複")
                event_id = uuid4()
                quantity = _int_(event, "quantity", min_value=1, max_value=2_147_483_647)
                amount = _decimal_(event, "amount")
                currency = _shopping_currency(event)
                if amount is not None and currency is None:
                    raise _RowError("採買活動金額須有幣別")
                related_src = _str_(event, "related_event_id")
                related_id = None
                stock = None
                if event.get("stock_receipt") is not None:
                    original_stock = _obj(event["stock_receipt"])
                    if action != "receive" or quantity is None:
                        raise _RowError("庫存收貨參照需有入庫活動與數量")
                    tracked = _bool_(original_stock, "tracked")
                    batches = _obj(original_stock.get("batches", {}))
                    total = _int_(original_stock, "quantity", required=True, min_value=quantity, max_value=2_147_483_647)
                    if tracked:
                        if len(batches) != 1 or next(iter(batches.values())) != quantity:
                            raise _RowError("收貨批次與採買入庫數量不符")
                        original_batch = next(iter(batches))
                        new_batch = batch_map.get((item_src, original_batch))
                        if new_batch:
                            stock = {"quantity": total, "tracked": True, "batches": {str(new_batch): quantity}}
                    elif item_src and not batches:
                        stock = {"quantity": total, "tracked": False, "batches": {}}
                if action == "return":
                    original = original_events.get(related_src)
                    if original is None or original["action"] != "receive" or (quantity is None and not amount):
                        raise _RowError("退貨須對應已入庫的活動")
                    related_id = original["id"]
                    original["returned"] += quantity or 0
                    original["refunded"] += amount or Decimal(0)
                    if original["returned"] > (original["quantity"] or 0) or original["refunded"] > (original["amount"] or Decimal(0)):
                        raise _RowError("退貨的數量或退款超過原採買紀錄")
                    if amount is not None and original["currency"] != currency:
                        raise _RowError("退款幣別與原採買紀錄不同")
                elif related_src is not None:
                    raise _RowError("只有退貨活動可指定原收貨")
                entry_event = {
                    "id": event_id, "action": action, "related_event_id": related_id, "stock": stock,
                    "actor_name": _str_(event, "actor_name", required=True, max_len=64),
                    "quantity": quantity, "expiry_date": _date_(event, "expiry_date"),
                    "amount": amount, "currency": currency, "store": _str_(event, "store", max_len=100),
                    "note": _str_(event, "note", max_len=200), "unit": _str_(event, "unit", max_len=32),
                    "created_at": _dt_(event, "created_at", default=now),
                }
                events.append(entry_event)
                original_events[src_event] = {**entry_event, "returned": 0, "refunded": Decimal(0)}
            record = {
                "id": uuid4(), "item_src": item_src, "assigned": _bool_(row, "assigned"), "events": events,
                "fields": {
                    "item_name": ctx.row_name("shopping_entries", index, row, max_len=200, key="item_name"),
                    "unit": _str_(row, "unit", max_len=32) or "",
                    "requested_quantity": requested, "received_quantity": received, "pending_quantity": pending,
                    "pending_expiry_date": expiry, "status": status, "updated_at": _dt_(row, "updated_at", default=now),
                    "store": _str_(row, "store", max_len=100), "unlisted": unlisted,
                    "out_of_stock": _bool_(row, "out_of_stock"),
                    "pack_size": _int_(row, "pack_size", min_value=1, max_value=2_147_483_647),
                    "pending_price": pending_price, "pending_currency": pending_currency,
                },
            }
        except _RowError as exc:
            ctx.error("shopping_entries", index, None, exc)
            continue
        if item_src is not None and not terminal:
            active_items.add(item_src)
        ctx.summaries["shopping_entries"].created += 1
        ctx.records["shopping_entries"].append(record)
        if events or status == "purchased":
            ctx.count("shopping_receipts")


async def build_plan(
    session: AsyncSession, owner_id: UUID, payload: Any, *, mode: Literal["create_only", "replace"]
) -> Plan:
    if mode not in ("create_only", "replace"):
        raise BackupFormatError(f"不支援的匯入模式（{mode}）")
    version, lists, preferences = _prepare_payload(payload)

    ctx = _Ctx(mode, lists)
    for key, rows in lists.items():
        ctx.summaries[key].imported = len(rows)
    ctx.summaries["preferences"].imported = 1
    retention = await backup_retention.load(session, owner_id) if mode == "replace" else None
    ctx.retention = retention
    for key, value in (await existing_counts(session, owner_id, retention)).items():
        ctx.summaries[key].existing = value
    same_account = payload.get("owner_id") == str(owner_id)

    # ---- categories / locations（樹狀，名稱匹配）----
    cat_rows = (await session.execute(
        select(Category.id, Category.parent_id, Category.name).where(
            Category.owner_id == owner_id
        )
    )).all()
    existing_cat_keys = {
        ((("db", row.parent_id) if row.parent_id is not None else None), row.name): row.id
        for row in cat_rows
    }
    resolved_categories = _resolve_hierarchy(
        ctx, "categories", lists["categories"],
        parse_fn=lambda raw, index: _parse_category(raw, index, ctx),
        existing_keys=existing_cat_keys,
        shared_tree=retention.categories if retention else None, same_account=same_account,
    )

    loc_rows = (await session.execute(
        select(Location.id, Location.parent_id, Location.name).where(
            Location.owner_id == owner_id
        )
    )).all()
    existing_loc_keys = {
        ((("db", row.parent_id) if row.parent_id is not None else None), row.name): row.id
        for row in loc_rows
    }
    resolved_locations = _resolve_hierarchy(
        ctx, "locations", lists["locations"],
        parse_fn=lambda raw, index: _parse_location(raw, index, ctx),
        existing_keys=existing_loc_keys,
        shared_tree=retention.locations if retention else None, same_account=same_account,
    )

    # ---- tags / warehouses（名稱匹配）----
    tag_rows = (await session.execute(
        select(Tag.name, Tag.id).where(Tag.owner_id == owner_id)
    )).all()
    tag_map = _NameMap(
        ctx, "tags", dict(retention.tags) if retention else {row.name: row.id for row in tag_rows}
    )
    for index, raw in enumerate(lists["tags"]):
        try:
            name = ctx.row_name("tags", index, _obj(raw), max_len=50)
            if not raw["name"].strip():
                ctx.blank_tag = name
        except _RowError as exc:
            ctx.error("tags", index, _name_hint(raw), exc)
            continue
        tag_map.ensure(name)

    wh_rows = (await session.execute(
        select(Warehouse.name, Warehouse.id).where(Warehouse.owner_id == owner_id)
    )).all()
    warehouse_map = _NameMap(
        ctx, "warehouses",
        dict(retention.warehouses) if retention else {row.name: row.id for row in wh_rows},
    )
    #: 匯出檔內庫房 id → 名稱（物品以 warehouse_id 參照）
    wh_src_name: dict[int, str] = {}
    for index, raw in enumerate(lists["warehouses"]):
        try:
            row = _obj(raw)
            name = ctx.row_name("warehouses", index, row, max_len=100)
            description = _str_(row, "description")
            src = _int_(row, "id", min_value=1)
        except _RowError as exc:
            ctx.error("warehouses", index, _name_hint(raw), exc)
            continue
        if src is not None:
            wh_src_name[src] = name
        if retention and name in retention.warehouses:
            ctx.records["warehouses"].append(
                {"action": "update", "id": retention.warehouses[name], "description": description}
            )
        warehouse_map.ensure(name, extra={"description": description})

    # ---- item_types / custom_fields / item_templates（一律新建，重名加後綴）----
    it_existing = {
        row.name for row in (await session.execute(
            select(ItemType.name).where(ItemType.owner_id == owner_id)
        )).all()
    }
    it_taken = set(it_existing) if ctx.reuse_enabled else set()
    for index, raw in enumerate(lists["item_types"]):
        try:
            row = _obj(raw)
            name = ctx.row_name("item_types", index, row, max_len=100)
            icon = _str_(row, "icon", max_len=50)
        except _RowError as exc:
            ctx.error("item_types", index, _name_hint(raw), exc)
            continue
        final = name
        renamed = False
        if final in it_taken:
            suffix = 2
            while f"{name} ({suffix})" in it_taken:
                suffix += 1
            final = f"{name} ({suffix})"
            renamed = True
        it_taken.add(final)
        if renamed:
            ctx.summaries["item_types"].renamed += 1
        else:
            ctx.summaries["item_types"].created += 1
        ctx.records["item_types"].append(
            {"action": "create", "name": final, "icon": icon, "renamed": renamed}
        )

    cf_existing = {
        row.name for row in (await session.execute(
            select(CustomField.name).where(CustomField.owner_id == owner_id)
        )).all()
    }
    kept_fields = dict(retention.custom_fields) if retention else {}
    cf_taken = set(cf_existing) if ctx.reuse_enabled else set(kept_fields)
    field_srcs: set[int] = set()
    for index, raw in enumerate(lists["custom_fields"]):
        try:
            row = _obj(raw)
            src = _int_(row, "id", required=True, min_value=1)
            name = ctx.row_name("custom_fields", index, row, max_len=80)
            field_type = _str_(row, "field_type", required=True, max_len=20)
            if field_type not in get_args(FieldType):
                raise _RowError("field_type 不是支援的欄位類型", field="field_type")
        except _RowError as exc:
            ctx.error("custom_fields", index, _name_hint(raw), exc)
            continue
        if src in field_srcs:
            ctx.error("custom_fields", index, name, f"id 重複（{src}）", "duplicate")
            continue
        if name in kept_fields and kept_fields[name][1] == field_type:
            # 轉移出去的物品還用著這個欄位：沿用同一列，對方的值才不會被一起刪掉。
            field_srcs.add(src)
            ctx.summaries["custom_fields"].reused += 1
            ctx.records["custom_fields"].append(
                # 取出後不再對應：備份裡可能有兩個同名欄位（自己的與別人轉移來的），各是一列。
                {"action": "reuse", "src_id": src, "id": kept_fields.pop(name)[0]}
            )
            continue
        final = name
        renamed = False
        if final in cf_taken:
            suffix = 2
            while f"{name} ({suffix})" in cf_taken:
                suffix += 1
            final = f"{name} ({suffix})"
            renamed = True
        cf_taken.add(final)
        if renamed:
            ctx.summaries["custom_fields"].renamed += 1
        else:
            ctx.summaries["custom_fields"].created += 1
        field_srcs.add(src)
        ctx.records["custom_fields"].append(
            {
                "action": "create",
                "src_id": src,
                "name": final,
                "field_type": field_type,
                "renamed": renamed,
            }
        )

    tpl_existing = {
        row.name for row in (await session.execute(
            select(ItemTemplate.name).where(ItemTemplate.owner_id == owner_id)
        )).all()
    }
    tpl_taken = set(tpl_existing) if ctx.reuse_enabled else set()
    for index, raw in enumerate(lists["item_templates"]):
        try:
            row = _obj(raw)
            name = ctx.row_name("item_templates", index, row, max_len=100)
            payload_value = row.get("payload")
            if not isinstance(payload_value, dict):
                raise _RowError("payload 必須是 JSON 物件")
        except _RowError as exc:
            ctx.error("item_templates", index, _name_hint(raw), exc)
            continue
        final = name
        renamed = False
        if final in tpl_taken:
            suffix = 2
            while f"{name} ({suffix})" in tpl_taken:
                suffix += 1
            final = f"{name} ({suffix})"
            renamed = True
        tpl_taken.add(final)
        if renamed:
            ctx.summaries["item_templates"].renamed += 1
        else:
            ctx.summaries["item_templates"].created += 1
        ctx.records["item_templates"].append(
            {
                "action": "create",
                "name": final,
                "payload": payload_value,
                "renamed": renamed,
            }
        )

    # ---- items ----
    now = datetime.now(timezone.utc)
    valid_item_srcs: set[str] = set()
    for index, raw in enumerate(lists["items"]):
        try:
            row = _obj(raw, label="物品列")
            try:
                asset = AssetData.model_validate(row["asset"]) if row.get("asset") is not None else None
            except ValueError as exc:
                raise _RowError("資產資料格式錯誤", field="asset") from exc
            try:
                daily_use = (
                    DailyUseBackup.model_validate(row["daily_use"]) if row.get("daily_use") is not None else None
                )
            except ValueError as exc:
                raise _RowError("每日用量格式錯誤", field="daily_use") from exc
            src = _str_(row, "id", required=True)
            name = ctx.row_name("items", index, row, max_len=200)
            description = _str_(row, "description")
            notes = _str_(row, "notes")
            barcode = _str_(row, "barcode", max_len=32)
            quantity = _int_(row, "quantity", default=1, min_value=0)
            min_quantity = _int_(row, "min_quantity", min_value=0)
            unit = _str_(row, "unit", max_len=32) or ""
            pack_size = _int_(row, "pack_size", default=1, min_value=1, max_value=2_147_483_647) or 1
            target_quantity = _int_(row, "target_quantity", min_value=0, max_value=2_147_483_647)
            measure_label = _str_(row, "measure_label", max_len=32) or None
            measure_factor = _int_(row, "measure_factor", min_value=2, max_value=1_000_000)
            if (measure_label is None) != (measure_factor is None):
                raise _RowError("份量單位和換算量需一起設定")
            aliases = _str_list(row, "aliases", max_items=25, max_len=120)
            alias_keys = [name_key(alias) for alias in aliases]
            if len(set(alias_keys)) != len(alias_keys) or any(not key or len(key) > 240 for key in alias_keys):
                raise _RowError("物品別名無效或重複")
            cost = _decimal_(row, "cost")
            track_batches = _bool_(row, "track_batches", default=False)
            is_favorite = _bool_(row, "is_favorite", default=False)
            tag_names = list(dict.fromkeys(
                ctx.tag_name(tag) for tag in _str_list(row, "tag_names", max_items=MAX_ITEM_TAGS, max_len=50)
            ))
            if row.get("image_id") is not None:
                ctx.count("images")

            cat_ref: Optional[tuple[str, int]] = None
            cat_src = _int_(row, "category_id", min_value=1)
            if cat_src is not None:
                got = resolved_categories.get(cat_src)
                if got is None:
                    ctx.count("unknown_refs")
                else:
                    cat_ref = got
            loc_ref: Optional[tuple[str, int]] = None
            loc_src = _int_(row, "location_id", min_value=1)
            if loc_src is not None:
                got = resolved_locations.get(loc_src)
                if got is None:
                    ctx.count("unknown_refs")
                else:
                    loc_ref = got
            warehouse_name: Optional[str] = None
            wh_id = _int_(row, "warehouse_id", min_value=1)
            if wh_id is not None:
                warehouse_name = wh_src_name.get(wh_id)
                if warehouse_name is None:
                    ctx.count("unknown_refs")

            created_at = _dt_(row, "created_at", default=now)
            updated_at = _dt_(row, "updated_at", default=created_at)
        except _RowError as exc:
            ctx.error("items", index, _name_hint(raw), exc)
            if isinstance(raw, dict) and isinstance(raw.get("id"), str):
                ctx.rejected_items.add(raw["id"])
            continue
        if src in valid_item_srcs:
            ctx.error("items", index, name, "id 重複", "duplicate")
            continue
        valid_item_srcs.add(src)
        ctx.summaries["items"].created += 1
        ctx.records["items"].append(
            {
                "action": "create",
                "src_id": src,
                "new_id": uuid4(),
                "name": name,
                "description": description,
                "barcode": barcode,
                "quantity": quantity if quantity is not None else 1,
                "asset": asset,
                "daily_use": daily_use,
                "min_quantity": min_quantity,
                "unit": unit,
                "pack_size": pack_size,
                "target_quantity": target_quantity,
                "measure_label": measure_label,
                "measure_factor": measure_factor,
                "aliases": list(zip(aliases, alias_keys, strict=True)),
                "cost": cost,
                "track_batches": track_batches,
                "notes": notes,
                "is_favorite": is_favorite,
                "category_ref": cat_ref,
                "location_ref": loc_ref,
                "warehouse_name": warehouse_name,
                "tag_names": tag_names,
                "created_at": created_at,
                "updated_at": updated_at,
            }
        )
        for tag_name in tag_names:
            tag_map.ensure(tag_name, implicit=True)

    # ---- item_custom_values ----
    seen_values: set[tuple[str, int]] = set()
    for index, raw in enumerate(lists["item_custom_values"]):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id", required=True)
            ctx.item_ref(item_src, valid_item_srcs)
            field_src = _int_(row, "custom_field_id", required=True, min_value=1)
            if (item_src, field_src) in seen_values:
                raise _RowError("同一物品的同自訂欄位值重複", code="duplicate")
            value = row.get("value")
        except _RowError as exc:
            ctx.error("item_custom_values", index, None, exc)
            continue
        if field_src not in field_srcs:
            # 別人轉移來的物品帶著對方的自訂欄位，舊版備份沒有匯出那個欄位的定義。
            ctx.summaries["item_custom_values"].skipped += 1
            ctx.count("custom_values")
            continue
        seen_values.add((item_src, field_src))
        ctx.summaries["item_custom_values"].created += 1
        ctx.records["item_custom_values"].append(
            {
                "action": "create",
                "item_src": item_src,
                "field_src": field_src,
                "value": value,
            }
        )

    # ---- item_batches ----
    tracked_item_srcs: set[str] = set()
    batch_ids: set[str] = set()
    for index, raw in enumerate(lists["item_batches"]):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id", required=True)
            ctx.item_ref(item_src, valid_item_srcs)
            quantity = _int_(row, "quantity", required=True, min_value=0)
            expiry_date = _date_(row, "expiry_date")
            received_at = _date_(row, "received_at")
            unit_cost = _decimal_(row, "unit_cost")
            note = _str_(row, "note")
            is_depleted = _bool_(row, "is_depleted", default=False)
            batch_id = _str_(row, "id")
            if batch_id:
                if batch_id in batch_ids:
                    raise _RowError("批次 id 重複", code="duplicate")
                batch_ids.add(batch_id)
            created_at = _dt_(row, "created_at", default=now)
        except _RowError as exc:
            ctx.error("item_batches", index, None, exc)
            continue
        tracked_item_srcs.add(item_src)
        ctx.summaries["item_batches"].created += 1
        ctx.records["item_batches"].append(
            {
                "action": "create",
                "item_src": item_src, "old_id": batch_id, "new_id": uuid4(),
                "quantity": quantity,
                "expiry_date": expiry_date,
                "received_at": received_at,
                "unit_cost": unit_cost,
                "note": note,
                "is_depleted": is_depleted,
                "created_at": created_at,
            }
        )
    # 有批次列的物品一律標記為批次追蹤（舊檔可能缺 track_batches 欄位）
    for item_rec in ctx.records["items"]:
        if item_rec["src_id"] in tracked_item_srcs:
            item_rec["track_batches"] = True

    _parse_home_records(ctx, lists["home_records"], valid_item_srcs, now)
    _parse_shopping(ctx, lists["shopping_entries"], valid_item_srcs, now)
    await _parse_shopping_budgets(ctx, session, owner_id, lists["shopping_budgets"])

    # ---- loans / quantity_logs / item_versions（user 參照統一存在性檢查）----
    user_id_strs: set[str] = set()
    pending_loans: list[dict[str, Any]] = []
    available = {item["src_id"]: item["quantity"] for item in ctx.records["items"]}
    for index, raw in enumerate(lists["loans"]):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id", required=True)
            ctx.item_ref(item_src, valid_item_srcs)
            borrower_user_id = _str_(row, "borrower_user_id")
            if borrower_user_id is not None:
                try:
                    UUID(borrower_user_id)
                except ValueError as exc:
                    raise _RowError("borrower_user_id 格式錯誤") from exc
                user_id_strs.add(borrower_user_id)
            borrower_label = _str_(row, "borrower_label", max_len=200)
            lent_at = _dt_(row, "lent_at", default=now)
            expected_return = _date_(row, "expected_return")
            returned_at = _dt_(row, "returned_at")
            notes = _str_(row, "notes")
            lent = _int_(row, "quantity", required=True, default=1, min_value=1, max_value=2147483647)
            returned = _int_(row, "returned_quantity", required=True, default=lent if returned_at else 0, min_value=0, max_value=lent)
            if (returned == lent) != (returned_at is not None):
                raise _RowError("歸還狀態與數量不符")
            if lent - returned > available[item_src]:
                # 分次借出上線前的舊紀錄沒有檢查庫存，數量 0 的物品也可能借出中。
                ctx.count("loans_over_stock")
            available[item_src] -= lent - returned
        except _RowError as exc:
            ctx.error("loans", index, None, exc)
            continue
        pending_loans.append(
            {
                "item_src": item_src,
                "borrower_user_id": borrower_user_id,
                "quantity": lent, "returned_quantity": returned,
                "borrower_label": borrower_label,
                "lent_at": lent_at,
                "expected_return": expected_return,
                "returned_at": returned_at,
                "notes": notes,
            }
        )

    pending_logs: list[dict[str, Any]] = []
    for index, raw in enumerate(lists["quantity_logs"]):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id", required=True)
            ctx.item_ref(item_src, valid_item_srcs)
            user_id = _str_(row, "user_id")
            if user_id is not None:
                try:
                    UUID(user_id)
                except ValueError as exc:
                    raise _RowError("user_id 格式錯誤") from exc
                user_id_strs.add(user_id)
            old_quantity = _int_(row, "old_quantity", required=True, min_value=0)
            new_quantity = _int_(row, "new_quantity", required=True, min_value=0)
            reason = _str_(row, "reason")
            created_at = _dt_(row, "created_at", default=now)
        except _RowError as exc:
            ctx.error("quantity_logs", index, None, exc)
            continue
        pending_logs.append(
            {
                "item_src": item_src,
                "user_id": user_id,
                "old_quantity": old_quantity,
                "new_quantity": new_quantity,
                "reason": reason,
                "created_at": created_at,
            }
        )

    pending_versions: list[dict[str, Any]] = []
    for index, raw in enumerate(lists["item_versions"]):
        try:
            row = _obj(raw)
            item_src = _str_(row, "item_id", required=True)
            ctx.item_ref(item_src, valid_item_srcs)
            user_id = _str_(row, "user_id")
            if user_id is not None:
                try:
                    UUID(user_id)
                except ValueError as exc:
                    raise _RowError("user_id 格式錯誤") from exc
                user_id_strs.add(user_id)
            snapshot = row.get("snapshot")
            if not isinstance(snapshot, dict):
                raise _RowError("snapshot 必須是 JSON 物件")
            created_at = _dt_(row, "created_at", default=now)
        except _RowError as exc:
            ctx.error("item_versions", index, None, exc)
            continue
        pending_versions.append(
            {
                "item_src": item_src,
                "user_id": user_id,
                "snapshot": snapshot,
                "created_at": created_at,
            }
        )

    existing_user_ids: set[str] = set()
    if user_id_strs:
        user_uuid_rows = (await session.execute(
            select(User.id).where(User.id.in_([UUID(x) for x in user_id_strs]))
        )).scalars().all()
        existing_user_ids = {str(u) for u in user_uuid_rows}

    for loan in pending_loans:
        borrower_user_id = loan["borrower_user_id"]
        if borrower_user_id is not None and borrower_user_id not in existing_user_ids:
            ctx.count("borrowers")
            borrower_user_id = None
        label = loan["borrower_label"]
        if not label and borrower_user_id is None:
            label = "（原借用人不存在）" if loan["borrower_user_id"] else "（未命名借用人）"
        ctx.summaries["loans"].created += 1
        ctx.records["loans"].append(
            {**loan, "borrower_user_id": borrower_user_id, "borrower_label": label}
        )

    for log in pending_logs:
        user_id = log["user_id"]
        if user_id is not None and user_id not in existing_user_ids:
            user_id = None
        ctx.summaries["quantity_logs"].created += 1
        ctx.records["quantity_logs"].append({**log, "user_id": user_id})

    for version_rec in pending_versions:
        user_id = version_rec["user_id"]
        if user_id is not None and user_id not in existing_user_ids:
            user_id = None
        ctx.summaries["item_versions"].created += 1
        ctx.records["item_versions"].append({**version_rec, "user_id": user_id})

    # ---- lists ----
    for index, raw in enumerate(lists["lists"]):
        try:
            row = _obj(raw, label="清單列")
            kind = _str_(row, "kind", required=True, max_len=20)
            if kind not in get_args(ListKind):
                raise _RowError("kind 不是支援的清單類型", field="kind")
            title = ctx.row_name("lists", index, row, max_len=120, key="title")
            description = _str_(row, "description")
            start_date = _date_(row, "start_date")
            end_date = _date_(row, "end_date")
            if start_date and end_date and end_date < start_date:
                raise _RowError("結束日期早於開始日期", code="out_of_range", field="end_date")
            budget = _decimal_(row, "budget")
            created_at = _dt_(row, "created_at", default=now)
            updated_at = _dt_(row, "updated_at", default=created_at)
            entries_raw = row.get("entries") or []
            if not isinstance(entries_raw, list):
                raise _RowError("entries 必須是陣列")
            entries: list[dict[str, Any]] = []
            for entry_raw in entries_raw:
                entry = _obj(entry_raw, label="清單項目")
                entries.append(
                    {
                        "position": _int_(entry, "position", default=0, min_value=0),
                        "name": ctx.row_name("lists", index, entry, max_len=200, kind="list_entries"),
                        "quantity": _int_(entry, "quantity", min_value=1),
                        "note": _str_(entry, "note"),
                        "price": _decimal_(entry, "price"),
                        "link": _str_(entry, "link", max_len=500),
                        "is_done": _bool_(entry, "is_done", default=False),
                        "created_at": _dt_(entry, "created_at", default=now),
                    }
                )
        except _RowError as exc:
            ctx.error("lists", index, None, exc)
            continue
        ctx.summaries["lists"].created += 1
        ctx.records["lists"].append(
            {
                "action": "create",
                "kind": kind,
                "title": title,
                "description": description,
                "start_date": start_date,
                "end_date": end_date,
                "budget": budget,
                "entries": entries,
                "created_at": created_at,
                "updated_at": updated_at,
            }
        )

    # ---- vouchers ----
    for index, raw in enumerate(lists["vouchers"]):
        try:
            row = _obj(raw, label="票券列")
            name = ctx.row_name("vouchers", index, row, max_len=100)
            last_used_at = _dt_(row, "last_used_at")
            created_at = _dt_(row, "created_at", default=now)
            updated_at = _dt_(row, "updated_at", default=created_at)
            uses_count = _int_(row, "uses_count", default=0, min_value=0)
            try:
                voucher = VoucherCreate.model_validate({
                    **{key: row[key] for key in VoucherCreate.model_fields if key in row}, "name": name,
                    "image_id": None, "household_id": None,
                })
            except ValueError as exc:
                raise _RowError("票券內容格式錯誤", field="codes") from exc
        except _RowError as exc:
            ctx.error("vouchers", index, None, exc)
            continue
        ctx.summaries["vouchers"].created += 1
        ctx.records["vouchers"].append({
            **voucher.model_dump(mode="python"), "uses_count": uses_count, "last_used_at": last_used_at,
            "created_at": created_at, "updated_at": updated_at,
        })

    # ---- stocktakes ----
    for index, raw in enumerate(lists["stocktakes"]):
        try:
            row = _obj(raw, label="盤點列")
            name = ctx.row_name("stocktakes", index, row, max_len=120)
            status = _str_(row, "status", default="open", max_len=20)
            if status not in STOCKTAKE_STATUSES:
                raise _RowError("status 必須是 open／completed／cancelled")
            started_at = _dt_(row, "started_at", default=now)
            completed_at = _dt_(row, "completed_at")
            started_at = started_at.replace(tzinfo=started_at.tzinfo or timezone.utc).astimezone(timezone.utc)
            if completed_at is not None:
                completed_at = completed_at.replace(tzinfo=completed_at.tzinfo or timezone.utc).astimezone(timezone.utc)
            items_raw = row.get("items") or []
            if not isinstance(items_raw, list):
                raise _RowError("items 必須是陣列")
            items: list[dict[str, Any]] = []
            counted: set[str | None] = set()
            for position, item_raw in enumerate(items_raw, start=1):
                item = _obj(item_raw, label="盤點項目")
                item_src = _str_(item, "item_id", required=True)
                if item_src not in valid_item_srcs:
                    # 匯出只含未刪除的物品，但盤點紀錄仍列著後來刪除的那些。
                    ctx.count("stocktake_lines")
                    continue
                if item_src in counted:
                    raise _RowError(f"第 {position} 個盤點項目重複", code="duplicate", field="items")
                counted.add(item_src)
                scanned_at = _dt_(item, "scanned_at", default=now)
                counted_at = _dt_(item, "counted_at")
                count_source = _str_(item, "count_source", max_len=12)
                if count_source not in (None, "online", "offline", "recorded"):
                    raise _RowError("盤點時間來源格式錯誤")
                if (counted_at is not None) != (count_source in ("online", "offline")):
                    raise _RowError("盤點時間與來源不符")
                scanned_at = scanned_at.replace(tzinfo=scanned_at.tzinfo or timezone.utc).astimezone(timezone.utc)
                if counted_at is not None:
                    counted_at = counted_at.replace(tzinfo=counted_at.tzinfo or timezone.utc).astimezone(timezone.utc)
                    if not started_at <= counted_at <= scanned_at:
                        raise _RowError("實盤時間須介於盤點開始與正式紀錄時間之間")
                items.append(
                    {
                        "item_src": item_src,
                        "expected_quantity": _int_(
                            item, "expected_quantity", required=True, min_value=0
                        ),
                        "actual_quantity": _int_(
                            item, "actual_quantity", required=True, min_value=0
                        ),
                        "note": _str_(item, "note"),
                        "scanned_at": scanned_at,
                        "counted_at": counted_at,
                        "count_source": count_source,
                    }
                )
        except _RowError as exc:
            ctx.error("stocktakes", index, _name_hint(raw), exc)
            continue
        ctx.summaries["stocktakes"].created += 1
        ctx.records["stocktakes"].append(
            {
                "action": "create",
                "name": name,
                "status": status,
                "started_at": started_at,
                "completed_at": completed_at,
                "items": items,
            }
        )

    # ---- webhooks（一律停用還原）----
    for index, raw in enumerate(lists["webhooks"]):
        try:
            row = _obj(raw)
            name = ctx.row_name("webhooks", index, row, max_len=100)
            url = _str_(row, "url", required=True)
            secret = _str_(row, "secret", max_len=200)
            events = _str_list(row, "events", max_items=50, max_len=60)
        except _RowError as exc:
            ctx.error("webhooks", index, _name_hint(raw), exc)
            continue
        ctx.summaries["webhooks"].created += 1
        ctx.records["webhooks"].append(
            {
                "action": "create",
                "name": name,
                "url": url,
                "secret": secret,
                "events": events,
                "is_active": False,
            }
        )
    if ctx.summaries["webhooks"].created:
        ctx.count("webhooks", ctx.summaries["webhooks"].created)

    # ---- notification_preferences（create_only：既有格不覆蓋）----
    pref_rows = (await session.execute(
        select(NotificationPreference.type, NotificationPreference.channel).where(
            NotificationPreference.user_id == owner_id
        )
    )).all()
    existing_cells = {(row.type, row.channel) for row in pref_rows}
    seen_cells: set[tuple[str, str]] = set()
    for index, raw in enumerate(lists["notification_preferences"]):
        try:
            row = _obj(raw)
            pref_type = _str_(row, "type", required=True, max_len=40)
            channel = _str_(row, "channel", required=True, max_len=20)
            if row.get("enabled") is None:
                raise _RowError("enabled 為必填")
            enabled = _bool_(row, "enabled")
            if (pref_type, channel) in seen_cells:
                raise _RowError("重複的通知偏好設定")
        except _RowError as exc:
            ctx.error("notification_preferences", index, None, exc)
            continue
        seen_cells.add((pref_type, channel))
        if ctx.reuse_enabled and (pref_type, channel) in existing_cells:
            ctx.summaries["notification_preferences"].skipped += 1
            ctx.count("prefs_skipped")
            continue
        ctx.summaries["notification_preferences"].created += 1
        ctx.records["notification_preferences"].append(
            {"action": "create", "type": pref_type, "channel": channel, "enabled": enabled}
        )

    # ---- groups_owned（僅群組殼，成員不還原；同名的家庭沿用，名稱在同一擁有者下唯一）----
    group_names = set(retention.groups) if retention else set(await session.scalars(
        select(Group.name).where(Group.owner_id == owner_id)
    ))
    for index, raw in enumerate(lists["groups_owned"]):
        try:
            row = _obj(raw)
            name = ctx.row_name("groups_owned", index, row, max_len=100)
        except _RowError as exc:
            ctx.error("groups_owned", index, _name_hint(raw), exc)
            continue
        if name in group_names:
            ctx.summaries["groups_owned"].reused += 1
            continue
        group_names.add(name)
        ctx.summaries["groups_owned"].created += 1
        ctx.records["groups_owned"].append({"action": "create", "name": name})
        ctx.count("groups")

    # ---- preferences（幣別僅 replace 還原）----
    backup_currency = currency_from_raw(preferences)
    current_raw = (await session.execute(
        select(User.preferences).where(User.id == owner_id)
    )).scalar_one_or_none() or {}
    existing_currency = currency_from_raw(current_raw)
    if ctx.reuse_enabled:
        ctx.summaries["preferences"].skipped = 1
    else:
        ctx.summaries["preferences"].created = 1
        ctx.records["preferences"].append({"action": "create", "currency": backup_currency})

    # ---- 對帳：track_batches 物品 quantity == Σ 未耗盡批次 ----
    batch_totals: dict[str, int] = {}
    for batch_rec in ctx.records["item_batches"]:
        if not batch_rec["is_depleted"]:
            batch_totals[batch_rec["item_src"]] = (
                batch_totals.get(batch_rec["item_src"], 0) + batch_rec["quantity"]
            )
    for item_rec in ctx.records["items"]:
        if not item_rec["track_batches"]:
            continue
        total = batch_totals.get(item_rec["src_id"], 0)
        if item_rec["quantity"] != total:
            ctx.reconciliation.append(
                {
                    "item_id": item_rec["new_id"],
                    "name": item_rec["name"],
                    "quantity": item_rec["quantity"],
                    "batch_total": total,
                }
            )
    if ctx.reconciliation:
        ctx.count("reconcile", len(ctx.reconciliation))

    deleted_total = 0
    if retention is not None:
        deleted_total = await wipe_counts(session, owner_id, retention.kept())
        _explain_kept(ctx, retention, lists, tag_map, warehouse_map)
        unshared = await session.scalar(select(func.count()).select_from(Item).where(
            Item.owner_id == owner_id, Item.is_deleted.is_(False), Item.household_id.is_not(None),
        ))
        ctx.count("items_unshared", int(unshared or 0))

    return Plan(
        mode=mode,
        format_version=version,
        summaries=ctx.summaries,
        records=ctx.records,
        errors=ctx.errors,
        warnings=ctx.warnings(
            backup_currency=backup_currency, existing_currency=existing_currency
        ),
        reconciliation=ctx.reconciliation,
        placeholders=ctx.placeholders,
        deleted_total=deleted_total,
        existing_currency=existing_currency,
        backup_currency=backup_currency,
        existing_name_ids={
            "tags": tag_map.existing,
            "warehouses": warehouse_map.existing,
        },
        retention=retention,
    )


def _explain_kept(
    ctx: _Ctx,
    retention: backup_retention.Retention,
    lists: dict[str, list[Any]],
    tag_map: _NameMap,
    warehouse_map: _NameMap,
) -> None:
    """備份裡沒有、但因為別人還在用而留下來的東西，逐項說明。"""

    def names(values: list[str]) -> str:
        shown = "、".join(f"「{value}」" for value in values[:5])
        return shown + ("等" if len(values) > 5 else "")

    for label, tree in (("位置", retention.locations), ("分類", retention.categories)):
        extra = sorted(tree.path(node_id) for node_id in tree.needed - tree.claimed)
        if extra:
            ctx.text(f"{len(extra)} 個共用{label}不在備份中，但裡面還有家人的物品，已保留：{names(extra)}")
    in_backup = {
        key: {row["name"] for row in lists[key] if isinstance(row, dict) and isinstance(row.get("name"), str)}
        for key in ("custom_fields", "groups_owned")
    }
    for label, kept, wanted in (
        ("標籤", retention.tags, tag_map.used),
        ("倉庫", retention.warehouses, warehouse_map.used),
        ("自訂欄位", retention.custom_fields, in_backup["custom_fields"]),
    ):
        extra = sorted(set(kept) - wanted)
        if extra:
            ctx.text(f"{len(extra)} 個{label}不在備份中，但別人的物品還在使用，已保留：{names(extra)}")
    if retention.groups:
        ctx.text(
            f"{names(sorted(retention.groups))}還有其他成員，家庭本身、成員、共同採買與家庭盤點都不會更動"
        )


def to_result(plan: Plan, *, dry_run: bool) -> BackupImportResult:
    """把 plan（或 apply 後的 plan）轉為 API 結果。"""
    entities: list[BackupImportEntitySummary] = []
    for key in ENTITY_KEYS:
        summary = plan.summaries[key]
        if summary.imported or summary.existing or summary.errors:
            entities.append(
                BackupImportEntitySummary(
                    entity=key,
                    existing=summary.existing,
                    imported=summary.imported,
                    created=summary.created,
                    reused=summary.reused,
                    renamed=summary.renamed,
                    skipped=summary.skipped,
                    errors=summary.errors,
                )
            )
    valid = sum(s.created + s.reused + s.renamed for s in plan.summaries.values())
    if plan.errors:
        status: Literal["ok", "partial", "error"] = (
            "partial" if (plan.mode == "create_only" and valid > 0) else "error"
        )
    else:
        status = "ok"
    return BackupImportResult(
        format_version=plan.format_version,
        mode=plan.mode,  # type: ignore[arg-type]
        dry_run=dry_run,
        status=status,
        deleted_total=plan.deleted_total,
        entities=entities,
        errors=[
            BackupImportError(
                entity=row.entity, index=row.index, name=row.name, message=row.message,
                code=row.code, field=row.field,
            )
            for row in plan.errors[:MAX_ERRORS]
        ],
        errors_total=len(plan.errors),
        warnings=plan.warnings,
        placeholders=[
            BackupPlaceholder(entity=row.entity, index=row.index, name=row.name)
            for row in plan.placeholders[:MAX_ERRORS]
        ],
        reconciliation=[BackupReconciliationItem(**row) for row in plan.reconciliation],
    )

# ---------------------------------------------------------------------------
# apply（T1.3 create_only／T1.4 replace 共用）
# ---------------------------------------------------------------------------


def _resolve_ref(ref: Optional[tuple[str, int]], id_by_src: dict[int, int]) -> Optional[int]:
    if ref is None:
        return None
    kind, value = ref
    return value if kind == "existing" else id_by_src.get(value)


async def _insert_hierarchy(
    session: AsyncSession, owner_id: UUID, records: list[dict[str, Any]], model: Any
) -> dict[int, int]:
    """依依賴序（父先於子）建立 categories／locations；回傳 src id → 新 id。"""
    id_by_src: dict[int, int] = {}
    for rec in records:
        if rec["action"] == "update":
            kept = await session.get(model, rec["id"])
            if kept is None:
                raise BackupConflictError
            kept.name = rec["name"]
            for key, value in rec["extra"].items():
                setattr(kept, key, value)
            await session.flush()
            continue
        parent_ref = rec["parent"]
        parent_id: Optional[int]
        if parent_ref is None:
            parent_id = None
        elif parent_ref[0] == "existing":
            parent_id = parent_ref[1]
        else:
            parent_id = id_by_src.get(parent_ref[1])
        kwargs: dict[str, Any] = {
            "owner_id": owner_id,
            "name": rec["name"],
            "parent_id": parent_id,
        }
        parent = await session.get(model, parent_id) if parent_id is not None else None
        if parent is not None:
            # 整棵樹同一個共用範圍：加在家庭共用的節點底下就跟著共用。
            kwargs["household_id"] = parent.household_id
        for key in ("kind", "sort_order", "plan_region"):
            if key in rec:
                kwargs[key] = rec[key]
        row = model(**kwargs)
        session.add(row)
        await session.flush()
        id_by_src[rec["src_id"]] = row.id
    return id_by_src


async def _insert_catalogs(
    session: AsyncSession, owner_id: UUID, plan: Plan
) -> tuple[dict[int, int], dict[str, int], dict[str, int]]:
    """建立 item_types／custom_fields／item_templates／tags／warehouses。

    回傳 (custom_field src→id、tag name→id、warehouse name→id)。tags／warehouses 的
    既有名稱沿用 `plan.existing_name_ids`（replace 時只剩別人還在用的列）。
    """
    records = plan.records
    for rec in records["item_types"]:
        session.add(ItemType(owner_id=owner_id, name=rec["name"], icon=rec["icon"]))
    cf_id_by_src: dict[int, int] = {}
    for rec in records["custom_fields"]:
        if rec["action"] == "reuse":
            cf_id_by_src[rec["src_id"]] = rec["id"]
            continue
        cf_row = CustomField(owner_id=owner_id, name=rec["name"], field_type=rec["field_type"])
        session.add(cf_row)
        await session.flush()
        cf_id_by_src[rec["src_id"]] = cf_row.id
    for rec in records["item_templates"]:
        session.add(
            ItemTemplate(owner_id=owner_id, name=rec["name"], payload=rec["payload"])
        )

    tag_id_by_name: dict[str, int] = dict(plan.existing_name_ids.get("tags", {}))
    for rec in records["tags"]:
        tag_row = Tag(owner_id=owner_id, name=rec["name"])
        session.add(tag_row)
        await session.flush()
        tag_id_by_name[rec["name"]] = tag_row.id
    warehouse_id_by_name: dict[str, int] = dict(plan.existing_name_ids.get("warehouses", {}))
    for rec in records["warehouses"]:
        if rec["action"] == "update":
            await session.execute(
                update(Warehouse).where(Warehouse.id == rec["id"]).values(description=rec["description"])
            )
            continue
        wh_row = Warehouse(
            owner_id=owner_id, name=rec["name"], description=rec.get("description")
        )
        session.add(wh_row)
        await session.flush()
        warehouse_id_by_name[rec["name"]] = wh_row.id
    return cf_id_by_src, tag_id_by_name, warehouse_id_by_name


async def _insert_items(
    session: AsyncSession,
    owner_id: UUID,
    plan: Plan,
    category_id_by_src: dict[int, int],
    location_id_by_src: dict[int, int],
    warehouse_id_by_name: dict[str, int],
    tag_id_by_name: dict[str, int],
) -> dict[str, UUID]:
    item_id_by_src: dict[str, UUID] = {}
    for rec in plan.records["items"]:
        warehouse_name = rec["warehouse_name"]
        row = Item(
            id=rec["new_id"],
            owner_id=owner_id,
            name=rec["name"],
            description=rec["description"],
            barcode=rec["barcode"],
            category_id=_resolve_ref(rec["category_ref"], category_id_by_src),
            location_id=_resolve_ref(rec["location_ref"], location_id_by_src),
            warehouse_id=warehouse_id_by_name.get(warehouse_name) if warehouse_name else None,
            quantity=rec["quantity"],
            min_quantity=rec["min_quantity"],
            unit=rec["unit"],
            pack_size=rec["pack_size"],
            target_quantity=rec["target_quantity"],
            measure_label=rec["measure_label"],
            measure_factor=rec["measure_factor"],
            cost=rec["cost"],
            track_batches=rec["track_batches"],
            notes=rec["notes"],
            is_favorite=rec["is_favorite"],
            image_id=None,
            created_at=rec["created_at"],
            updated_at=rec["updated_at"],
        )
        session.add(row)
        item_id_by_src[rec["src_id"]] = rec["new_id"]
    await session.flush()
    for rec in plan.records["items"]:
        session.add_all(ItemAlias(item_id=rec["new_id"], name=name, name_key=key) for name, key in rec["aliases"])
        if asset := rec.get("asset"):
            payload = asset.model_dump(mode="json")
            payload.update(files=[], pin=None, location_id=None, linked=[
                str(item_id_by_src[src]) for src in payload["linked"] if src in item_id_by_src and src != rec["src_id"]
            ])
            session.add(AssetFile(item_id=rec["new_id"], owner_id=owner_id, data=payload))
        if daily_use := rec.get("daily_use"):
            await daily_use_service.restore(session, rec["new_id"], daily_use)
        for tag_name in rec["tag_names"]:
            tag_id = tag_id_by_name.get(tag_name)
            if tag_id is None:
                continue
            await session.execute(
                insert(item_tags).values(item_id=rec["new_id"], tag_id=tag_id)
            )
    return item_id_by_src


async def _insert_item_children(
    session: AsyncSession,
    plan: Plan,
    item_id_by_src: dict[str, UUID],
    cf_id_by_src: dict[int, int],
) -> None:
    records = plan.records
    for rec in records["item_custom_values"]:
        session.add(
            ItemCustomValue(
                item_id=item_id_by_src[rec["item_src"]],
                custom_field_id=cf_id_by_src[rec["field_src"]],
                value=rec["value"],
            )
        )
    for rec in records["item_batches"]:
        session.add(
            ItemBatch(
                id=rec["new_id"], item_id=item_id_by_src[rec["item_src"]],
                quantity=rec["quantity"],
                expiry_date=rec["expiry_date"],
                received_at=rec["received_at"],
                unit_cost=rec["unit_cost"],
                note=rec["note"],
                is_depleted=rec["is_depleted"],
                created_at=rec["created_at"],
            )
        )
    await session.flush()
    for rec in records["home_records"]:
        item_src = rec["item_src"]
        session.add(HomeRecord(
            item_id=item_id_by_src[item_src],
            **{key: value for key, value in rec.items() if key != "item_src"},
        ))
    for rec in records["loans"]:
        borrower_user_id = rec["borrower_user_id"]
        session.add(
            ItemLoan(
                item_id=item_id_by_src[rec["item_src"]],
                borrower_user_id=UUID(borrower_user_id) if borrower_user_id else None,
                borrower_label=rec["borrower_label"],
                quantity=rec["quantity"], returned_quantity=rec["returned_quantity"],
                lent_at=rec["lent_at"],
                expected_return=rec["expected_return"],
                returned_at=rec["returned_at"],
                notes=rec["notes"],
            )
        )
    for rec in records["quantity_logs"]:
        user_id = rec["user_id"]
        session.add(
            QuantityLog(
                item_id=item_id_by_src[rec["item_src"]],
                user_id=UUID(user_id) if user_id else None,
                old_quantity=rec["old_quantity"],
                new_quantity=rec["new_quantity"],
                reason=rec["reason"],
                created_at=rec["created_at"],
            )
        )
    for rec in records["item_versions"]:
        user_id = rec["user_id"]
        session.add(
            ItemVersion(
                item_id=item_id_by_src[rec["item_src"]],
                user_id=UUID(user_id) if user_id else None,
                snapshot=rec["snapshot"],
                created_at=rec["created_at"],
            )
        )
    await session.flush()


async def _insert_shopping(
    session: AsyncSession, owner_id: UUID, plan: Plan, item_id_by_src: dict[str, UUID],
) -> None:
    event_rows: list[ShoppingEvent] = []
    session.add_all([
        ShoppingBudget(owner_id=owner_id, scope_key=owner_id, **record)
        for record in plan.records["shopping_budgets"]
    ])
    for rec in plan.records["shopping_entries"]:
        entry_id = rec["id"]
        session.add(ShoppingEntry(
            id=entry_id,
            item_id=item_id_by_src.get(rec["item_src"]),
            owner_id=owner_id,
            assignee_id=owner_id if rec["assigned"] else None,
            **rec["fields"],
        ))
        for event in rec["events"]:
            stock = event["stock"]
            stock_id = None
            if stock:
                stock_id = uuid4()
                session.add(InventoryMovement(
                    id=stock_id, item_id=item_id_by_src[rec["item_src"]], actor_id=owner_id,
                    reason="shopping_receipt", delta=event["quantity"], created_at=event["created_at"], **stock,
                ))
            event_rows.append(ShoppingEvent(
                entry_id=entry_id, request_id=uuid4(), actor_id=owner_id, signature="", movement_id=stock_id,
                **{key: value for key, value in event.items() if key != "stock"},
            ))
    await session.flush()
    session.add_all(event_rows)


async def _insert_lists(session: AsyncSession, owner_id: UUID, plan: Plan) -> None:
    session.add_all(Voucher(owner_id=owner_id, **rec) for rec in plan.records["vouchers"])

    for rec in plan.records["lists"]:
        lst_row = UserList(
            owner_id=owner_id,
            kind=rec["kind"],
            title=rec["title"],
            description=rec["description"],
            start_date=rec["start_date"],
            end_date=rec["end_date"],
            budget=rec["budget"],
            created_at=rec["created_at"],
            updated_at=rec["updated_at"],
        )
        session.add(lst_row)
        await session.flush()
        for entry in rec["entries"]:
            session.add(
                ListEntry(
                    list_id=lst_row.id,
                    position=entry["position"],
                    name=entry["name"],
                    quantity=entry["quantity"],
                    note=entry["note"],
                    price=entry["price"],
                    link=entry["link"],
                    is_done=entry["is_done"],
                    created_at=entry["created_at"],
                )
            )
    await session.flush()


async def _insert_stocktakes(
    session: AsyncSession, owner_id: UUID, plan: Plan, item_id_by_src: dict[str, UUID]
) -> None:
    for rec in plan.records["stocktakes"]:
        st_row = Stocktake(
            owner_id=owner_id,
            name=rec["name"],
            status=rec["status"],
            started_at=rec["started_at"],
            completed_at=rec["completed_at"],
        )
        session.add(st_row)
        await session.flush()
        for scan in rec["items"]:
            session.add(
                StocktakeItem(
                    stocktake_id=st_row.id,
                    item_id=item_id_by_src[scan["item_src"]],
                    expected_quantity=scan["expected_quantity"],
                    actual_quantity=scan["actual_quantity"],
                    note=scan["note"],
                    scanned_at=scan["scanned_at"],
                    counted_at=scan["counted_at"],
                    count_source=scan["count_source"],
                )
            )
    await session.flush()


async def _insert_webhooks(session: AsyncSession, owner_id: UUID, plan: Plan) -> None:
    for rec in plan.records["webhooks"]:
        session.add(
            Webhook(
                owner_id=owner_id,
                name=rec["name"],
                url=rec["url"],
                secret=rec["secret"],
                events=rec["events"],
                is_active=False,
            )
        )
    await session.flush()


async def _insert_preferences(session: AsyncSession, owner_id: UUID, plan: Plan) -> None:
    for rec in plan.records["notification_preferences"]:
        session.add(
            NotificationPreference(
                user_id=owner_id,
                type=rec["type"],
                channel=rec["channel"],
                enabled=rec["enabled"],
            )
        )
    for rec in plan.records["groups_owned"]:
        session.add(Group(owner_id=owner_id, name=rec["name"]))
    if plan.records["preferences"]:
        user = (await session.execute(select(User).where(User.id == owner_id))).scalar_one()
        prefs = dict(user.preferences or {})
        prefs["currency"] = plan.records["preferences"][0]["currency"]
        user.preferences = prefs
    await session.flush()


async def apply_plan(session: AsyncSession, owner_id: UUID, plan: Plan) -> int:
    """依 plan 寫入（單一交易）；回傳 replace 的實際刪除列數。

    `replace` 先鎖住自己的共用列並重新查一次別人在用什麼；與計畫不同（預覽之後家人剛放了
    東西進來）就拋 `BackupConflictError`，在刪除任何資料之前中止。

    任何例外 → `rollback()` 後重新拋出（route 轉 500）；`backup.import` 稽核
    於 commit 之後寫入（稽核服務自帶 commit）。
    """
    try:
        if plan.retention is not None:
            keep = plan.retention.kept()
            await backup_retention.lock_own_rows(session, owner_id)
            current = (await backup_retention.load(session, owner_id)).needed()
            if any(current[label] - keep[label] for label in current):
                raise BackupConflictError
            plan.deleted_total = await wipe_owner_data(session, owner_id, keep)
        category_id_by_src = await _insert_hierarchy(
            session, owner_id, plan.records["categories"], Category
        )
        location_id_by_src = await _insert_hierarchy(
            session, owner_id, plan.records["locations"], Location
        )
        cf_id_by_src, tag_id_by_name, wh_id_by_name = await _insert_catalogs(
            session, owner_id, plan
        )
        item_id_by_src = await _insert_items(
            session,
            owner_id,
            plan,
            category_id_by_src,
            location_id_by_src,
            wh_id_by_name,
            tag_id_by_name,
        )
        await _insert_item_children(session, plan, item_id_by_src, cf_id_by_src)
        await _insert_shopping(session, owner_id, plan, item_id_by_src)
        await _insert_lists(session, owner_id, plan)
        await _insert_stocktakes(session, owner_id, plan, item_id_by_src)
        await _insert_webhooks(session, owner_id, plan)
        await _insert_preferences(session, owner_id, plan)
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    await audit_service.log(
        session,
        user_id=owner_id,
        action="backup.import",
        resource_type="backup",
        resource_id=None,
        meta={
            "mode": plan.mode,
            "format_version": plan.format_version,
            "created": {key: plan.summaries[key].created for key in ENTITY_KEYS},
            "deleted_total": plan.deleted_total,
            "errors_total": len(plan.errors),
        },
    )
    return plan.deleted_total
