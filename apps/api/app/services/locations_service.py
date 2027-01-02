"""位置樹。

一棵樹（根到葉）共用同一個 `owner_id` 與 `household_id`：

- `household_id` 為空：私人，只有擁有者看得到。
- `household_id` 有值：該家庭的有效成員都看得到；擁有者、家庭擁有者、管理員與編輯者
  可以新增子位置、改名、搬移、排序與刪除。只有樹的擁有者可以改變共用範圍，而且
  只能在根節點改（套用到整棵樹）。
"""
from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.image import Image
from app.models.location import Location
from app.repositories import locations_repository as repo
from app.schemas.location import LocationCreate, LocationUpdate
from app.services import household_service


def _view(
    loc: Location, path: str | None, item_count: int = 0, *, can_edit: bool = True,
) -> dict[str, Any]:
    return {
        "id": loc.id,
        "parent_id": loc.parent_id,
        "name": loc.name,
        "kind": loc.kind,
        "sort_order": loc.sort_order,
        "floor_plan_image_id": loc.floor_plan_image_id,
        "plan_region": loc.plan_region,
        "path": path or loc.name,
        "item_count": item_count,
        "owner_id": loc.owner_id,
        "household_id": loc.household_id,
        "can_edit": can_edit,
    }


def _not_found(what: str = "location") -> HTTPException:
    return HTTPException(status_code=404, detail=f"{what} not found")


def _can_edit(loc: Location, user_id: UUID, write_groups: set[UUID]) -> bool:
    return loc.owner_id == user_id or loc.household_id in write_groups


async def _require_visible(session: AsyncSession, user_id: UUID, location_id: int) -> Location:
    loc = await repo.get_visible(session, user_id, location_id)
    if loc is None:
        raise _not_found()
    return loc


async def require_writable(
    session: AsyncSession, user_id: UUID, location_id: int, *, what: str = "location",
) -> Location:
    """可見但不可改 → 403；看不到 → 404（不洩漏存在與否）。"""
    loc = await repo.get_visible(session, user_id, location_id)
    if loc is None:
        raise _not_found(what)
    if loc.owner_id != user_id and loc.household_id not in await household_service.group_ids(
        session, user_id, write=True
    ):
        raise HTTPException(status_code=403, detail={"code": "location_read_only"})
    return loc


async def _require_household(session: AsyncSession, user_id: UUID, household_id: UUID) -> None:
    if household_id not in await household_service.group_ids(session, user_id, write=True):
        raise HTTPException(status_code=404, detail="household not found")


async def _assert_no_duplicate_sibling(
    session: AsyncSession,
    owner_id: UUID,
    parent_id: int | None,
    name: str,
    *,
    household_id: UUID | None = None,
    exclude_id: int | None = None,
) -> None:
    existing = await repo.sibling_with_name(
        session, owner_id, parent_id, name, household_id=household_id, exclude_id=exclude_id
    )
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail={"code": "duplicate_name", "name": name},
        )


async def _assert_no_cycle(
    session: AsyncSession, location_id: int, new_parent_id: int | None
) -> None:
    if new_parent_id is None:
        return
    if new_parent_id == location_id:
        raise HTTPException(status_code=422, detail={"code": "cycle"})
    if new_parent_id in {node.id for node in await repo.subtree(session, location_id)}:
        raise HTTPException(status_code=422, detail={"code": "cycle"})


async def list_all(session: AsyncSession, user_id: UUID) -> list[dict[str, Any]]:
    """平坦清單（走訪序）＋完整路徑——供選擇器／篩選／行動版搜尋。"""
    locations = await repo.fetch_all(session, user_id)
    counts = await repo.item_counts(session, user_id)
    write_groups = await household_service.group_ids(session, user_id, write=True)
    out: list[dict[str, Any]] = []
    for loc in repo.walk_order(locations):
        out.append(_view(
            loc, repo.path_for(locations, loc.id), counts.get(loc.id, 0),
            can_edit=_can_edit(loc, user_id, write_groups),
        ))
    return out


async def tree(session: AsyncSession, user_id: UUID) -> list[dict[str, Any]]:
    """巢狀樹（root 陣列），節點附**直接**物品數 `item_count`。"""
    locations = await repo.fetch_all(session, user_id)
    counts = await repo.item_counts(session, user_id)
    write_groups = await household_service.group_ids(session, user_id, write=True)
    children: dict[int | None, list[Location]] = {}
    for loc in locations:
        children.setdefault(loc.parent_id, []).append(loc)
    for group in children.values():
        group.sort(key=lambda node: (node.sort_order, node.name, node.id))

    def build(node: Location) -> dict[str, Any]:
        view = _view(
            node,
            repo.path_for(locations, node.id),
            counts.get(node.id, 0),
            can_edit=_can_edit(node, user_id, write_groups),
        )
        view["children"] = [build(child) for child in children.get(node.id, [])]
        return view

    return [build(root) for root in children.get(None, [])]


