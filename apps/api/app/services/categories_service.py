"""分類樹。共用規則與位置相同：整棵樹共用同一個 `owner_id` 與 `household_id`，
共用範圍由根分類決定，只有樹的擁有者可以改。"""
from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.item import Item
from app.repositories import categories_repository as repo
from app.schemas.category import CategoryCreate, CategoryRead, CategoryTreeNode, CategoryUpdate
from app.services import household_service


def _build_tree(
    categories: list[Category], user_id: UUID | None = None, write_groups: set[UUID] | None = None,
) -> list[CategoryTreeNode]:
    by_id: dict[int, CategoryTreeNode] = {
        c.id: CategoryTreeNode(
            id=c.id, name=c.name, parent_id=c.parent_id, children=[],
            owner_id=c.owner_id, household_id=c.household_id,
            can_edit=user_id is None or c.owner_id == user_id or c.household_id in (write_groups or set()),
        )
        for c in categories
    }
    roots: list[CategoryTreeNode] = []
    for c in categories:
        node = by_id[c.id]
        if c.parent_id is None or c.parent_id not in by_id:
            roots.append(node)
        else:
            by_id[c.parent_id].children.append(node)
    return roots


def to_read(cat: Category) -> CategoryRead:
    return CategoryRead(
        id=cat.id, name=cat.name, parent_id=cat.parent_id,
        owner_id=cat.owner_id, household_id=cat.household_id,
    )


async def list_tree(session: AsyncSession, user_id: UUID) -> list[CategoryTreeNode]:
    cats = await repo.list_for_owner(session, user_id)
    write_groups = await household_service.group_ids(session, user_id, write=True)
    return _build_tree(cats, user_id, write_groups)


async def _require_writable(
    session: AsyncSession, user_id: UUID, category_id: int, *, missing: HTTPException,
) -> Category:
    """可見但不可改 → 403；看不到 → `missing`。"""
    cat = await repo.get_visible(session, user_id, category_id)
    if cat is None:
        raise missing
    if cat.owner_id != user_id and cat.household_id not in await household_service.group_ids(
        session, user_id, write=True
    ):
        raise HTTPException(status_code=403, detail={"code": "category_read_only"})
    return cat


async def _require_household(session: AsyncSession, user_id: UUID, household_id: UUID) -> None:
    if household_id not in await household_service.group_ids(session, user_id, write=True):
        raise HTTPException(status_code=404, detail="household not found")


async def _assert_unique(
    session: AsyncSession, owner_id: UUID, parent_id: int | None, name: str,
    *, household_id: UUID | None, exclude_id: int | None = None,
) -> None:
    if await repo.sibling_with_name(
        session, owner_id, parent_id, name, household_id=household_id, exclude_id=exclude_id
    ) is not None:
        raise HTTPException(status_code=409, detail={"code": "duplicate_name", "name": name})


async def _validate_parent(
    session: AsyncSession,
    user_id: UUID,
    parent_id: int | None,
    self_id: int | None = None,
) -> Category | None:
    if parent_id is None:
        return None
    if self_id is not None and parent_id == self_id:
        raise HTTPException(status_code=422, detail="category parent would create cycle")
    parent = await _require_writable(
        session, user_id, parent_id,
        missing=HTTPException(status_code=422, detail="parent_id not found"),
    )
    if self_id is not None and parent_id in {node.id for node in await repo.subtree(session, self_id)}:
        raise HTTPException(status_code=422, detail="category parent would create cycle")
    return parent


async def create(session: AsyncSession, user_id: UUID, body: CategoryCreate) -> Category:
    parent = await _validate_parent(session, user_id, body.parent_id)
    owner_id, household_id = user_id, body.household_id
    if parent is not None:
        if "household_id" in body.model_fields_set and body.household_id != parent.household_id:
            raise HTTPException(status_code=422, detail={"code": "household_mismatch"})
        owner_id, household_id = parent.owner_id, parent.household_id
    elif "household_id" not in body.model_fields_set:
        # 沒說要不要共用：家庭的擁有者／管理員預設共用（見 default_household_for_new_root）。
        household_id = await household_service.default_household_for_new_root(session, user_id)
    elif household_id is not None:
        await _require_household(session, user_id, household_id)
    await _assert_unique(session, owner_id, body.parent_id, body.name, household_id=household_id)
    return await repo.create(session, owner_id, body.name, body.parent_id, household_id)


