from __future__ import annotations

import hashlib
import re
import secrets
from datetime import timedelta
from urllib.parse import urlsplit
from uuid import UUID

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.auth.password import hash_password
from app.config import get_settings
from app.db.base import _utcnow
from app.models.external_channels import WebPushSubscription
from app.models.favorite_audit_token import ApiToken
from app.models.user import User
from app.services.external_notifications import deliver_email

TOKEN_LIFETIME = timedelta(minutes=30)
REQUEST_COOLDOWN = timedelta(minutes=2)


def recovery_url() -> str | None:
    settings = get_settings()
    if not (settings.smtp_host and settings.smtp_from):
        return None
    try:
        url = urlsplit(settings.public_web_url)
    except ValueError:
        return None
    if not url.hostname or url.username or url.password or url.query or url.fragment:
        return None
    local_http = (
        settings.environment == "dev"
        and url.scheme == "http"
        and url.hostname in {"localhost", "127.0.0.1", "::1"}
    )
    if url.scheme != "https" and not local_http:
        return None
    return f"{settings.public_web_url.rstrip('/')}/reset-password"


async def issue_token(session: AsyncSession, email: str) -> str | None:
    now = _utcnow()
    token = secrets.token_urlsafe(32)
    issued = await session.scalar(
        update(User)
        .where(
            User.email == email,
            User.is_active.is_(True),
            or_(
                User.password_reset_expires_at.is_(None),
                User.password_reset_expires_at <= now + TOKEN_LIFETIME - REQUEST_COOLDOWN,
            ),
        )
        .values(
            password_reset_digest=hashlib.sha256(token.encode()).hexdigest(),
            password_reset_expires_at=now + TOKEN_LIFETIME,
            updated_at=User.updated_at,
        )
        .returning(User.id)
    )
    await session.commit()
    return token if issued is not None else None


async def send_reset_link(email: str, url: str, token: str | None) -> None:
    if token is None:
        return
    await deliver_email(
        email,
        "IMS 密碼重設 | Reset your password",
        f"請使用此連結在 30 分鐘內重設密碼。若您未提出申請，請忽略此信。\n\n"
        f"{url}#token={token}\n\n"
        "Use this link within 30 minutes to reset your password. "
        "If you did not make this request, ignore this email.",
    )


async def send_reset_confirmation(email: str) -> None:
    await deliver_email(
        email,
        "IMS 密碼已重設 | Your password was reset",
        "您的 IMS 密碼已重設。若您未進行此操作，請聯絡站台管理者。\n\n"
        "Your IMS password was reset. If you did not make this change, contact your site administrator.",
    )


async def send_email_changed(previous_email: str) -> None:
    await deliver_email(
        previous_email,
        "IMS 帳號的電子郵件已變更 | Your email address was changed",
        "您的 IMS 帳號已改用另一個電子郵件，這個信箱不會再收到通知或密碼重設信。"
        "若您未進行此操作，請立刻聯絡站台管理者。\n\n"
        "Your IMS account now uses a different email address. This address will no longer receive "
        "notifications or password reset links. If you did not make this change, contact your site administrator now.",
    )


async def reset_password(
    session: AsyncSession, token: str, password: str
) -> tuple[UUID, str, str] | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        return None
    digest = hashlib.sha256(token.encode()).hexdigest()
    criteria = (User.password_reset_digest == digest, User.is_active.is_(True))
    exists = await session.scalar(
        select(User.id).where(*criteria, User.password_reset_expires_at > _utcnow())
    )
    if exists is None:
        return None
    password_hash = await run_in_threadpool(hash_password, password)
    reset = (
        await session.execute(
            update(User)
            .where(*criteria, User.password_reset_expires_at > _utcnow())
            .values(
                password_hash=password_hash,
                token_version=User.token_version + 1,
                password_reset_digest=None,
                password_reset_expires_at=None,
            )
            .returning(User.id, User.email, User.username)
        )
    ).first()
    if reset:
        # 重設密碼是把帳號拿回來的最後手段：別人留下的權杖與推播裝置一起清掉。
        await session.execute(delete(ApiToken).where(ApiToken.user_id == reset.id))
        await session.execute(delete(WebPushSubscription).where(WebPushSubscription.user_id == reset.id))
    await session.commit()
    return (reset.id, reset.email, reset.username) if reset else None
