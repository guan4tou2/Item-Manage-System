"""Phase 54：註冊邀請。

- token 只在建立當下回傳一次；資料庫只有 SHA-256（同 PAT／清單分享）。
- 使用邀請是一個條件式 UPDATE（未撤銷、未過期、尚有次數），不會超用。
- `claim` 不 commit：呼叫端在同一個交易裡建立帳號，失敗就 rollback，
  邀請次數不會被白白消耗。
"""
from __future__ import annotations

import hashlib
import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import _utcnow
from app.models.group import Group, GroupMember
from app.models.oauth import Invite
from app.models.user import User
from app.repositories import groups_repository
from app.schemas.invite import InviteCreate, InviteCreated, InviteRead
from app.services import audit_service

_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{43}")
PREFIX_LENGTH = 6


class InviteInvalid(Exception):
    """邀請不存在、已撤銷、已過期或次數用完（對外不區分原因）。"""


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _status(invite: Invite, now: datetime) -> str:
    if invite.revoked_at is not None:
        return "revoked"
    if invite.use_count >= invite.max_uses:
        return "used_up"
    if _as_utc(invite.expires_at) <= now:
        return "expired"
    return "active"


def _usable(now: datetime) -> tuple:
    return (
        Invite.revoked_at.is_(None),
        Invite.expires_at > now,
        Invite.use_count < Invite.max_uses,
    )


async def registration_requires_invite(session: AsyncSession) -> bool:
    """invite 模式且已經有帳號 → 需要邀請；空資料庫的第一個帳號例外（bootstrap）。"""
    if get_settings().registration_mode != "invite":
        return False
    return await has_any_user(session)


#: 註冊序列化用的 advisory lock 鍵（任意固定值，僅此處使用）
_REGISTRATION_LOCK_KEY = 0x494D5352_45474953  # "IMSREGIS"


async def lock_registration(session: AsyncSession) -> None:
    """序列化「檢查是否已有帳號 → 建立帳號」這段，直到本交易結束。

    沒有這把鎖時，兩個同時送到空資料庫的註冊都會看到「還沒有帳號」，都略過邀請、
    都成為管理員。PostgreSQL 用交易級 advisory lock；SQLite（測試）單一連線，不需要。
    呼叫後到帳號寫入 commit 之前不可以先 commit，否則鎖會提早釋放。
    """
    if session.get_bind().dialect.name != "postgresql":
        return
    await session.execute(select(func.pg_advisory_xact_lock(_REGISTRATION_LOCK_KEY)))


async def has_any_user(session: AsyncSession) -> bool:
    return (await session.execute(select(User.id).limit(1))).first() is not None


async def _read(session: AsyncSession, invite: Invite, now: datetime) -> InviteRead:
    group_name = None
    if invite.group_id is not None:
        group_name = await session.scalar(select(Group.name).where(Group.id == invite.group_id))
    created_by_username = None
    if invite.created_by is not None:
        created_by_username = await session.scalar(
            select(User.username).where(User.id == invite.created_by)
        )
    return InviteRead(
        id=invite.id,
        token_prefix=invite.token_prefix,
        note=invite.note,
        status=_status(invite, now),
        expires_at=_as_utc(invite.expires_at),
        max_uses=invite.max_uses,
        use_count=invite.use_count,
        group_id=invite.group_id,
        group_name=group_name,
        group_role=invite.group_role if invite.group_id is not None else None,
        created_by_username=created_by_username,
        created_at=_as_utc(invite.created_at),
        last_used_at=_as_utc(invite.last_used_at) if invite.last_used_at else None,
        revoked_at=_as_utc(invite.revoked_at) if invite.revoked_at else None,
    )


async def describe(session: AsyncSession, invite: Invite) -> InviteRead:
    return await _read(session, invite, _utcnow())


