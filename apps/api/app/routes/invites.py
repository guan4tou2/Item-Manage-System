"""Phase 54：管理員管理註冊邀請。"""
from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_admin
from app.db.session import get_db
from app.models.user import User
from app.schemas.invite import InviteCreate, InviteCreated, InviteRead
from app.services import invite_service

router = APIRouter(prefix="/api/admin/invites", tags=["admin"])


@router.get("", response_model=list[InviteRead])
async def list_invites(
    admin: User = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> list[InviteRead]:
    return await invite_service.list_invites(session)


@router.post("", response_model=InviteCreated, status_code=status.HTTP_201_CREATED)
async def create_invite(
    body: InviteCreate,
    response: Response,
    admin: User = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> InviteCreated:
    """建立邀請；回應裡的 `token` 只會出現這一次。"""
    response.headers["Cache-Control"] = "no-store"
    return await invite_service.create_invite(session, admin, body)


@router.delete(
    "/{invite_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def revoke_invite(
    invite_id: UUID,
    admin: User = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """撤銷邀請（保留紀錄）；重複撤銷不報錯。"""
    await invite_service.revoke_invite(session, admin, invite_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
