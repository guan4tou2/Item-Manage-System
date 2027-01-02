from __future__ import annotations

from uuid import UUID

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.services.household_service import visible_taxonomy


def visible(user_id: UUID, *, write: bool = False):
    """此人看得到（`write`：可修改）的分類：本人的，加上所屬家庭共用的。"""
    return visible_taxonomy(Category, user_id, write=write)


async def list_for_owner(session: AsyncSession, user_id: UUID) -> list[Category]:
    """此人可見的全部分類（本人＋家庭共用）。"""
    stmt = select(Category).where(visible(user_id)).order_by(Category.id)
    return list((await session.execute(stmt)).scalars().all())


async def get_owned(session: AsyncSession, owner_id: UUID, category_id: int) -> Category | None:
    stmt = select(Category).where(Category.id == category_id, Category.owner_id == owner_id)
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_visible(
    session: AsyncSession, user_id: UUID, category_id: int, *, write: bool = False
) -> Category | None:
    stmt = select(Category).where(Category.id == category_id, visible(user_id, write=write))
    return (await session.execute(stmt)).scalar_one_or_none()


async def subtree(session: AsyncSession, root_id: int) -> list[Category]:
    """含自身的整棵子樹（呼叫端已確認有權處理根節點）。"""
    base = select(Category.id).where(Category.id == root_id).cte("category_subtree", recursive=True)
    base = base.union_all(select(Category.id).where(Category.parent_id == base.c.id))
    stmt = select(Category).where(Category.id.in_(select(base.c.id)))
    return list((await session.execute(stmt)).scalars().all())


async def sibling_with_name(
    session: AsyncSession,
    owner_id: UUID,
    parent_id: int | None,
    name: str,
    *,
    household_id: UUID | None = None,
    exclude_id: int | None = None,
) -> Category | None:
    """同層同名：非根在同一父分類下；私人的根比對擁有者的私人根，共用的根比對同一家庭的根。"""
    stmt = select(Category).where(Category.name == name)
    if parent_id is not None:
        stmt = stmt.where(Category.parent_id == parent_id)
    else:
        # 只在節點所屬的範圍內比對，而且那個範圍呼叫者一定看得到：
        # 私人的根 → 同一位擁有者的私人根；共用的根 → 同一個家庭的根。
        # 不拿共用的根去比擁有者的私人根——那會把私人名稱洩漏給家庭成員。
        scope = (
            and_(Category.owner_id == owner_id, Category.household_id.is_(None))
            if household_id is None else Category.household_id == household_id
        )
        stmt = stmt.where(Category.parent_id.is_(None), scope)
    if exclude_id is not None:
        stmt = stmt.where(Category.id != exclude_id)
    return (await session.execute(stmt.limit(1))).scalars().first()


async def create(
    session: AsyncSession, owner_id: UUID, name: str, parent_id: int | None,
    household_id: UUID | None = None,
) -> Category:
    cat = Category(owner_id=owner_id, name=name, parent_id=parent_id, household_id=household_id)
    session.add(cat)
    await session.commit()
    await session.refresh(cat)
    return cat


async def update(session: AsyncSession, cat: Category, **fields) -> Category:
    for k, v in fields.items():
        setattr(cat, k, v)
    await session.commit()
    await session.refresh(cat)
    return cat


async def delete(session: AsyncSession, cat: Category) -> None:
    await session.delete(cat)
    await session.commit()
