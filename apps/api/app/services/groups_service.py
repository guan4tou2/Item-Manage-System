from __future__ import annotations
from datetime import timedelta, timezone
from hashlib import sha256
from secrets import token_urlsafe
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import _utcnow
from app.config import get_settings
from app.models.group import Group, GroupMember
from app.models.oauth import Invite
from app.models.user import User
from app.repositories import groups_repository
from app.schemas.group import (
    GroupAddMember,
    GroupCreate,
    GroupDetail,
    GroupInvitePreview,
    GroupInviteRead,
    GroupMemberRead,
    GroupSummary,
    GroupUpdate,
)
from app.schemas.invite import InviteCreate
from app.services import audit_service, invite_service, notifications_service, visibility_service

ROLE_NAMES = {"admin": "管理員", "editor": "編輯者", "viewer": "檢視者"}


async def _user_by_username(session: AsyncSession, username: str) -> User | None:
    return (await session.execute(
        select(User).where(User.username == username)
    )).scalar_one_or_none()


async def _my_role(
    session: AsyncSession, g, current_user_id: UUID, roles: dict[UUID, str] | None = None
) -> str:
    """Effective role of the current user in the group (owner checked first)."""
    if g.owner_id == current_user_id:
        return "owner"
    if roles is not None:
        return roles.get(g.id, "editor")
    row = await groups_repository.get_member(session, g.id, current_user_id)
    return row.role if row is not None else "editor"


async def _summary(
    session: AsyncSession,
    g,
    current_user_id: UUID,
    roles: dict[UUID, str] | None = None,
) -> GroupSummary:
    owner = (await session.execute(
        select(User).where(User.id == g.owner_id)
    )).scalar_one()
    count = await groups_repository.member_count(session, g.id)
    return GroupSummary(
        id=g.id, name=g.name, owner_id=g.owner_id, owner_username=owner.username,
        is_owner=(g.owner_id == current_user_id), member_count=count,
        created_at=g.created_at, updated_at=g.updated_at,
        my_role=await _my_role(session, g, current_user_id, roles),
    )


async def list_groups(session: AsyncSession, user_id: UUID) -> list[GroupSummary]:
    groups = await groups_repository.list_for_user(session, user_id)
    roles = await groups_repository.member_roles_for_user(session, user_id)
    return [await _summary(session, g, user_id, roles) for g in groups]


async def create_group(
    session: AsyncSession, owner_id: UUID, body: GroupCreate
) -> GroupSummary:
    if await visibility_service.is_read_only(session, owner_id):
        raise HTTPException(
            status_code=403, detail="read-only viewer cannot create groups"
        )
    g = await groups_repository.create(session, owner_id=owner_id, name=body.name)
    return await _summary(session, g, owner_id)


async def _ensure_visible(session, user_id, group_id):
    g = await groups_repository.get_for_member(session, user_id, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="group not found")
    return g


async def _ensure_owned(session, user_id, group_id):
    g = await groups_repository.get_owned(session, user_id, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="group not found")
    return g


async def _ensure_managed(session, user_id, group_id):
    """群組管理權：owner 或 admin。非成員 → 404；editor/viewer → 403。

    權限檢查先判 owner（`groups.owner_id` 唯一事實來源），再判 role。
    """
    owned = await groups_repository.get_owned(session, user_id, group_id)
    if owned is not None:
        return owned
    g = await groups_repository.get_for_member(session, user_id, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="group not found")
    row = await groups_repository.get_member(session, group_id, user_id)
    if row is None or row.role != "admin":
        raise HTTPException(status_code=403, detail="forbidden")
    return g


async def get_group_detail(
    session: AsyncSession, user_id: UUID, group_id: UUID
) -> GroupDetail:
    g = await _ensure_visible(session, user_id, group_id)
    summary = await _summary(session, g, user_id)
    gms = await groups_repository.list_members(session, group_id)
    user_ids = [gm.user_id for gm in gms]
    users_map = {
        u.id: u for u in (await session.execute(
            select(User).where(User.id.in_(user_ids))
        )).scalars()
    }
    members = [
        GroupMemberRead(
            user_id=gm.user_id,
            username=users_map[gm.user_id].username,
            joined_at=gm.joined_at, expires_at=gm.expires_at,
            role="owner" if gm.user_id == g.owner_id else gm.role,
        ) for gm in gms
    ]
    return GroupDetail(**summary.model_dump(), members=members)


