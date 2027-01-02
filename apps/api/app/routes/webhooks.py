from __future__ import annotations
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.webhook import (
    ProcessRetriesResult,
    WebhookCreate,
    WebhookDeliveryRead,
    WebhookDeliveryStats,
    WebhookRead,
    WebhookUpdate,
)
from app.services import webhooks_service as svc

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])


@router.get("", response_model=list[WebhookRead])
async def list_webhooks(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.list_webhooks(session, user.id)


@router.post("", response_model=WebhookRead, status_code=status.HTTP_201_CREATED)
async def create_webhook(
    body: WebhookCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.create_webhook(session, user.id, body)


@router.patch("/{webhook_id}", response_model=WebhookRead)
async def update_webhook(
    webhook_id: UUID,
    body: WebhookUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.update_webhook(session, user.id, webhook_id, body)


@router.delete("/{webhook_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
async def delete_webhook(
    webhook_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    await svc.delete_webhook(session, user.id, webhook_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{webhook_id}/deliveries", response_model=list[WebhookDeliveryRead])
async def list_deliveries(
    webhook_id: UUID,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0, le=2_147_483_647),
    status_filter: Literal["success", "failed", "pending"] | None = Query(
        default=None, alias="status"
    ),
    event: str | None = Query(default=None, max_length=60),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    rows = await svc.list_deliveries(
        session,
        user.id,
        webhook_id,
        limit=limit,
        offset=offset,
        status=status_filter,
        event=event,
    )
    return [WebhookDeliveryRead.model_validate(r) for r in rows]


@router.get("/{webhook_id}/deliveries/stats", response_model=WebhookDeliveryStats)
async def delivery_stats(
    webhook_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    result = await svc.delivery_stats(session, user.id, webhook_id)
    return WebhookDeliveryStats(**result)


@router.post(
    "/{webhook_id}/deliveries/{delivery_id}/retry",
    response_model=WebhookDeliveryRead,
)
async def retry_delivery(
    webhook_id: UUID,
    delivery_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    row = await svc.retry_delivery_now(session, user.id, webhook_id, delivery_id)
    return WebhookDeliveryRead.model_validate(row)


@router.post("/process-retries", response_model=ProcessRetriesResult)
async def process_retries(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    """Process every webhook delivery whose next_retry_at has arrived.

    This is intended to be called by an external scheduler (cron, systemd
    timer, GitHub Actions schedule, etc). It runs regardless of who the
    caller is — a logged-in user is enough — because processing is scoped
    to rows that have been explicitly scheduled by `dispatch()`. No payload
    is exposed; only aggregate counts are returned.
    """
    result = await svc.process_due_retries(session)
    return ProcessRetriesResult(**result)
