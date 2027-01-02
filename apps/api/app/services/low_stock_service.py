from __future__ import annotations

import logging
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.notification import Notification
from app.services import notification_prefs

logger = logging.getLogger(__name__)


@dataclass
class LowStockAlert:
    user_id: UUID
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
        user_id=item.owner_id,
        title=f"「{item.name}」庫存不足",
        body=f"目前數量：{item.quantity}，提醒閾值：{threshold}",
        link=f"/items/{item.id}", quantity=item.quantity, minimum=threshold,
    )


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


async def dismiss_for_items(session: AsyncSession, item_ids: list[UUID]) -> None:
    """物品進回收站或被合併後，指向它的通知只會通到 404：一併移除（不提交）。"""
    if item_ids:
        await session.execute(delete(Notification).where(
            Notification.link.in_([item_link(item_id) for item_id in item_ids]),
        ))


async def stage_current(session: AsyncSession, item: Item) -> bool:
    """物品目前就低於門檻（還原、調高門檻）時補一則站內通知；已有就只更新內文。"""
    if not is_low(item) or item.min_quantity <= 0:
        await sync_notices(session, item)
        return False
    scope = (Notification.type == "low_stock", Notification.link == item_link(item.id))
    updated = await session.execute(update(Notification).where(*scope).values(body=_body(item)))
    if updated.rowcount:
        return False
    if await notification_prefs.is_enabled(session, item.owner_id, type="low_stock", channel="in_app"):
        session.add(Notification(
            user_id=item.owner_id, type="low_stock", title=f"「{item.name}」庫存不足",
            body=_body(item), link=item_link(item.id),
        ))
    return True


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
    if await notification_prefs.is_enabled(session, alert.user_id, type="low_stock", channel="in_app"):
        session.add(Notification(
            user_id=alert.user_id, type="low_stock", title=alert.title, body=alert.body, link=alert.link,
        ))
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

    try:
        await deliver_all(
            session, user_id=alert.user_id, title=alert.title, body=alert.body,
            link=alert.link, type="low_stock",
        )
    except Exception:
        logger.warning("low stock delivery failed", exc_info=True)
