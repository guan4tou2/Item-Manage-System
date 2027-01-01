"""LINE bot 端點（Phase 55）：webhook、個人綁定碼、家庭群組綁定與推播設定。

`POST /api/line/webhook` 是唯一不需登入的端點，以 `X-Line-Signature` 驗證來源：
- 未設定 `LINE_CHANNEL_SECRET` → 503（功能未啟用）。
- 簽章缺漏或不符 → 401，不解析內容。
- 簽章正確 → 一律回 200（內容無法解析、處理失敗也一樣），避免 LINE 不斷重送。
"""
from __future__ import annotations

import json
import logging
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.config import get_settings
from app.db.session import get_db
from app.models.external_channels import LineUserLink
from app.models.user import User
from app.schemas.line_bot import (
    LineBindingCodeRead,
    LineBindingStatus,
    LineGroupSettingsUpdate,
    LineGroupStatus,
)
from app.services import (
    groups_service,
    line_binding_service,
    line_group_push,  # noqa: F401 — import 觸發 `line-group-digest` job 註冊
    line_webhook_service,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["line"])

#: webhook body 上限；LINE 的事件批次遠小於此
MAX_WEBHOOK_BYTES = 1024 * 1024


def _require_webhook() -> None:
    if not get_settings().line_channel_secret:
        raise HTTPException(status_code=409, detail="line_webhook_unconfigured")


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


@router.post("/api/line/webhook", include_in_schema=False)
async def webhook(
    request: Request,
    background: BackgroundTasks,
    session: AsyncSession = Depends(get_db),
) -> dict:
    secret = get_settings().line_channel_secret
    if not secret:
        raise HTTPException(status_code=503, detail="line webhook not configured")
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_WEBHOOK_BYTES:
        raise HTTPException(status_code=413, detail="payload too large")
    body = await request.body()
    if len(body) > MAX_WEBHOOK_BYTES:
        raise HTTPException(status_code=413, detail="payload too large")
    signature = request.headers.get("x-line-signature")
    if not line_webhook_service.verify_signature(body, signature, secret):
        raise HTTPException(status_code=401, detail="invalid signature")

    try:
        payload = json.loads(body)
        events = payload.get("events") if isinstance(payload, dict) else None
        if isinstance(events, list) and events:
            replies = await line_webhook_service.handle_events(session, events)
            if replies:
                background.add_task(line_webhook_service.send_replies, replies)
    except Exception:  # noqa: BLE001 — 簽章已通過；任何失敗都回 200，避免觸發重送
        logger.exception("line webhook handling failed")
    return {}


@router.get("/api/channels/line/binding", response_model=LineBindingStatus)
async def binding_status(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> LineBindingStatus:
    settings = get_settings()
    link = await session.scalar(select(LineUserLink).where(LineUserLink.user_id == user.id))
    return LineBindingStatus(
        configured=bool(settings.line_channel_access_token),
        webhook_configured=bool(settings.line_channel_secret),
        linked=link is not None,
        verified=link is not None and link.verified_at is not None,
        bot_basic_id=settings.line_bot_basic_id or None,
    )


@router.post(
    "/api/channels/line/binding-code",
    response_model=LineBindingCodeRead,
    responses={409: {"description": "LINE webhook 未設定"}},
)
async def create_binding_code(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> LineBindingCodeRead:
    _require_webhook()
    code, expires_at = await line_binding_service.issue_user_code(session, user.id)
    return LineBindingCodeRead(code=code, expires_at=expires_at)


@router.get("/api/groups/{group_id}/line", response_model=LineGroupStatus)
async def group_line_status(
    group_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> LineGroupStatus:
    group = await groups_service._ensure_visible(session, user.id, group_id)
    role = await groups_service._my_role(session, group, user.id)
    settings = get_settings()
    link = await line_binding_service.group_link(session, group_id=group_id)
    base = LineGroupStatus(
        configured=bool(settings.line_channel_access_token),
        webhook_configured=bool(settings.line_channel_secret),
        bot_basic_id=settings.line_bot_basic_id or None,
        can_manage=role in ("owner", "admin"),
        bound=link is not None,
    )
    if link is None:
        return base
    return base.model_copy(update={
        "line_group_name": link.line_group_name,
        "bound_at": link.created_at,
        "push_mode": link.push_mode,
        "digest_time": _hhmm(link.digest_time),
        "last_digest_on": link.last_digest_on,
        "last_push_status": link.last_push_status,
        "last_pushed_at": link.last_pushed_at,
    })


@router.post(
    "/api/groups/{group_id}/line/binding-code",
    response_model=LineBindingCodeRead,
    responses={409: {"description": "LINE webhook 未設定"}},
)
async def create_group_binding_code(
    group_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> LineBindingCodeRead:
    await groups_service._ensure_managed(session, user.id, group_id)
    _require_webhook()
    code, expires_at = await line_binding_service.issue_group_code(session, user.id, group_id)
    return LineBindingCodeRead(code=code, expires_at=expires_at)


@router.patch("/api/groups/{group_id}/line", response_model=LineGroupStatus)
async def update_group_line(
    group_id: UUID,
    body: LineGroupSettingsUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> LineGroupStatus:
    await groups_service._ensure_managed(session, user.id, group_id)
    link = await line_binding_service.group_link(session, group_id=group_id)
    if link is None:
        raise HTTPException(status_code=404, detail="line group not bound")
    if body.push_mode is not None:
        link.push_mode = body.push_mode
    if body.digest_time is not None:
        hours, minutes = body.digest_time.split(":")
        link.digest_time = int(hours) * 60 + int(minutes)
    await session.commit()
    return await group_line_status(group_id, user, session)


@router.delete(
    "/api/groups/{group_id}/line",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def unbind_group_line(
    group_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    await groups_service._ensure_managed(session, user.id, group_id)
    if not await line_binding_service.unbind_group(session, group_id, actor_id=user.id):
        raise HTTPException(status_code=404, detail="line group not bound")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