async def update(session: AsyncSession, user_id: UUID, category_id: int, body: CategoryUpdate) -> Category:
    cat = await _require_writable(
        session, user_id, category_id,
        missing=HTTPException(status_code=404, detail="category not found"),
    )
    fields = body.model_dump(exclude_unset=True)
    household_change = "household_id" in fields and fields["household_id"] != cat.household_id
    new_household = fields.pop("household_id", None)
    target_parent = fields.get("parent_id", cat.parent_id)
    cascade = False
    if "parent_id" in fields and fields["parent_id"] != cat.parent_id:
        parent = await _validate_parent(session, user_id, fields["parent_id"], self_id=cat.id)
        if parent is not None:
            if parent.owner_id != cat.owner_id:
                raise HTTPException(status_code=422, detail={"code": "cross_tree_move"})
            if parent.household_id != cat.household_id:
                if cat.owner_id != user_id:
                    raise HTTPException(status_code=403, detail={"code": "owner_only"})
                cascade, new_household = True, parent.household_id
    if household_change and not cascade:
        if target_parent is not None:
            raise HTTPException(status_code=422, detail={"code": "not_root"})
        if cat.owner_id != user_id:
            raise HTTPException(status_code=403, detail={"code": "owner_only"})
        if new_household is not None:
            await _require_household(session, user_id, new_household)
        cascade = True
    effective_household = new_household if cascade else cat.household_id
    if "name" in fields or "parent_id" in fields or cascade:
        await _assert_unique(
            session, cat.owner_id, target_parent, fields.get("name", cat.name),
            household_id=effective_household, exclude_id=cat.id,
        )
    if cascade:
        nodes = await repo.subtree(session, cat.id)
        if cat.household_id is not None and new_household != cat.household_id:
            await household_service.detach_lost_taxonomy(session)
            foreign = await session.scalar(select(func.count(Item.id)).where(
                Item.category_id.in_([node.id for node in nodes]),
                Item.owner_id != cat.owner_id, Item.is_deleted.is_(False),
            ))
            if foreign:
                raise HTTPException(
                    status_code=409, detail={"code": "in_use_by_members", "items": int(foreign)}
                )
        for node in nodes:
            node.household_id = new_household
    return await repo.update(session, cat, **fields)


async def delete(session: AsyncSession, user_id: UUID, category_id: int) -> None:
    cat = await _require_writable(
        session, user_id, category_id,
        missing=HTTPException(status_code=404, detail="category not found"),
    )
    if cat.household_id is not None:
        await _guard_shared_delete(session, user_id, cat)
    await repo.delete(session, cat)


async def _guard_shared_delete(session: AsyncSession, user_id: UUID, cat: Category) -> None:
    """家庭共用的分類：刪除會讓所有人的物品失去分類、子分類變成根分類，所以比私人分類嚴格。

    私人分類的刪除行為不變（物品變成未分類、子分類升為根分類）。
    """
    if cat.parent_id is None and cat.owner_id != user_id and not await household_service.is_group_admin(
        session, user_id, cat.household_id,
    ):
        # 整棵共用的樹只有它的擁有者或家庭的擁有者／管理員可以刪。
        raise HTTPException(status_code=403, detail={"code": "owner_or_admin_only"})
    children = int(await session.scalar(
        select(func.count(Category.id)).where(Category.parent_id == cat.id)
    ) or 0)
    # 已離開的人留下的連結不算數；其餘不論是誰的、看不看得到，都算在用。
    await household_service.detach_lost_taxonomy(session)
    in_use = select(func.count(Item.id)).where(Item.category_id == cat.id, Item.is_deleted.is_(False))
    total = int(await session.scalar(in_use) or 0)
    if children or total:
        # 回報的數量只含呼叫者看得到的物品；別人的私人物品只擋下刪除，不透露有幾件。
        visible = int(await session.scalar(in_use.where(household_service.visible_item(user_id))) or 0)
        raise HTTPException(status_code=409, detail={
            "code": "has_children" if children else "has_items", "items": visible, "children": children,
        })