async def path_of(
    session: AsyncSession, user_id: UUID, location_id: int
) -> dict[str, Any]:
    await _require_visible(session, user_id, location_id)
    locations = await repo.fetch_all(session, user_id)
    nodes: list[dict[str, Any]] = []
    by_id = {loc.id: loc for loc in locations}
    node = by_id.get(location_id)
    guard = 0
    while node is not None and guard < 64:
        nodes.append({"id": node.id, "name": node.name, "kind": node.kind})
        node = by_id.get(node.parent_id) if node.parent_id is not None else None
        guard += 1
    nodes.reverse()
    return {
        "id": location_id,
        "path": " / ".join(n["name"] for n in nodes),
        "nodes": nodes,
    }


async def _validate_image(session: AsyncSession, owner_id: UUID, image_id: UUID | None) -> None:
    if image_id is not None:
        image = await session.get(Image, image_id)
        if image is None or image.owner_id != owner_id:
            raise HTTPException(status_code=422, detail={"code": "invalid_floor_plan_image"})


async def _result(session: AsyncSession, user_id: UUID, loc: Location) -> dict[str, Any]:
    locations = await repo.fetch_all(session, user_id)
    return _view(loc, repo.path_for(locations, loc.id))


async def resolve_new_scope(
    session: AsyncSession, user_id: UUID, body: LocationCreate
) -> tuple[UUID, UUID | None]:
    """新位置的擁有者與共用範圍；沒有權限或同層已有同名位置時直接拒絕。"""
    requested_household = body.household_id
    owner_id, household_id = user_id, requested_household
    if body.parent_id is not None:
        # 子位置屬於父位置所在的樹：擁有者與共用範圍都跟著父位置。
        parent = await require_writable(session, user_id, body.parent_id, what="parent location")
        if "household_id" in body.model_fields_set and requested_household != parent.household_id:
            raise HTTPException(status_code=422, detail={"code": "household_mismatch"})
        owner_id, household_id = parent.owner_id, parent.household_id
    elif "household_id" not in body.model_fields_set:
        # 沒說要不要共用：能編輯的那一個家庭預設共用（見 default_household_for_new_root）。
        household_id = await household_service.default_household_for_new_root(session, user_id)
    elif household_id is not None:
        await _require_household(session, user_id, household_id)
    await _assert_no_duplicate_sibling(
        session, owner_id, body.parent_id, body.name, household_id=household_id
    )
    return owner_id, household_id


async def create(
    session: AsyncSession, user_id: UUID, body: LocationCreate
) -> dict[str, Any]:
    await _validate_image(session, user_id, body.floor_plan_image_id)
    owner_id, household_id = await resolve_new_scope(session, user_id, body)
    fields = body.model_dump(exclude={"household_id"})
    loc = await repo.create(session, owner_id, household_id=household_id, **fields)
    return await _result(session, user_id, loc)


async def _change_household(
    session: AsyncSession, user_id: UUID, loc: Location, household_id: UUID | None,
) -> None:
    """改變整棵樹的共用範圍（只限根節點與樹的擁有者）。"""
    if loc.owner_id != user_id:
        raise HTTPException(status_code=403, detail={"code": "owner_only"})
    if loc.parent_id is not None:
        raise HTTPException(status_code=422, detail={"code": "not_root"})
    if household_id is not None:
        await _require_household(session, user_id, household_id)
        await _assert_no_duplicate_sibling(
            session, loc.owner_id, None, loc.name, household_id=household_id, exclude_id=loc.id
        )
    nodes = await repo.subtree(session, loc.id)
    if loc.household_id is not None and household_id != loc.household_id:
        # 家人已經把自己的物品放在這棵樹裡；收回共用會讓他們的物品指向看不到的位置。
        # 已經離開（或期限已到）的人留下的連結不算數，先解除。
        await household_service.detach_lost_taxonomy(session)
        foreign = await repo.count_foreign_items(session, [node.id for node in nodes], loc.owner_id)
        if foreign:
            raise HTTPException(
                status_code=409, detail={"code": "in_use_by_members", "items": foreign}
            )
    for node in nodes:
        node.household_id = household_id