async def update_group(
    session: AsyncSession, user_id: UUID, group_id: UUID, body: GroupUpdate
) -> GroupSummary:
    g = await _ensure_managed(session, user_id, group_id)
    fields = body.model_dump(exclude_unset=True)
    updated = await groups_repository.update(session, g, fields)
    return await _summary(session, updated, user_id)


async def delete_group(
    session: AsyncSession, user_id: UUID, group_id: UUID
) -> None:
    g = await groups_repository.get_for_member(session, user_id, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="group not found")
    if g.owner_id != user_id:
        # 破壞性操作收緊：僅 owner 可刪群組（admin 亦不可）
        raise HTTPException(status_code=403, detail="forbidden")
    await groups_repository.delete(session, user_id, group_id)


async def add_member_by_username(
    session: AsyncSession, user_id: UUID, group_id: UUID, body: GroupAddMember
) -> GroupMemberRead:
    group_name = (await _ensure_managed(session, user_id, group_id)).name
    adder = await session.get(User, user_id)
    user = await _user_by_username(session, body.username)
    if user is None:
        raise HTTPException(status_code=404, detail="user not found")
    existing = await groups_repository.get_member(session, group_id, user.id)
    if existing is not None:
        raise HTTPException(status_code=409, detail="already a member")
    gm = await groups_repository.get_member(session, group_id, user.id, include_expired=True)
    if gm is None:
        gm = await groups_repository.add_member(session, group_id, user.id, role=body.role)
    else:
        gm.role = body.role
        gm.expires_at = None
        gm.joined_at = _utcnow()
        await session.commit()
        await session.refresh(gm)
    await audit_service.log(
        session,
        user_id=user_id,
        action="group.member_added",
        resource_type="group",
        resource_id=str(group_id),
        meta={"username": user.username, "role": gm.role},
    )
    # 加入後新增的東西可能預設分享給這個家庭，所以一定要讓本人知道。
    await notifications_service.emit(
        session, user_id=user.id, type="group.added",
        title=f"{adder.username} 把你加入「{group_name}」",
        body="這個家庭的人看得到你分享給它的物品。不認識的話，到家庭群組頁離開。",
        link=f"/collaboration/groups/{group_id}",
    )
    return GroupMemberRead(
        user_id=user.id, username=user.username, joined_at=gm.joined_at, role=gm.role
    )


async def _void_invitations(session: AsyncSession, group: Group, former_admin_id: UUID) -> None:
    """管理員被移除、離開或降級時作廢邀請連結（不提交），否則可以用先前留著的連結以管理員身分回來。"""
    await session.execute(update(Group).where(Group.id == group.id).values(
        invitation_digest=None, invitation_expires_at=None, invitation_role=None, invitation_viewer_hours=None,
    ).execution_options(synchronize_session=False))
    await invite_service.revoke_created_by(session, former_admin_id, group_id=group.id)


async def change_member_role(
    session: AsyncSession,
    user_id: UUID,
    group_id: UUID,
    target_user_id: UUID,
    role: str,
) -> GroupMemberRead:
    g = await _ensure_managed(session, user_id, group_id)
    if target_user_id == g.owner_id:
        raise HTTPException(status_code=409, detail="cannot change group owner role")
    target_user = await session.get(User, target_user_id)
    member = await groups_repository.get_member(session, group_id, target_user_id)
    if target_user is None or member is None:
        raise HTTPException(status_code=404, detail="member not found")
    if member.expires_at is not None and role != "viewer":
        raise HTTPException(409, "temporary viewer role cannot change")
    old_role = member.role
    if old_role == "admin" and role != "admin":
        await _void_invitations(session, g, target_user_id)
    updated = await groups_repository.set_member_role(
        session, group_id, target_user_id, role
    )
    if old_role != role:
        await audit_service.log(
            session,
            user_id=user_id,
            action="group.member_role_changed",
            resource_type="group",
            resource_id=str(group_id),
            meta={"username": target_user.username, "from": old_role, "to": role},
        )
        if target_user_id != user_id:
            await notifications_service.emit(
                session, user_id=target_user_id, type="group.role",
                title=f"你在「{g.name}」的角色改為{ROLE_NAMES[role]}",
                body="可以做什麼，請看家庭群組頁的說明。", link=f"/collaboration/groups/{group_id}",
            )
    return GroupMemberRead(
        user_id=target_user_id,
        username=target_user.username,
        joined_at=updated.joined_at, expires_at=updated.expires_at,
        role=updated.role,
    )


