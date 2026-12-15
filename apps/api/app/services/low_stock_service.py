from __future__ import annotations

import logging
from dataclasses import dataclass
from uuid import UUID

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


async def stage_transition(
    session: AsyncSession, item: Item, old_quantity: int
) -> LowStockAlert | None:
    alert = transition(item, old_quantity)
    if alert is None:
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
