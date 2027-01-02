from __future__ import annotations
from uuid import UUID

from sqlalchemy import delete as sa_delete
from sqlalchemy import func, select, update as sa_update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.group import Group, GroupMember
from app.models.item import Item
from app.models.location import Location
from app.models.voucher import Voucher
from app.services.household_service import active_membership, detach_lost_taxonomy
from app.services.low_stock_service import prune_notices
from app.services.vouchers_service import release as release_vouchers


async def create(session: AsyncSession, *, owner_id: UUID, name: str) -> Group:
    g = Group(owner_id=owner_id, name=name)
    session.add(g)
    await session.flush()
    session.add(GroupMember(group_id=g.id, user_id=owner_id))
    await session.commit()
    await session.refresh(g)
    return g


async def get_owned(session: AsyncSession, owner_id: UUID, group_id: UUID) -> Group | None:
    stmt = select(Group).where(Group.id == group_id, Group.owner_id == owner_id)
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_for_member(
    session: AsyncSession, user_id: UUID, group_id: UUID
) -> Group | None:
    stmt = (
        select(Group)
        .join(GroupMember, GroupMember.group_id == Group.id)
        .where(Group.id == group_id, GroupMember.user_id == user_id, active_membership())
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def list_for_user(session: AsyncSession, user_id: UUID) -> list[Group]:
    stmt = (
        select(Group)
        .join(GroupMember, GroupMember.group_id == Group.id)
        .where(GroupMember.user_id == user_id, active_membership())
        .order_by(Group.created_at.desc())
    )
    return list((await session.execute(stmt)).scalars().all())


async def member_count(session: AsyncSession, group_id: UUID) -> int:
    return int((await session.execute(
        select(func.count(GroupMember.id)).where(GroupMember.group_id == group_id, active_membership())
    )).scalar_one())


async def update(session: AsyncSession, group: Group, fields: dict) -> Group:
    for k, v in fields.items():
        setattr(group, k, v)
    await session.commit()
    await session.refresh(group)
    return group


async def _release_trees(session: AsyncSession, model, *conditions) -> None:
    """共用的樹回到私人範圍（不提交）。

    私人根節點的名稱在擁有者之內唯一；回來的根若與擁有者既有的私人根同名，
    在名稱後加上編號，資料與其下的樹都保留。
    """
    limit = model.name.type.length
    roots = list(await session.scalars(
        select(model).where(*conditions, model.parent_id.is_(None)).order_by(model.id)
    ))
    for root in roots:
        taken = set(await session.scalars(select(model.name).where(
            model.owner_id == root.owner_id, model.parent_id.is_(None), model.household_id.is_(None),
        )))
        name, number = root.name, 2
        while name in taken:
            suffix = f" ({number})"
            name, number = root.name[: limit - len(suffix)] + suffix, number + 1
        root.name, root.household_id = name, None
        await session.flush()
    await session.execute(sa_update(model).where(*conditions).values(household_id=None))


async def delete(session: AsyncSession, owner_id: UUID, group_id: UUID) -> bool:
    shared = list(await session.scalars(select(Item.id).where(Item.household_id == group_id)))
    vouchers = list(await session.scalars(select(Voucher.id).where(Voucher.household_id == group_id)))
    stmt = sa_delete(Group).where(Group.id == group_id, Group.owner_id == owner_id)
    result = await session.execute(stmt)
    if result.rowcount:
        await session.execute(sa_update(Item).where(Item.household_id == group_id).values(household_id=None))
        # 家庭解散：共用的位置與分類回到各自擁有者的私人範圍。
        for model in (Location, Category):
            await _release_trees(session, model, model.household_id == group_id)
        await release_vouchers(session, vouchers)
        # 樹回到私人後，其他人掛在上面的物品已經看不到它：解除連結。
        await detach_lost_taxonomy(session)
        await prune_notices(session, shared)
    await session.commit()
    return (result.rowcount or 0) > 0


async def list_members(session: AsyncSession, group_id: UUID) -> list[GroupMember]:
    stmt = (
        select(GroupMember)
        .where(GroupMember.group_id == group_id, active_membership())
        .order_by(GroupMember.joined_at)
    )
    return list((await session.execute(stmt)).scalars().all())


async def get_member(
    session: AsyncSession, group_id: UUID, user_id: UUID, *, include_expired: bool = False,
) -> GroupMember | None:
    stmt = select(GroupMember).where(
        GroupMember.group_id == group_id, GroupMember.user_id == user_id,
    )
    if not include_expired:
        stmt = stmt.where(active_membership())
    return (await session.execute(stmt)).scalar_one_or_none()


async def add_member(
    session: AsyncSession, group_id: UUID, user_id: UUID, role: str = "editor"
) -> GroupMember:
    gm = GroupMember(group_id=group_id, user_id=user_id, role=role)
    session.add(gm)
    await session.commit()
    await session.refresh(gm)
    return gm


async def member_roles_for_user(
    session: AsyncSession, user_id: UUID
) -> dict[UUID, str]:
    """{group_id: role} for every membership of the given user."""
    stmt = select(GroupMember.group_id, GroupMember.role).where(
        GroupMember.user_id == user_id, active_membership(),
    )
    return {group_id: role for group_id, role in (await session.execute(stmt)).all()}


async def set_member_role(
    session: AsyncSession, group_id: UUID, user_id: UUID, role: str
) -> GroupMember | None:
    gm = await get_member(session, group_id, user_id)
    if gm is None:
        return None
    gm.role = role
    await session.commit()
    await session.refresh(gm)
    return gm


async def remove_member(
    session: AsyncSession, group_id: UUID, user_id: UUID
) -> bool:
    shared = list(await session.scalars(select(Item.id).where(Item.household_id == group_id)))
    vouchers = list(await session.scalars(select(Voucher.id).where(Voucher.household_id == group_id)))
    stmt = sa_delete(GroupMember).where(
        GroupMember.group_id == group_id, GroupMember.user_id == user_id
    )
    result = await session.execute(stmt)
    if result.rowcount:
        await session.execute(sa_update(Item).where(
            Item.household_id == group_id, Item.owner_id == user_id,
        ).values(household_id=None))
        # 退出者自己分享的位置與分類樹跟物品一樣回到私人範圍。
        for model in (Location, Category):
            await _release_trees(session, model, model.household_id == group_id, model.owner_id == user_id)
        await release_vouchers(session, vouchers, user_id)
        # 離開的人看不到家庭的樹、留下的人看不到他收回的樹：兩邊的物品都解除連結。
        await detach_lost_taxonomy(session)
        await prune_notices(session, shared)
    await session.commit()
    return (result.rowcount or 0) > 0
