"""條碼的家中紀錄（Phase 57）：外查之前先用這個家已經知道的資料。

現有物品的精確條碼比對在 `items_repository.list_by_barcode`（`local_matches`）。
這裡處理「條碼查不到現有物品」時還能用的兩種紀錄，權限與既有畫面一致：

1. **已合併的物品**：同條碼的舊物品被合併（別名與合併）到一件現有物品，
   而請求者看得到那件現有物品 → 用現有物品的名稱與單位，並指回該物品。
2. **自己刪除過的物品**：只有擁有者看得到刪除紀錄（與回收區一致），
   其他家庭成員刪除的物品不會出現。

另外 `find_name_matches` 以名稱或別名找出同名的現有物品，避免重複建立。
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.consolidate import ItemAlias
from app.models.item import Item
from app.repositories.item_aliases_repository import name_key
from app.repositories.items_repository import _load_options
from app.services.household_service import visible_item

NAME_MATCH_LIMIT = 3
NAME_KEY_MAX = 240


@dataclass
class HistorySuggestion:
    name: str
    description: str
    unit: str
    pack_size: int
    category_id: Optional[int]
    merged_into_id: Optional[UUID] = None
    merged_into_name: Optional[str] = None


def _suggestion(item: Item, user_id: UUID, *, merged: bool) -> HistorySuggestion:
    return HistorySuggestion(
        name=item.name,
        description=item.description or "",
        unit=item.unit or "",
        pack_size=item.pack_size or 1,
        # 分類屬於物品擁有者；別人的分類 id 對請求者沒有意義
        category_id=item.category_id if item.owner_id == user_id else None,
        merged_into_id=item.id if merged else None,
        merged_into_name=item.name if merged else None,
    )


async def lookup_history(
    session: AsyncSession, user_id: UUID, code: str
) -> Optional[HistorySuggestion]:
    source = aliased(Item)
    merged_target = (
        await session.execute(
            select(Item)
            .join(source, source.merged_into_id == Item.id)
            .where(
                source.barcode == code,
                source.is_deleted.is_(True),
                Item.is_deleted.is_(False),
                visible_item(user_id),
            )
            .order_by(source.updated_at.desc(), Item.id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if merged_target is not None:
        return _suggestion(merged_target, user_id, merged=True)

    deleted = (
        await session.execute(
            select(Item)
            .where(
                Item.owner_id == user_id,
                Item.is_deleted.is_(True),
                Item.merged_into_id.is_(None),
                Item.barcode == code,
            )
            .order_by(Item.updated_at.desc(), Item.id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if deleted is not None:
        return _suggestion(deleted, user_id, merged=False)
    return None


async def find_name_matches(
    session: AsyncSession,
    user_id: UUID,
    name: str,
    *,
    exclude_id: Optional[UUID] = None,
) -> list[Item]:
    """名稱或別名（NFKC＋不分大小寫）與 `name` 完全相同的可見現有物品。"""
    key = name_key(name)
    if not key or len(key) > NAME_KEY_MAX:
        return []
    alias_hit = (
        select(ItemAlias.id)
        .where(ItemAlias.item_id == Item.id, ItemAlias.name_key == key)
        .exists()
    )
    stmt = (
        select(Item)
        .where(
            Item.is_deleted.is_(False),
            visible_item(user_id),
            or_(Item.name.ilike(name.strip(), escape="\\"), alias_hit)
            if _is_plain(name)
            else alias_hit,
        )
        .order_by(Item.name.asc(), Item.created_at.desc())
        .limit(NAME_MATCH_LIMIT + 1)
        .options(*_load_options())
    )
    items = list((await session.execute(stmt)).scalars().all())
    return [item for item in items if item.id != exclude_id][:NAME_MATCH_LIMIT]


def _is_plain(name: str) -> bool:
    """名稱不含 LIKE 萬用字元時才用 ilike 做等值比對（避免外部文字變成樣式）。"""
    return not any(ch in name for ch in ("%", "_", "\\"))
