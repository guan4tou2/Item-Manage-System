from __future__ import annotations

import logging
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.notification import Notification
from app.services import household_service, notification_prefs

logger = logging.getLogger(__name__)


@dataclass
class LowStockAlert:
    #: 物品擁有者（webhook 用）；通知對象見 `recipients`
    user_id: UUID
    household_id: UUID | None
    title: str
    body: str
    link: str
    quantity: int = 0
    minimum: int = 0


def transition(item: Item, old_quantity: int) -> LowStockAlert | None:
    threshold = item.min_quantity
    if threshold is None or not item.quantity < threshold <= old_quantity:
        return None
    return LowStockAlert(
        user_id=item.owner_id, household_id=item.household_id,
        title=f"「{item.name}」庫存不足",
        body=f"目前數量：{item.quantity}，提醒閾值：{threshold}",
        link=f"/items/{item.id}", quantity=item.quantity, minimum=threshold,
    )


async def _recipients(session: AsyncSession, owner_id: UUID, household_id: UUID | None) -> list[UUID]:
    audience = (owner_id, household_id)
    return (await household_service.notice_recipients(session, [audience]))[audience]


async def _stage(session: AsyncSession, user_ids: list[UUID], *, title: str, body: str, link: str) -> None:
    for user_id in user_ids:
        if await notification_prefs.is_enabled(session, user_id, type="low_stock", channel="in_app"):
            session.add(Notification(user_id=user_id, type="low_stock", title=title, body=body, link=link))


async def emit_low(session: AsyncSession, item: Item) -> None:
    """立即通知擁有者與看得到它的家人（站內與外部管道）。"""
    from app.services import notifications_service

    title, body, link = f"「{item.name}」庫存不足", _body(item), item_link(item.id)
    for user_id in await _recipients(session, item.owner_id, item.household_id):
        await notifications_service.emit(
            session, user_id=user_id, type="low_stock", title=title, body=body, link=link,
        )


async def prune_notices(session: AsyncSession, item_ids: list[UUID]) -> None:
    """物品改成私人、換家庭，或有人離開之後：撤下不該再看到它的人手上的通知（不提交）。"""
    for start in range(0, len(item_ids), 500):
        rows = (await session.execute(
            select(Item.id, Item.owner_id, Item.household_id).where(Item.id.in_(item_ids[start:start + 500]))
        )).all()
        recipients = await household_service.notice_recipients(session, [(owner, home) for _, owner, home in rows])
        links: dict[household_service.ItemAudience, list[str]] = {}
        for item_id, owner, home in rows:
            links.setdefault((owner, home), []).append(item_link(item_id))
        for audience, group in links.items():
            await session.execute(delete(Notification).where(
                Notification.type.in_(("low_stock", "running_out", "loan_overdue")),
                Notification.link.in_(group), Notification.user_id.not_in(recipients[audience]),
            ).execution_options(synchronize_session=False))


def item_link(item_id: UUID) -> str:
    return f"/items/{item_id}"


def is_low(item: Item) -> bool:
    return item.min_quantity is not None and item.quantity < item.min_quantity


def _body(item: Item) -> str:
    return f"目前數量：{item.quantity}，提醒閾值：{item.min_quantity}"


async def sync_notices(session: AsyncSession, item: Item) -> None:
    """讓這件物品既有的庫存不足通知與現況一致（不提交）。

    數量回到門檻以上、或門檻被移除：通知已經不成立，撤下。
    仍然不足但數量變了：更新內文，不讓通知停在舊的數字。
    """
    scope = (Notification.type == "low_stock", Notification.link == item_link(item.id))
    if is_low(item):
        await session.execute(update(Notification).where(*scope).values(body=_body(item)))
    else:
        await session.execute(delete(Notification).where(*scope))


async def dismiss_for_items(session: AsyncSession, item_ids: list[UUID], *, type: str | None = None) -> None:
    """物品進回收站或被合併後，指向它的通知只會通到 404：一併移除（不提交）。

    `type` 只撤下一種：已歸還的逾期提醒、已補貨的快用完提醒。
    """
    if item_ids:
        await session.execute(delete(Notification).where(
            Notification.link.in_([item_link(item_id) for item_id in item_ids]),
            *(() if type is None else (Notification.type == type,)),
        ))


async def stage_current(session: AsyncSession, item: Item) -> bool:
    """物品目前就低於門檻（還原、調高門檻）時補一則站內通知；已有就只更新內文。"""
    if not is_low(item) or item.min_quantity <= 0:
        await sync_notices(session, item)
        return False
    scope = (Notification.type == "low_stock", Notification.link == item_link(item.id))
    await session.execute(update(Notification).where(*scope).values(body=_body(item)))
    informed = set(await session.scalars(select(Notification.user_id).where(*scope)))
    missing = [
        user_id for user_id in await _recipients(session, item.owner_id, item.household_id)
        if user_id not in informed
    ]
    await _stage(session, missing, title=f"「{item.name}」庫存不足", body=_body(item), link=item_link(item.id))
    return bool(missing)


async def stage_transition(
    session: AsyncSession, item: Item, old_quantity: int
) -> LowStockAlert | None:
    alert = transition(item, old_quantity)
    if alert is None:
        threshold = item.min_quantity
        if threshold is not None and (old_quantity < threshold or item.quantity < threshold):
            # 補貨到門檻以上就撤下通知；還是不足就把通知上的數量更新成現在的。
            await sync_notices(session, item)
        return None
    await _stage(
        session, await _recipients(session, alert.user_id, alert.household_id),
        title=alert.title, body=alert.body, link=alert.link,
    )
    return alert


async def deliver(session: AsyncSession, alert: LowStockAlert | None) -> None:
    if alert is None:
        return
    from app.services.external_notifications import deliver_all
    from app.services import webhooks_service

    await webhooks_service.dispatch(
        session, alert.user_id, "inventory.low",
        {"id": alert.link.rsplit("/", 1)[-1], "quantity": alert.quantity, "minimum": alert.minimum},
    )

    for user_id in await _recipients(session, alert.user_id, alert.household_id):
        try:
            await deliver_all(
                session, user_id=user_id, title=alert.title, body=alert.body,
                link=alert.link, type="low_stock",
            )
        except Exception:
            logger.warning("low stock delivery failed", exc_info=True)