async def update(
    session: AsyncSession, user_id: UUID, location_id: int, body: LocationUpdate
) -> dict[str, Any]:
    loc = await require_writable(session, user_id, location_id)
    fields = body.model_dump(exclude_unset=True)
    household_change = "household_id" in fields and fields["household_id"] != loc.household_id
    new_household = fields.pop("household_id", None)

    target_parent = fields.get("parent_id", loc.parent_id)
    inherit_household = False
    if "parent_id" in fields and fields["parent_id"] != loc.parent_id:
        if fields["parent_id"] is not None:
            parent = await require_writable(
                session, user_id, fields["parent_id"], what="parent location"
            )
            if parent.owner_id != loc.owner_id:
                # 不同擁有者的樹不能互相搬移（合併兩棵樹需要擁有者各自決定）。
                raise HTTPException(status_code=422, detail={"code": "cross_tree_move"})
            if parent.household_id != loc.household_id:
                # 把自己的私人子樹掛到自己已共用的樹下＝連同子樹一起共用；只有擁有者可以決定。
                if loc.owner_id != user_id:
                    raise HTTPException(status_code=403, detail={"code": "owner_only"})
                inherit_household = True
                new_household = parent.household_id
        await _assert_no_cycle(session, location_id, fields["parent_id"])

    if household_change and not inherit_household:
        if target_parent is not None:
            raise HTTPException(status_code=422, detail={"code": "not_root"})
        if loc.owner_id != user_id:
            raise HTTPException(status_code=403, detail={"code": "owner_only"})

    effective_household = new_household if (household_change or inherit_household) else loc.household_id
    new_name = fields.get("name", loc.name)
    if "name" in fields or "parent_id" in fields or household_change:
        await _assert_no_duplicate_sibling(
            session,
            loc.owner_id,
            target_parent,
            new_name,
            household_id=effective_household,
            exclude_id=location_id,
        )

    if "floor_plan_image_id" in fields:
        await _validate_image(session, user_id, fields["floor_plan_image_id"])
    if fields.get("plan_region") is not None:
        parent = await repo.get_visible(session, user_id, target_parent) if target_parent is not None else None
        if parent is None or parent.floor_plan_image_id is None:
            raise HTTPException(status_code=422, detail={"code": "parent_has_no_floor_plan"})
    # 搬到別的父位置：舊區域是相對於舊父位置的圖，一律清除；除非這次請求同時明確給了新區域
    # （上面已驗證新父位置有平面圖）。
    if target_parent != loc.parent_id and "plan_region" not in fields:
        fields["plan_region"] = None
    if "floor_plan_image_id" in fields and fields["floor_plan_image_id"] is None:
        for child in await repo.children_of(session, user_id, location_id):
            child.plan_region = None
    if inherit_household:
        if loc.household_id is not None:
            nodes = await repo.subtree(session, loc.id)
            await household_service.detach_lost_taxonomy(session)
            foreign = await repo.count_foreign_items(session, [node.id for node in nodes], loc.owner_id)
            if foreign:
                raise HTTPException(
                    status_code=409, detail={"code": "in_use_by_members", "items": foreign}
                )
        for node in await repo.subtree(session, loc.id):
            node.household_id = new_household
    elif household_change:
        await _change_household(session, user_id, loc, new_household)
    loc = await repo.update(session, loc, **fields)
    return await _result(session, user_id, loc)


async def reorder(
    session: AsyncSession,
    user_id: UUID,
    parent_id: int | None,
    location_ids: list[int],
) -> list[dict[str, Any]]:
    """重寫**同一 parent** 下子節點的 sort_order（需為完整子集合）。"""
    if len(set(location_ids)) != len(location_ids):
        raise HTTPException(status_code=422, detail={"code": "duplicate_ids"})
    if parent_id is not None:
        await require_writable(session, user_id, parent_id, what="parent location")
    siblings = await repo.children_of(session, user_id, parent_id)
    if {loc.id for loc in siblings} != set(location_ids):
        raise HTTPException(status_code=422, detail={"code": "invalid_siblings"})
    if parent_id is None:
        # 根層混合了自己的樹與各家庭的樹：只看得到、不能改的樹排序維持原狀。
        write_groups = await household_service.group_ids(session, user_id, write=True)
        for index, location_id in enumerate(location_ids):
            node = next(loc for loc in siblings if loc.id == location_id)
            if _can_edit(node, user_id, write_groups):
                node.sort_order = index
        await session.commit()
    else:
        await repo.set_sort_orders(session, siblings, location_ids)
    return await list_all(session, user_id)


async def delete(session: AsyncSession, user_id: UUID, location_id: int) -> None:
    loc = await require_writable(session, user_id, location_id)
    children = await repo.count_children(session, location_id)
    await household_service.detach_lost_taxonomy(session)
    items = await repo.count_items(session, location_id)
    if children > 0 or items > 0:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "has_children" if children > 0 else "has_items",
                # 別人的私人物品只擋下刪除，不透露有幾件（與分類相同）
                "items": await repo.count_visible_items(session, location_id, user_id),
                "children": children,
            },
        )
    await repo.delete(session, loc)
