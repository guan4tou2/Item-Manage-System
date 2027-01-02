from collections.abc import Iterable
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import exists, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import _utcnow
from app.models.category import Category
from app.models.group import Group, GroupMember
from app.models.item import Item
from app.models.location import Location
from app.models.user import User


ItemScope = Literal["visible", "mine", "private", "household"]


def active_membership():
    return or_(GroupMember.expires_at.is_(None), GroupMember.expires_at > _utcnow())


def group_id_query(user_id: UUID, *, write: bool = False):
    membership = select(GroupMember.group_id).where(GroupMember.user_id == user_id, active_membership())
    if write:
        membership = membership.where(GroupMember.role.in_(("admin", "editor")))
    return select(Group.id).where(or_(Group.owner_id == user_id, Group.id.in_(membership)))


async def group_ids(
    session: AsyncSession, user_id: UUID, *, write: bool = False
) -> set[UUID]:
    return set(await session.scalars(group_id_query(user_id, write=write)))


def visible_item(user_id: UUID, *, write: bool = False):
    return or_(Item.owner_id == user_id, Item.household_id.in_(group_id_query(user_id, write=write)))


def visible_taxonomy(model, user_id: UUID, *, write: bool = False):
    """位置／分類的可見範圍：本人的，加上所屬家庭共用的（`write` 時限管理員與編輯者）。

    `model` 為 `Location` 或 `Category`；兩者都有 `owner_id` 與 `household_id`。
    """
    return or_(model.owner_id == user_id, model.household_id.in_(group_id_query(user_id, write=write)))


async def is_group_admin(session: AsyncSession, user_id: UUID, group_id: UUID) -> bool:
    """家庭的擁有者或管理員（不含編輯者）。"""
    membership = select(GroupMember.group_id).where(
        GroupMember.user_id == user_id, GroupMember.role == "admin", active_membership(),
    )
    return await session.scalar(select(Group.id).where(
        Group.id == group_id, or_(Group.owner_id == user_id, Group.id.in_(membership)),
    )) is not None


async def default_household_for_new_root(session: AsyncSession, user_id: UUID) -> UUID | None:
    """新建的根位置／根分類沒有指定共用範圍時，預設要共用的家庭（沒有就是私人）。

    開關：`Settings.share_new_roots_with_household`（`SHARE_NEW_ROOTS_WITH_HOUSEHOLD`）。
    只有家庭的擁有者或管理員適用；他剛好管理一個家庭時才自動共用——管理好幾個家庭時
    猜哪一個都可能把東西分享給錯的人，維持私人讓他自己選。
    """
    if not get_settings().share_new_roots_with_household:
        return None
    administers = select(GroupMember.group_id).where(
        GroupMember.user_id == user_id, GroupMember.role == "admin", active_membership(),
    )
    candidates = list(await session.scalars(
        select(Group.id).where(or_(Group.owner_id == user_id, Group.id.in_(administers))).limit(2)
    ))
    return candidates[0] if len(candidates) == 1 else None


async def detach_lost_taxonomy(session: AsyncSession) -> int:
    """把「物品擁有者已經看不到」的位置／分類從物品上解除（不提交）。回傳解除的筆數。

    成員被移除、退出、期限到期或家庭解散之後，他的物品若還掛在別人共用的樹上，
    樹的擁有者會被看不見的物品卡住（不能取消共用、不能刪除），而離開的人還能透過
    自己的物品一直看到那個位置的名稱與之後的改名。反方向也一樣：離開的人收回自己的樹後，
    其他成員掛在上面的物品也要解除。判斷一律以「物品擁有者現在的可見範圍」為準，
    所以任何讓可見範圍縮小的事件之後呼叫它都正確，也可以重複呼叫。
    """
    membership = select(GroupMember.group_id).where(
        GroupMember.user_id == Item.owner_id, active_membership(),
    ).correlate(Item)
    groups = select(Group.id).where(
        or_(Group.owner_id == Item.owner_id, Group.id.in_(membership)),
    ).correlate(Item)
    detached = 0
    for model, column in ((Location, Item.location_id), (Category, Item.category_id)):
        still_visible = exists().where(
            model.id == column,
            or_(model.owner_id == Item.owner_id, model.household_id.in_(groups)),
        ).correlate(Item)
        result = await session.execute(
            update(Item).where(column.is_not(None), ~still_visible).values({column.key: None})
            .execution_options(synchronize_session=False)
        )
        detached += result.rowcount or 0
    return detached


#: (擁有者, 物品所屬家庭)；同一組的物品通知對象相同
ItemAudience = tuple[UUID, UUID | None]


async def notice_recipients(
    session: AsyncSession, audiences: Iterable[ItemAudience],
) -> dict[ItemAudience, list[UUID]]:
    """物品提醒要通知誰：擁有者，加上看得到它的家人（家庭擁有者與長期成員）。

    有期限的訪客不通知：他們看得到，但家裡的提醒與他們無關。擁有者排第一。
    """
    wanted = set(audiences)
    households = {household for _, household in wanted if household is not None}
    members: dict[UUID, list[UUID]] = {}
    if households:
        joined = select(GroupMember.group_id, GroupMember.user_id).where(
            GroupMember.group_id.in_(households), GroupMember.expires_at.is_(None),
        )
        people = select(Group.id, Group.owner_id).where(Group.id.in_(households)).union(joined).subquery()
        group_id, user_id = people.c
        for household, member in await session.execute(
            select(group_id, user_id).join(User, User.id == user_id)
            .where(User.is_active.is_(True)).order_by(User.username)
        ):
            members.setdefault(household, []).append(member)
    return {
        (owner, household): list(dict.fromkeys(
            [owner, *(members.get(household, []) if household is not None else [])]
        ))
        for owner, household in wanted
    }


def can_read_cost(item: Item, user_id: UUID) -> bool:
    return item.owner_id == user_id or not item.hide_cost


def visible_cost_and_notes(
    cost: Decimal | None, notes: str | None, *, hide_cost: bool, hide_notes: bool,
) -> tuple[Decimal | None, str | None]:
    return (None if hide_cost else cost, None if hide_notes else notes)


async def get_item(
    session: AsyncSession, user_id: UUID, item_id: UUID, *,
    write: bool = False, for_update: bool = False
) -> Item:
    from app.repositories.items_repository import _load_options

    criteria = (Item.id == item_id, Item.is_deleted.is_(False), visible_item(user_id, write=write))
    stmt = select(Item).where(*criteria).options(*_load_options())
    if for_update:
        if session.get_bind().dialect.name == "sqlite":
            await session.execute(update(Item.__table__).where(*criteria).values(updated_at=Item.updated_at))
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    item = await session.scalar(stmt)
    if item is None:
        raise HTTPException(404, "item not found")
    return item