async def create_invite(
    session: AsyncSession, admin: User, body: InviteCreate
) -> InviteCreated:
    group_role = None
    if body.group_id is not None:
        # 只能邀進自己管得到的群組（擁有者或群組 admin）；看不到的一律 404。
        group = await groups_repository.get_owned(session, admin.id, body.group_id)
        if group is None:
            member = await groups_repository.get_member(session, body.group_id, admin.id)
            if member is None or member.role != "admin":
                raise HTTPException(status_code=404, detail="group not found")
        group_role = body.group_role
    now = _utcnow()
    token = secrets.token_urlsafe(32)
    invite = Invite(
        token_hash=hash_token(token),
        token_prefix=token[:PREFIX_LENGTH],
        note=(body.note or "").strip() or None,
        created_by=admin.id,
        group_id=body.group_id,
        group_role=group_role,
        expires_at=now + timedelta(days=body.expires_in_days),
        max_uses=body.max_uses,
    )
    session.add(invite)
    await session.commit()
    await session.refresh(invite)
    read = await _read(session, invite, now)
    # 稽核只記辨識前綴與設定，不記 token。
    await audit_service.log(
        session,
        user_id=admin.id,
        action="invite.created",
        resource_type="invite",
        resource_id=str(invite.id),
        meta={
            "prefix": read.token_prefix,
            "max_uses": read.max_uses,
            "expires_at": read.expires_at.isoformat(),
            "group_id": str(read.group_id) if read.group_id else None,
            "group_role": read.group_role,
        },
    )
    return InviteCreated(**read.model_dump(), token=token)


async def list_invites(session: AsyncSession) -> list[InviteRead]:
    now = _utcnow()
    rows = (
        await session.execute(select(Invite).order_by(Invite.created_at.desc()).limit(200))
    ).scalars().all()
    return [await _read(session, row, now) for row in rows]


async def revoke_created_by(session: AsyncSession, user_id: UUID, *, group_id: UUID | None = None) -> None:
    """作廢這個人建立、還能用的邀請（不提交）。失去管理權之後，先前留著的連結不能再帶人進來。"""
    stmt = update(Invite).where(
        Invite.created_by == user_id, Invite.revoked_at.is_(None), Invite.use_count < Invite.max_uses,
    )
    if group_id is not None:
        stmt = stmt.where(Invite.group_id == group_id)
    await session.execute(stmt.values(revoked_at=_utcnow()).execution_options(synchronize_session=False))


async def revoke_invite(session: AsyncSession, admin: User, invite_id: UUID) -> None:
    invite = await session.get(Invite, invite_id)
    if invite is None:
        raise HTTPException(status_code=404, detail="invite not found")
    if invite.revoked_at is None:
        invite.revoked_at = _utcnow()
        await session.commit()
        await audit_service.log(
            session,
            user_id=admin.id,
            action="invite.revoked",
            resource_type="invite",
            resource_id=str(invite_id),
            meta={"prefix": invite.token_prefix},
        )


async def find_usable(session: AsyncSession, token: str | None) -> Invite | None:
    """以 token 查可用的邀請；格式不合就不查資料庫。不消耗次數。"""
    if not token or not _TOKEN_RE.fullmatch(token):
        return None
    stmt = select(Invite).where(Invite.token_hash == hash_token(token), *_usable(_utcnow()))
    return (await session.execute(stmt)).scalar_one_or_none()


async def get_usable_by_id(session: AsyncSession, invite_id: UUID) -> Invite | None:
    stmt = select(Invite).where(Invite.id == invite_id, *_usable(_utcnow()))
    return (await session.execute(stmt)).scalar_one_or_none()


async def claim(session: AsyncSession, invite_id: UUID) -> Invite:
    """消耗一次使用次數（不 commit）。條件不成立 → `InviteInvalid`。"""
    now = _utcnow()
    claimed = await session.scalar(
        update(Invite)
        .where(Invite.id == invite_id, *_usable(now))
        .values(use_count=Invite.use_count + 1, last_used_at=now)
        .returning(Invite.id)
        .execution_options(synchronize_session=False)
    )
    if claimed is None:
        raise InviteInvalid()
    invite = await session.get(Invite, invite_id)
    if invite is None:  # pragma: no cover — 剛更新過的列不會消失
        raise InviteInvalid()
    return invite


async def after_registration(
    session: AsyncSession, invite: Invite, user: User, *, method: str
) -> None:
    """帳號建立後：加入邀請指定的群組並寫稽核。群組已被刪除就略過。"""
    invite_id, prefix = invite.id, invite.token_prefix
    group_id, role = invite.group_id, invite.group_role or "editor"
    joined = False
    if group_id is not None and await session.get(Group, group_id) is not None:
        session.add(GroupMember(group_id=group_id, user_id=user.id, role=role))
        try:
            await session.commit()
            joined = True
        except IntegrityError:
            await session.rollback()
    await audit_service.log(
        session,
        user_id=user.id,
        action="invite.used",
        resource_type="invite",
        resource_id=str(invite_id),
        meta={
            "prefix": prefix,
            "method": method,
            "group_id": str(group_id) if joined else None,
        },
    )
