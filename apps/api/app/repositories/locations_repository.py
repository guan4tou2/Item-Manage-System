from __future__ import annotations

from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.location import Location
from app.services.household_service import visible_item, visible_taxonomy


def visible(user_id: UUID, *, write: bool = False):
    """此人看得到（`write`：可修改）的位置：本人的樹，加上所屬家庭共用的樹。"""
    return visible_taxonomy(Location, user_id, write=write)


async def fetch_all(session: AsyncSession, user_id: UUID) -> list[Location]:
    """此人可見的全部節點（原始列；排序與走訪序由 `walk_order` 決定）。"""
    stmt = (
        select(Location)
        .where(visible(user_id))
        .order_by(Location.sort_order, Location.name, Location.id)
    )
    return list((await session.execute(stmt)).scalars().all())


def walk_order(locations: list[Location]) -> list[Location]:
    """深度優先走訪序：同層依 (sort_order, name, id)。"""
    children: dict[int | None, list[Location]] = {}
    for loc in locations:
        children.setdefault(loc.parent_id, []).append(loc)
    for group in children.values():
        group.sort(key=lambda node: (node.sort_order, node.name, node.id))

    ordered: list[Location] = []

    def visit(node: Location) -> None:
        ordered.append(node)
        for child in children.get(node.id, []):
            visit(child)

    for root in children.get(None, []):
        visit(root)
    # 防禦：parent 缺失（理論上不會發生）的節點仍列出，避免靜默遺漏
    seen = {node.id for node in ordered}
    for loc in locations:
        if loc.id not in seen:
            visit(loc)
    return ordered


def path_for(locations: list[Location], location_id: int) -> str | None:
    by_id = {loc.id: loc for loc in locations}
    node = by_id.get(location_id)
    if node is None:
        return None
    parts: list[str] = []
    guard = 0
    while node is not None and guard < 64:
        parts.append(node.name)
        node = by_id.get(node.parent_id) if node.parent_id is not None else None
        guard += 1
    return " / ".join(reversed(parts))


def paths_for(locations: list[Location], location_ids: list[int]) -> dict[int, str]:
    out: dict[int, str] = {}
    for location_id in location_ids:
        path = path_for(locations, location_id)
        if path is not None:
            out[location_id] = path
    return out


async def paths_for_ids(session: AsyncSession, location_ids) -> dict[int, str]:
    """任意節點的完整路徑，不限擁有者。

    呼叫端必須已經確認這些節點可以顯示（例如來自可見物品）；樹以擁有者為單位，
    所以載入這些節點所屬擁有者的整棵樹即可組出路徑。
    """
    ids = sorted({int(i) for i in location_ids if i is not None})
    if not ids:
        return {}
    owners = select(Location.owner_id).where(Location.id.in_(ids)).distinct()
    rows = (await session.execute(select(Location).where(Location.owner_id.in_(owners)))).scalars().all()
    return paths_for(list(rows), ids)