async def remove_member(
    session: AsyncSession, user_id: UUID, group_id: UUID, target_user_id: UUID
) -> None:
    g = await groups_repository.get_for_member(session, user_id, group_id)
    if g is None:
        raise HTTPException(status_code=404, detail="group not found")
    if target_user_id == g.owner_id:
        raise HTTPException(status_code=409, detail="cannot remove group owner")
    if user_id != target_user_id:
        # 移除他人需管理權（owner 或 admin）；自己可隨時離開
        if g.owner_id != user_id:
            row = await groups_repository.get_member(session, group_id, user_id)
            if row is None or row.role != "admin":
                raise HTTPException(status_code=403, detail="forbidden")
    target_user = await session.get(User, target_user_id)
    leaving = await groups_repository.get_member(session, group_id, target_user_id, include_expired=True)
    if leaving is not None and leaving.role == "admin":
        await _void_invitations(session, g, target_user_id)
    if not await groups_repository.remove_member(session, group_id, target_user_id):
        raise HTTPException(status_code=404, detail="member not found")
    await audit_service.log(
        session,
        user_id=user_id,
        action="group.member_removed",
        resource_type="group",
        resource_id=str(group_id),
        meta={
            "username": target_user.username if target_user else None,
            "self": user_id == target_user_id,
        },
    )


async def create_invitation(
    session: AsyncSession, user_id: UUID, group_id: UUID, role: str, viewer_hours: int | None = None,
) -> GroupInviteRead:
    """邀請連結。邀請制網站的管理員產生的連結，沒有帳號的人也能直接拿來建立帳號並加入；
    其他人（以及有檢視期限的）產生的只能讓已經有帳號的人加入。"""
    group = await _ensure_managed(session, user_id, group_id)
    creator = await session.get(User, user_id)
    if creator.is_admin and viewer_hours is None and get_settings().registration_mode == "invite":
        invite = await invite_service.create_invite(session, creator, InviteCreate(group_id=group_id, group_role=role))
        return GroupInviteRead(token=invite.token, expires_at=invite.expires_at, can_sign_up=True)
    token = token_urlsafe(32)
    expires = _utcnow() + timedelta(days=1)
    group.invitation_digest = sha256(token.encode()).hexdigest()
    group.invitation_expires_at = expires
    group.invitation_role = role
    group.invitation_viewer_hours = viewer_hours
    await session.commit()
    return GroupInviteRead(token=token, expires_at=expires)


async def preview_invitation(session: AsyncSession, token: str) -> GroupInvitePreview:
    """邀請內容（不需登入、不消耗邀請）；失效或不存在一律 404，與接受邀請相同。"""
    group = (await session.execute(select(Group).where(
        Group.invitation_digest == sha256(token.encode()).hexdigest(),
        Group.invitation_expires_at > _utcnow(),
    ))).scalar_one_or_none()
    signup = None
    if group is None:
        signup = await invite_service.find_usable(session, token)
        group = await session.get(Group, signup.group_id) if signup and signup.group_id else None
    if group is None:
        raise HTTPException(404, "invitation unavailable")
    owner = (await session.execute(select(User).where(User.id == group.owner_id))).scalar_one()
    expires = signup.expires_at if signup else group.invitation_expires_at
    return GroupInvitePreview(
        group_id=group.id,
        group_name=group.name,
        owner_username=owner.username,
        member_count=await groups_repository.member_count(session, group.id),
        role=(signup.group_role or "editor") if signup else group.invitation_role,
        viewer_hours=None if signup else group.invitation_viewer_hours,
        can_sign_up=signup is not None,
        # SQLite 讀回的時間不帶時區；一律以 UTC 回傳，前端才不會當成本地時間。
        expires_at=expires.replace(tzinfo=expires.tzinfo or timezone.utc),
    )


