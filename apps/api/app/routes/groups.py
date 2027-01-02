from __future__ import annotations
from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.group import (
    GroupAddMember,
    GroupCreate,
    GroupDetail,
    GroupInviteAccept,
    GroupInviteCreate,
    GroupInvitePreview,
    GroupInviteRead,
    GroupOwnershipTransfer,
    GroupMemberRead,
    GroupMemberRoleUpdate,
    GroupSummary,
    GroupUpdate,
)
from app.services import groups_service as svc

router = APIRouter(prefix="/api/groups", tags=["groups"])


@router.get("", response_model=list[GroupSummary])
async def list_groups(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.list_groups(session, user.id)


@router.post("", response_model=GroupSummary, status_code=status.HTTP_201_CREATED)
async def create_group(
    body: GroupCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.create_group(session, user.id, body)


@router.post("/join", response_model=GroupSummary)
async def join_group(
    body: GroupInviteAccept,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.accept_invitation(session, user.id, body.token)


@router.post("/join/preview", response_model=GroupInvitePreview)
async def preview_invitation(
    body: GroupInviteAccept,
    session: AsyncSession = Depends(get_db),
):
    """公開端點：持有邀請連結的人在登入前就能看到邀請內容。不消耗邀請。"""
    return await svc.preview_invitation(session, body.token)


@router.post("/{group_id}/invitation", response_model=GroupInviteRead)
async def create_invitation(
    group_id: UUID,
    body: GroupInviteCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.create_invitation(session, user.id, group_id, body.role, body.viewer_hours)


@router.post("/{group_id}/transfer-ownership", response_model=GroupSummary)
async def transfer_ownership(
    group_id: UUID,
    body: GroupOwnershipTransfer,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.transfer_ownership(session, user.id, group_id, body.user_id)


@router.get("/{group_id}", response_model=GroupDetail)
async def get_group(
    group_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.get_group_detail(session, user.id, group_id)


@router.patch("/{group_id}", response_model=GroupSummary)
async def update_group(
    group_id: UUID,
    body: GroupUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.update_group(session, user.id, group_id, body)


@router.delete(
    "/{group_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def delete_group(
    group_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    await svc.delete_group(session, user.id, group_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{group_id}/members", response_model=GroupMemberRead, status_code=status.HTTP_201_CREATED
)
async def add_member(
    group_id: UUID,
    body: GroupAddMember,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.add_member_by_username(session, user.id, group_id, body)


@router.patch(
    "/{group_id}/members/{user_id}", response_model=GroupMemberRead
)
async def change_member_role(
    group_id: UUID,
    user_id: UUID,
    body: GroupMemberRoleUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    return await svc.change_member_role(session, user.id, group_id, user_id, body.role)


@router.delete(
    "/{group_id}/members/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def remove_member(
    group_id: UUID,
    user_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    await svc.remove_member(session, user.id, group_id, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