async def get_owned(
    session: AsyncSession, owner_id: UUID, location_id: int
) -> Location | None:
    stmt = select(Location).where(
        Location.id == location_id, Location.owner_id == owner_id
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_visible(
    session: AsyncSession, user_id: UUID, location_id: int, *, write: bool = False
) -> Location | None:
    stmt = select(Location).where(Location.id == location_id, visible(user_id, write=write))
    return (await session.execute(stmt)).scalar_one_or_none()


async def descendant_ids(
    session: AsyncSession, user_id: UUID, root_ids: list[int]
) -> set[int]:
    """含自身的子孫集合（recursive CTE；PG／SQLite 通用）；只走此人可見的節點。"""
    if not root_ids:
        return set()
    base = (
        select(Location.id)
        .where(visible(user_id), Location.id.in_(root_ids))
        .cte("descendants", recursive=True)
    )
    base = base.union_all(
        select(Location.id).where(visible(user_id), Location.parent_id == base.c.id)
    )
    return set((await session.execute(select(base.c.id))).scalars().all())


async def subtree(session: AsyncSession, root_id: int) -> list[Location]:
    """含自身的整棵子樹（不套用可見範圍；呼叫端已確認有權處理根節點）。"""
    base = select(Location.id).where(Location.id == root_id).cte("subtree", recursive=True)
    base = base.union_all(select(Location.id).where(Location.parent_id == base.c.id))
    stmt = select(Location).where(Location.id.in_(select(base.c.id)))
    return list((await session.execute(stmt)).scalars().all())


async def children_of(
    session: AsyncSession, user_id: UUID, parent_id: int | None
) -> list[Location]:
    """同一父節點下的子節點；`parent_id=None` 為此人可見的全部根節點。"""
    stmt = select(Location).where(visible(user_id))
    stmt = (
        stmt.where(Location.parent_id.is_(None))
        if parent_id is None
        else stmt.where(Location.parent_id == parent_id)
    )
    stmt = stmt.order_by(Location.sort_order, Location.name, Location.id)
    return list((await session.execute(stmt)).scalars().all())


async def sibling_with_name(
    session: AsyncSession,
    owner_id: UUID,
    parent_id: int | None,
    name: str,
    *,
    household_id: UUID | None = None,
    exclude_id: int | None = None,
) -> Location | None:
    """同層同名的節點。

    非根節點：同一父節點下。根節點：私人的樹比對同一擁有者的私人根；共用的樹比對
    同一家庭的根（家人各自建立的同名根位置在選擇器裡無法分辨）。
    """
    stmt = select(Location).where(Location.name == name)
    if parent_id is not None:
        stmt = stmt.where(Location.parent_id == parent_id)
    else:
        # 只在節點所屬的範圍內比對，而且那個範圍呼叫者一定看得到：
        # 私人的根 → 同一位擁有者的私人根；共用的根 → 同一個家庭的根。
        # 不拿共用的根去比擁有者的私人根——那會把私人名稱洩漏給家庭成員。
        scope = (
            and_(Location.owner_id == owner_id, Location.household_id.is_(None))
            if household_id is None else Location.household_id == household_id
        )
        stmt = stmt.where(Location.parent_id.is_(None), scope)
    if exclude_id is not None:
        stmt = stmt.where(Location.id != exclude_id)
    return (await session.execute(stmt.limit(1))).scalars().first()


async def item_counts(session: AsyncSession, user_id: UUID) -> dict[int, int]:
    """各節點的**直接**物品數（未刪除、此人可見）。"""
    stmt = (
        select(Item.location_id, func.count(Item.id))
        .where(
            visible_item(user_id),
            Item.is_deleted.is_(False),
            Item.location_id.is_not(None),
        )
        .group_by(Item.location_id)
    )
    return {int(row[0]): int(row[1]) for row in (await session.execute(stmt)).all()}


async def count_items(session: AsyncSession, location_id: int) -> int:
    """此位置的未刪除物品數，不限擁有者（刪除位置前的檢查）。"""
    stmt = select(func.count(Item.id)).where(
        Item.location_id == location_id,
        Item.is_deleted.is_(False),
    )
    return int((await session.execute(stmt)).scalar_one())


async def count_visible_items(session: AsyncSession, location_id: int, user_id: UUID) -> int:
    from app.services.household_service import visible_item

    return int(await session.scalar(select(func.count(Item.id)).where(
        Item.location_id == location_id, Item.is_deleted.is_(False), visible_item(user_id),
    )) or 0)


async def count_foreign_items(
    session: AsyncSession, location_ids: list[int], owner_id: UUID
) -> int:
    """這些位置裡屬於其他人的未刪除物品數（取消共用前的檢查）。"""
    if not location_ids:
        return 0
    stmt = select(func.count(Item.id)).where(
        Item.location_id.in_(location_ids),
        Item.owner_id != owner_id,
        Item.is_deleted.is_(False),
    )
    return int((await session.execute(stmt)).scalar_one())


async def count_children(session: AsyncSession, location_id: int) -> int:
    stmt = select(func.count(Location.id)).where(Location.parent_id == location_id)
    return int((await session.execute(stmt)).scalar_one())


async def create(session: AsyncSession, owner_id: UUID, **fields) -> Location:
    loc = Location(owner_id=owner_id, **fields)
    session.add(loc)
    await session.commit()
    await session.refresh(loc)
    return loc


async def update(session: AsyncSession, loc: Location, **fields) -> Location:
    for key, value in fields.items():
        setattr(loc, key, value)
    await session.commit()
    await session.refresh(loc)
    return loc


async def delete(session: AsyncSession, loc: Location) -> None:
    await session.delete(loc)
    await session.commit()


async def set_sort_orders(
    session: AsyncSession, locations: list[Location], ordered_ids: list[int]
) -> None:
    by_id = {loc.id: loc for loc in locations}
    for index, location_id in enumerate(ordered_ids):
        by_id[location_id].sort_order = index
    await session.commit()
