"""「取代」還原時不能動的列：別人還在用的東西。

備份只涵蓋匯入者自己的資料，所以「清空」也只能清掉他自己的資料。但有些列雖然是他的，
別的成員卻依賴著它：

- 他與家庭共用的位置／分類樹，裡面放著家人的物品；
- 他轉移給別人的物品，仍掛著他的標籤、倉庫、自訂欄位；
- 他擁有的家庭，裡面有其他成員、共同的採買與盤點。

規則只有一條：**別人還在用的列不刪、不換 id**。備份裡有同名（同路徑）的就沿用那一列，
沒有的就原樣留下並在摘要說明。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.customization import CustomField, ItemCustomValue
from app.models.group import Group, GroupMember
from app.models.handoff import Handoff
from app.models.item import Item
from app.models.location import Location
from app.models.stocktake import Stocktake
from app.models.tag import Tag, item_tags
from app.models.warehouse import Warehouse
from app.services.household_service import active_membership


@dataclass
class TreeNode:
    parent_id: int | None
    name: str
    household_id: UUID | None


@dataclass
class OwnTree:
    """匯入者擁有的所有位置（或分類）。整棵樹的 `household_id` 一致。"""

    nodes: dict[int, TreeNode]
    #: 與「不會被清掉的家庭」共用的節點
    shared: set[int]
    #: 別的成員還在用的節點，加上它們的所有上層
    needed: set[int]
    #: 已經對應到備份某一列的節點
    claimed: set[int] = field(default_factory=set)

    @property
    def kept(self) -> set[int]:
        return self.needed | self.claimed

    def path(self, node_id: int) -> str:
        parts: list[str] = []
        current: int | None = node_id
        while current is not None and current in self.nodes and len(parts) < 100:
            parts.append(self.nodes[current].name)
            current = self.nodes[current].parent_id
        return " / ".join(reversed(parts))

    def match(
        self, src_id: int, name: str, parent: int | None, *, is_root: bool, src_names: dict[int, str]
    ) -> int | None:
        """備份的這一列對應到哪個現有的共用節點；None 表示新建。

        以路徑名稱比對。同名的根節點可能有兩個（一個私人、一個共用），這時用備份記的 id 分辨，
        免得把私人的那一個併進家人看得到的樹（`src_names` 是同一帳號的備份裡各 id 的名稱，
        別的帳號的備份給空的：id 沒有意義）。
        """
        if not is_root:
            candidates = [
                node_id for node_id in sorted(self.shared - self.claimed)
                if parent is not None and self.nodes[node_id].parent_id == parent
                and self.nodes[node_id].name == name
            ]
            return candidates[0] if candidates else None

        def same_row(node_id: int) -> bool:
            node = self.nodes.get(node_id)
            return node is not None and node.parent_id is None and src_names.get(node_id) == node.name

        if same_row(src_id):
            return src_id if src_id in self.shared and src_id not in self.claimed else None
        for node_id in sorted(self.shared - self.claimed):
            node = self.nodes[node_id]
            if node.parent_id is None and node.name == name and not same_row(node_id):
                return node_id
        return None


@dataclass
class Retention:
    """`replace` 清空時要略過的列。"""

    categories: OwnTree
    locations: OwnTree
    #: 名稱 → id
    tags: dict[str, int]
    warehouses: dict[str, int]
    #: 名稱 → (id, field_type)
    custom_fields: dict[str, tuple[int, str]]
    #: 還有其他成員（或其他人的盤點）的家庭：名稱 → id
    groups: dict[str, UUID]

    def needed(self) -> dict[str, set[Any]]:
        """別人正在用的列；套用前重新查一次，與預覽時比對。"""
        return {
            "categories": self.categories.needed,
            "locations": self.locations.needed,
            "tags": set(self.tags.values()),
            "warehouses": set(self.warehouses.values()),
            "custom_fields": {field_id for field_id, _ in self.custom_fields.values()},
            "groups": set(self.groups.values()),
        }

    def kept(self) -> dict[str, set[Any]]:
        return {
            **self.needed(),
            "categories": self.categories.kept,
            "locations": self.locations.kept,
        }


def _own_group_ids(owner_id: UUID):
    return select(Group.id).where(Group.owner_id == owner_id)


async def _shared_groups(session: AsyncSession, owner_id: UUID) -> dict[str, UUID]:
    others_inside = or_(
        exists().where(GroupMember.group_id == Group.id, GroupMember.user_id != owner_id),
        exists().where(Stocktake.household_id == Group.id, Stocktake.owner_id != owner_id),
    )
    rows = await session.execute(
        select(Group.name, Group.id).where(Group.owner_id == owner_id, others_inside)
    )
    return {name: group_id for name, group_id in rows}


async def _own_tree(
    session: AsyncSession, owner_id: UUID, model: Any, item_column: Any, kept_groups: set[UUID]
) -> OwnTree:
    rows = await session.execute(
        select(model.id, model.parent_id, model.name, model.household_id).where(model.owner_id == owner_id)
    )
    nodes = {row.id: TreeNode(row.parent_id, row.name, row.household_id) for row in rows}
    dropped_groups = set(await session.scalars(_own_group_ids(owner_id))) - kept_groups
    shared = {
        node_id for node_id, node in nodes.items()
        if node.household_id is not None and node.household_id not in dropped_groups
    }

    # 家人的物品（含他們回收站裡的）。物品擁有者已經看不到的舊連結不算，
    # 與 `household_service.detach_lost_taxonomy` 同一個判斷。
    member = exists().where(
        GroupMember.group_id == model.household_id, GroupMember.user_id == Item.owner_id, active_membership(),
    ).correlate(model, Item)
    group_owner = exists().where(
        Group.id == model.household_id, Group.owner_id == Item.owner_id,
    ).correlate(model, Item)
    used = set(await session.scalars(
        select(model.id).join(Item, item_column == model.id).where(
            model.owner_id == owner_id, Item.owner_id != owner_id, or_(member, group_owner),
        ).distinct()
    ))
    if model is Location:
        used |= set(await session.scalars(
            select(Location.id).join(Handoff, Handoff.location_id == Location.id).where(
                Location.owner_id == owner_id, Handoff.item_owner_id != owner_id,
                Handoff.status.in_(("open", "reported")),
            ).distinct()
        ))
    needed: set[int] = set()
    for node_id in used & shared:
        current: int | None = node_id
        while current is not None and current in nodes and current not in needed:
            needed.add(current)
            current = nodes[current].parent_id
    return OwnTree(nodes=nodes, shared=shared, needed=needed)


async def load(session: AsyncSession, owner_id: UUID) -> Retention:
    """查出別人正在用的列（只讀）。"""
    groups = await _shared_groups(session, owner_id)
    kept_groups = set(groups.values())
    on_others_items = Item.owner_id != owner_id
    tags = await session.execute(
        select(Tag.name, Tag.id).join(item_tags, item_tags.c.tag_id == Tag.id)
        .join(Item, Item.id == item_tags.c.item_id)
        .where(Tag.owner_id == owner_id, on_others_items).distinct()
    )
    warehouses = await session.execute(
        select(Warehouse.name, Warehouse.id).join(Item, Item.warehouse_id == Warehouse.id)
        .where(Warehouse.owner_id == owner_id, on_others_items).distinct()
    )
    fields = await session.execute(
        select(CustomField.name, CustomField.id, CustomField.field_type)
        .join(ItemCustomValue, ItemCustomValue.custom_field_id == CustomField.id)
        .join(Item, Item.id == ItemCustomValue.item_id)
        .where(CustomField.owner_id == owner_id, on_others_items).distinct()
    )
    return Retention(
        categories=await _own_tree(session, owner_id, Category, Item.category_id, kept_groups),
        locations=await _own_tree(session, owner_id, Location, Item.location_id, kept_groups),
        tags={name: tag_id for name, tag_id in tags},
        warehouses={name: warehouse_id for name, warehouse_id in warehouses},
        custom_fields={name: (field_id, kind) for name, field_id, kind in fields},
        groups=groups,
    )


async def lock_own_rows(session: AsyncSession, owner_id: UUID) -> None:
    """鎖住匯入者的共用列，直到交易結束：這段期間家人不能再把物品放進來或加入家庭。

    PostgreSQL 的外鍵檢查會對被參照的列要求 `FOR KEY SHARE`，與這裡的 `FOR UPDATE` 互斥。
    SQLite 沒有列鎖（整個資料庫同時只有一個寫入者），`with_for_update` 在那裡不產生作用。
    """
    for model in (Group, Category, Location, Tag, Warehouse, CustomField):
        await session.execute(
            select(model.id).where(model.owner_id == owner_id).order_by(model.id).with_for_update()
        )