async def accept_invitation(
    session: AsyncSession, user_id: UUID, token: str,
) -> GroupSummary:
    criteria = (
        Group.invitation_digest == sha256(token.encode()).hexdigest(),
        Group.invitation_expires_at > _utcnow(),
    )
    invitation = (await session.execute(
        select(Group.id, Group.invitation_role, Group.invitation_viewer_hours).where(*criteria)
    )).one_or_none()
    signup = None
    if invitation is None:
        signup = await invite_service.find_usable(session, token)
        if signup is None or signup.group_id is None:
            raise HTTPException(404, "invitation unavailable")
        invitation = signup.group_id, signup.group_role or "editor", None
    group_id, role, viewer_hours = invitation
    if await groups_repository.get_member(session, group_id, user_id) is not None:
        raise HTTPException(409, "already a member")
    if signup is not None:
        signup_id = signup.id
        try:
            await invite_service.claim(session, signup_id)  # 還沒 commit：加入失敗時次數一起還原
        except invite_service.InviteInvalid:
            raise HTTPException(404, "invitation unavailable") from None
    elif await session.scalar(update(Group).where(*criteria).values(
        invitation_digest=None, invitation_expires_at=None, invitation_role=None, invitation_viewer_hours=None,
    ).returning(Group.id)) is None:
        raise HTTPException(404, "invitation unavailable")
    member = await groups_repository.get_member(session, group_id, user_id, include_expired=True)
    expires_at = _utcnow() + timedelta(hours=viewer_hours) if viewer_hours is not None else None
    if member is None:
        session.add(GroupMember(group_id=group_id, user_id=user_id, role=role, expires_at=expires_at))
    else:
        member.role = role
        member.expires_at = expires_at
        member.joined_at = _utcnow()
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(409, "already a member") from exc
    if signup is not None:
        await audit_service.log(
            session, user_id=user_id, action="invite.used", resource_type="invite", resource_id=str(signup_id),
            meta={"method": "existing_account", "group_id": str(group_id)},
        )
    group = await session.get(Group, group_id)
    return await _summary(session, group, user_id)


async def transfer_ownership(
    session: AsyncSession, user_id: UUID, group_id: UUID, target_id: UUID,
) -> GroupSummary:
    group = await _ensure_owned(session, user_id, group_id)
    if target_id == user_id:
        raise HTTPException(409, "already the owner")
    member = await groups_repository.get_member(session, group_id, target_id)
    if member is None:
        raise HTTPException(404, "member not found")
    if member.expires_at is not None:
        raise HTTPException(409, "cannot transfer to temporary viewer")
    try:
        transferred = await session.scalar(update(Group).where(
            Group.id == group_id, Group.owner_id == user_id,
        ).values(
            owner_id=target_id, invitation_digest=None,
            invitation_expires_at=None, invitation_role=None, invitation_viewer_hours=None,
        ).returning(Group.id))
        if transferred is None:
            raise HTTPException(409, "ownership changed")
        member.role = "editor"
        previous_owner = await groups_repository.get_member(session, group_id, user_id)
        if previous_owner is not None:
            previous_owner.role = "admin"
        # 上面清掉的是群組自己的連結；可以建立帳號的那一種記在 invites，一起失效。
        await session.execute(update(Invite).where(
            Invite.group_id == group_id, Invite.revoked_at.is_(None), Invite.use_count < Invite.max_uses,
        ).values(revoked_at=_utcnow()).execution_options(synchronize_session=False))
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(409, "new owner already has a household with this name") from exc
    await session.refresh(group)
    return await _summary(session, group, user_id)
