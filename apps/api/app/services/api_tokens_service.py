from __future__ import annotations

import hashlib
import secrets
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import _utcnow
from app.models.favorite_audit_token import ApiToken
from app.models.user import User
from app.schemas.api_token import ApiTokenCreate, ApiTokenCreated, ApiTokenRead
from app.services import audit_service


TOKEN_PREFIX = "ims_pat_"
#: AI 助理的權杖：前綴不同，一般 API 不會把它當成個人存取權杖
ASSISTANT_PREFIX = "ims_ai_"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def list_tokens(session: AsyncSession, user_id: UUID) -> list[ApiTokenRead]:
    """已經因為改密碼或登出所有裝置而失效的 AI 助理連接不列出來。"""
    version = select(User.token_version).where(User.id == user_id).scalar_subquery()
    stmt = select(ApiToken).where(
        ApiToken.user_id == user_id, or_(ApiToken.access == "full", ApiToken.session_version == version),
    ).order_by(ApiToken.created_at.desc())
    rows = (await session.execute(stmt)).scalars().all()
    return [ApiTokenRead.model_validate(r) for r in rows]


async def create_token(
    session: AsyncSession, user_id: UUID, body: ApiTokenCreate
) -> ApiTokenCreated:
    prefix = TOKEN_PREFIX if body.access == "full" else ASSISTANT_PREFIX
    raw = prefix + secrets.token_urlsafe(32)
    t = ApiToken(user_id=user_id, name=body.name, token_hash=_hash(raw), access=body.access)
    if body.access != "full":
        t.session_version = await session.scalar(select(User.token_version).where(User.id == user_id))
    session.add(t)
    await session.commit()
    await session.refresh(t)
    await audit_service.log(
        session,
        user_id=user_id,
        action="token.created",
        resource_type="api_token",
        resource_id=str(t.id),
        meta={"name": t.name, "access": t.access},
    )
    return ApiTokenCreated(
        id=t.id, name=t.name, access=t.access, last_used_at=t.last_used_at,
        created_at=t.created_at, token=raw,
    )


async def delete_token(
    session: AsyncSession, user_id: UUID, token_id: UUID
) -> None:
    stmt = select(ApiToken).where(
        ApiToken.id == token_id, ApiToken.user_id == user_id
    )
    token = (await session.execute(stmt)).scalar_one_or_none()
    if token is None:
        raise HTTPException(status_code=404, detail="token not found")
    name = token.name
    await session.delete(token)
    await session.commit()
    await audit_service.log(
        session,
        user_id=user_id,
        action="token.deleted",
        resource_type="api_token",
        resource_id=str(token_id),
        meta={"name": name},
    )


async def resolve_user_by_token(
    session: AsyncSession, raw_token: str
) -> User | None:
    """Look up a user by a raw PAT string. Updates last_used_at on success."""
    found = await _resolve(session, raw_token, TOKEN_PREFIX, ("full",))
    return found[0] if found else None


async def resolve_assistant_token(
    session: AsyncSession, raw_token: str
) -> tuple[User, ApiToken] | None:
    """AI 助理的權杖；個人存取權杖不能拿來連接助理，反過來也不行。"""
    return await _resolve(session, raw_token, ASSISTANT_PREFIX, ("assistant_read", "assistant_write"))


async def _resolve(
    session: AsyncSession, raw_token: str, prefix: str, access: tuple[str, ...]
) -> tuple[User, ApiToken] | None:
    if not raw_token.startswith(prefix):
        return None
    stmt = select(ApiToken).where(ApiToken.token_hash == _hash(raw_token), ApiToken.access.in_(access))
    token_row = (await session.execute(stmt)).scalar_one_or_none()
    if token_row is None:
        return None
    user = await session.get(User, token_row.user_id)
    if user is None or not user.is_active:
        return None
    if token_row.access != "full" and token_row.session_version != user.token_version:
        return None
    token_row.last_used_at = _utcnow()
    await session.commit()
    return user, token_row
