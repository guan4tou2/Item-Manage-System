from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.group import Group, GroupMember
from app.models.location import Location
from app.schemas.welcome import SetupLine, SetupPreview, SetupResult, SetupSelection
from app.services.household_service import visible_taxonomy


@dataclass(frozen=True)
class Node:
    zh: str
    en: str
    kind: str = ""
    children: tuple[Node, ...] = ()

    def label(self, language: str) -> str:
        return self.en if language == "en" else self.zh


KITCHEN = Node("廚房", "Kitchen", "room", (
    Node("冰箱", "Refrigerator", "shelf"), Node("食品櫃", "Pantry", "shelf"),
))
LIVING = Node("客廳", "Living room", "room", (Node("收納櫃", "Storage cabinet", "shelf"),))
UTILITY = Node("儲藏室", "Utility room", "room", (Node("備品架", "Supply shelf", "shelf"),))
BEDROOM = Node("臥室", "Bedroom", "room", (Node("衣櫃", "Wardrobe", "shelf"),))

FOOD = Node("食品", "Food", children=(Node("乾貨", "Dry goods"), Node("飲品", "Drinks")))
SUPPLIES = Node("日用品", "Household supplies", children=(Node("清潔用品", "Cleaning supplies"),))
TOOLS = Node("工具", "Tools")
ELECTRONICS = Node("電子用品", "Electronics")
TEMPLATES = {
    "apartment": ((KITCHEN, LIVING, BEDROOM, UTILITY), (FOOD, SUPPLIES, TOOLS, ELECTRONICS)),
    "compact": ((KITCHEN, Node("生活區", "Living area", "room", (Node("收納架", "Storage shelf", "shelf"),))),
                (FOOD, SUPPLIES, TOOLS)),
}


async def _same_node(session: AsyncSession, model, user_id: UUID, parent_id: int | None, node: Node, language: str):
    # 家庭已共用的樹也算「已存在」：受邀的家人再跑一次設定時沿用家裡的位置，不另建一棵同名的樹。
    rows = list(await session.scalars(select(model).where(
        visible_taxonomy(model, user_id, write=True),
        model.parent_id == parent_id, model.name.in_((node.zh, node.en)),
    ).order_by(model.id)))
    rows.sort(key=lambda row: (row.owner_id != user_id, row.name != node.label(language)))
    return rows[0] if rows else None


async def _node(
    session: AsyncSession, model, user_id: UUID, parent, node: Node, language: str, create: bool,
    household_id: UUID | None,
) -> tuple[Category | Location | None, bool]:
    parent_id = parent.id if parent is not None else None
    existing = await _same_node(session, model, user_id, parent_id, node, language)
    if existing is not None or not create:
        return existing, existing is not None
    # 子節點屬於父節點所在的樹；新的根節點屬於本人，並與這次建立的家庭共用。
    values = {
        "owner_id": parent.owner_id if parent is not None else user_id,
        "household_id": parent.household_id if parent is not None else household_id,
        "parent_id": parent_id, "name": node.label(language),
    }
    if model is Location:
        values["kind"] = node.kind
    row = model(**values)
    try:
        async with session.begin_nested():
            session.add(row)
            await session.flush()
    except IntegrityError:
        # The normal location/category interfaces can write without the setup lock.
        concurrent = await _same_node(session, model, user_id, parent_id, node, language)
        if concurrent is None:
            raise
        return concurrent, True
    return row, False


async def _tree(
    session: AsyncSession, model, user_id: UUID, nodes: tuple[Node, ...], language: str, create: bool,
    parent=None, parent_path: tuple[str, ...] = (), missing_parent: bool = False,
    household_id: UUID | None = None,
) -> list[SetupLine]:
    lines = []
    for node in nodes:
        row, exists = (None, False) if missing_parent else await _node(
            session, model, user_id, parent, node, language, create, household_id,
        )
        name = row.name if row is not None else node.label(language)
        path = (*parent_path, name)
        lines.append(SetupLine(
            name=name, path=" / ".join(path), kind="location" if model is Location else "category", exists=exists,
        ))
        if node.children:
            lines.extend(await _tree(
                session, model, user_id, node.children, language, create,
                row, path, missing_parent=row is None, household_id=household_id,
            ))
    return lines


async def _group(session: AsyncSession, owner_id: UUID, name: str, create: bool) -> tuple[Group | None, bool]:
    query = select(Group).where(Group.owner_id == owner_id, Group.name == name)
    existing = await session.scalar(query)
    if existing is not None or not create:
        return existing, existing is not None
    group = Group(owner_id=owner_id, name=name)
    try:
        async with session.begin_nested():
            session.add(group)
            await session.flush()
            session.add(GroupMember(group_id=group.id, user_id=owner_id))
            await session.flush()
    except IntegrityError:
        existing = await session.scalar(query)
        if existing is None:
            raise
        return existing, True
    return group, False


async def _run(
    session: AsyncSession, user_id: UUID, selection: SetupSelection, create: bool,
) -> tuple[list[SetupLine], UUID | None]:
    locations, categories = TEMPLATES[selection.template]
    lines: list[SetupLine] = []
    household_id = None
    if selection.household_name:
        group, existed = await _group(session, user_id, selection.household_name, create)
        lines.append(SetupLine(name=selection.household_name, path=selection.household_name, kind="household", exists=existed))
        household_id = group.id if group is not None else None
    for model, selected, nodes in (
        (Location, selection.locations, locations),
        (Category, selection.categories, categories),
    ):
        if selected:
            lines.extend(await _tree(
                session, model, user_id, nodes, selection.language, create, household_id=household_id,
            ))
    return lines, household_id


async def preview(session: AsyncSession, user_id: UUID, body: SetupSelection) -> SetupPreview:
    lines, _ = await _run(session, user_id, body, False)
    return SetupPreview(lines=lines)


async def apply(session: AsyncSession, user_id: UUID, body: SetupSelection) -> SetupResult:
    from app.services.welcome_service import lock_account

    await lock_account(session, user_id)
    lines, group_id = await _run(session, user_id, body, True)
    await session.commit()
    reused = sum(line.exists for line in lines)
    return SetupResult(created=len(lines) - reused, reused=reused, household_id=group_id)
