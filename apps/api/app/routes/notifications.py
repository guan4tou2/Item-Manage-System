from __future__ import annotations

from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.auth.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.models.notification import Notification
from app.db.base import _utcnow
from app.config import get_settings
from app.schemas.notification import (
    MarkAllReadResponse,
    NotificationListResponse,
    NotificationRead,
    UnreadCountResponse,
)
from app.schemas.notification_preferences import (
    NotificationPreferencesResponse,
    NotificationPreferencesUpdateRequest,
)
from app.schemas.notification_schedule import NotificationScheduleRead, NotificationScheduleWrite
from app.services import audit_service, notification_schedule_service
from app.services import notification_prefs as prefs_svc
from app.services import notifications_service as svc
from app.services.external_notifications import deliver_all
from app.repositories import notifications_repository

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


@router.post("/test-delivery")
async def test_delivery(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Send one diagnostic message to the caller and report actual channel outcomes."""
    recent = (await session.execute(
        select(Notification.id).where(
            Notification.user_id == user.id,
            Notification.type == "system.delivery_test",
            Notification.created_at >= _utcnow() - timedelta(minutes=1),
        ).limit(1)
    )).scalar_one_or_none()
    if recent is not None:
        raise HTTPException(status_code=429, detail="test delivery available once per minute")
    title = "IMS 通知測試"
    body = "這是家庭物品管理系統的測試通知。"
    await notifications_repository.create(
        session, user_id=user.id, type="system.delivery_test", title=title, body=body,
    )
    channels = await deliver_all(
        session, user_id=user.id, title=title, body=body,
        link="/settings/reminders", type="system.delivery_test",
    )
    settings = get_settings()
    if not (settings.smtp_host and settings.smtp_from):
        channels.pop("email", None)
    if not settings.line_channel_access_token:
        channels.pop("line", None)
    if not settings.telegram_bot_token:
        channels.pop("telegram", None)
    if not (settings.vapid_private_key and settings.vapid_public_key):
        channels.pop("web_push", None)
    await audit_service.log(
        session, user_id=user.id, action="notification.test_delivery",
        resource_type="notification", meta={"channels": channels},
    )
    return {"in_app": True, "channels": channels}


@router.get("", response_model=NotificationListResponse)
async def list_notifications(
    unread_only: bool = False,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=2_147_483_647),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> NotificationListResponse:
    return await svc.list_notifications(
        session, user.id, unread_only=unread_only, limit=limit, offset=offset
    )


@router.get("/unread-count", response_model=UnreadCountResponse)
async def unread_count(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> UnreadCountResponse:
    return await svc.get_unread_count(session, user.id)


# 偏好路由必須先於 DELETE /{notification_id} 宣告（"preferences" 會被
# UUID 路徑參數攔截而回 422）。
@router.get("/preferences", response_model=NotificationPreferencesResponse)
async def get_preferences(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> NotificationPreferencesResponse:
    return NotificationPreferencesResponse.model_validate(
        await prefs_svc.get_snapshot(session, user.id)
    )


@router.put("/preferences", response_model=NotificationPreferencesResponse)
async def update_preferences(
    payload: NotificationPreferencesUpdateRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> NotificationPreferencesResponse:
    try:
        snapshot = await prefs_svc.apply_updates(
            session, user.id, [u.model_dump() for u in payload.updates]
        )
    except prefs_svc.PreferenceUpdateError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return NotificationPreferencesResponse.model_validate(snapshot)


@router.delete("/preferences", response_model=NotificationPreferencesResponse)
async def reset_preferences(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> NotificationPreferencesResponse:
    return NotificationPreferencesResponse.model_validate(
        await prefs_svc.reset(session, user.id)
    )


@router.get("/schedule", response_model=NotificationScheduleRead)
async def notification_schedule(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    return await notification_schedule_service.read(session, user.id)


@router.put("/schedule", response_model=NotificationScheduleRead)
async def save_notification_schedule(
    body: NotificationScheduleWrite, user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await notification_schedule_service.save(session, user.id, body)


@router.patch("/{notification_id}/read", response_model=NotificationRead)
async def mark_read(
    notification_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> NotificationRead:
    n = await svc.mark_read(session, user.id, notification_id)
    if n is None:
        raise HTTPException(status_code=404, detail="notification not found")
    return n


@router.post("/mark-all-read", response_model=MarkAllReadResponse)
async def mark_all_read(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> MarkAllReadResponse:
    return await svc.mark_all_read(session, user.id)


@router.delete(
    "/{notification_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def delete_notification(
    notification_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    if not await svc.delete(session, user.id, notification_id):
        raise HTTPException(status_code=404, detail="notification not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
