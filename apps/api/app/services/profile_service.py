from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified, set_committed_value
from starlette.concurrency import run_in_threadpool

from app.auth.password import hash_password, verify_password
from app.models.external_channels import WebPushSubscription
from app.models.user import User
from app.schemas.user import PasswordChange, UserProfileUpdate
from app.services import audit_service


async def update_profile(
    session: AsyncSession, user: User, body: UserProfileUpdate
) -> User:
    fields = body.model_dump(exclude_unset=True, exclude_none=True, exclude={"current_password"})
    if "email" in fields and fields["email"] != user.email:
        existing = (await session.execute(
            select(User).where(User.email == fields["email"], User.id != user.id)
        )).scalar_one_or_none()
        if existing is not None:
            raise HTTPException(status_code=409, detail="email already taken")
        user.password_reset_digest = None
        user.password_reset_expires_at = None
        # Clear links even if a request concurrently populated previously-null fields.
        flag_modified(user, "password_reset_digest")
        flag_modified(user, "password_reset_expires_at")
    if "username" in fields and fields["username"] != user.username:
        existing = (await session.execute(
            select(User).where(User.username == fields["username"], User.id != user.id)
        )).scalar_one_or_none()
        if existing is not None:
            raise HTTPException(status_code=409, detail="username already taken")
    for k, v in fields.items():
        setattr(user, k, v)
    await session.commit()
    await session.refresh(user)
    return user


async def change_password(
    session: AsyncSession, user: User, body: PasswordChange
) -> None:
    if not await run_in_threadpool(verify_password, body.current_password, user.password_hash):
        raise HTTPException(status_code=422, detail="current_password incorrect")
    password_hash = await run_in_threadpool(hash_password, body.new_password)
    version = await session.scalar(
        update(User)
        .where(
            User.id == user.id,
            User.password_hash == user.password_hash,
            User.token_version == user.token_version,
        )
        .values(
            password_hash=password_hash,
            token_version=User.token_version + 1,
            password_reset_digest=None,
            password_reset_expires_at=None,
        )
        .returning(User.token_version)
        .execution_options(synchronize_session=False)
    )
    if version is None:
        raise HTTPException(status_code=409, detail="password or session changed")
    # 其他裝置都登出了，推播也一起停；目前這台由網頁在改完密碼後重新登記。
    await session.execute(delete(WebPushSubscription).where(WebPushSubscription.user_id == user.id))
    await session.commit()
    set_committed_value(user, "token_version", version)
    # 只記「發生了變更」，不記任何密碼欄位（明文／雜湊皆不可）
    await audit_service.log(
        session,
        user_id=user.id,
        action="user.password_changed",
        resource_type="user",
        resource_id=str(user.id),
    )


async def count_admins(session: AsyncSession) -> int:
    return int((await session.execute(
        select(func.count(User.id)).where(User.is_admin.is_(True))
    )).scalar_one())


async def bootstrap_admin_if_none(
    session: AsyncSession, user: User
) -> User:
    if await count_admins(session) > 0:
        raise HTTPException(status_code=409, detail="admin already exists")
    user.is_admin = True
    await session.commit()
    await session.refresh(user)
    return user
