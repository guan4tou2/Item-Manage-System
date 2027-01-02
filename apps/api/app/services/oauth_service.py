"""Phase 54：外部登入的流程狀態與身分連結。

流程狀態（state、nonce、PKCE verifier、模式、邀請）不落資料庫，放在一個
10 分鐘、httpOnly、SameSite=Lax、簽章過的 cookie 裡，綁在發起流程的那個瀏覽器：
callback 必須同時帶著這個 cookie 與相符的 `state` 才會往下走。

身分規則：
- 已連結的 (provider, subject) → 登入那個帳號。
- 未連結 → 只有在「現在允許註冊」（邀請有效，或站台不需要邀請）時，先讓使用者
  補上帳號與 email 再建立；絕不用 email 去比對既有帳號。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from urllib.parse import unquote, urlsplit
from uuid import UUID

import jwt
from fastapi import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.password import UNUSABLE_PASSWORD, has_usable_password
from app.config import get_settings
from app.db.base import _utcnow
from app.models.oauth import Invite, UserIdentity
from app.models.user import User
from app.services import invite_service, oauth_providers
from app.services.oauth_providers import ProviderIdentity

FLOW_COOKIE = "ims_oauth_flow"
PENDING_COOKIE = "ims_oauth_pending"
#: 兩個 cookie 都只送到外部登入的端點。
COOKIE_PATH = "/api/auth/oauth"
FLOW_TTL = timedelta(minutes=10)
PENDING_TTL = timedelta(minutes=15)

FlowMode = Literal["login", "link"]


class IdentityInUse(Exception):
    """這個外部帳號已經連結到別的 IMS 帳號。"""


class ProviderAlreadyLinked(Exception):
    """這個 IMS 帳號已經連結了同一家的另一個外部帳號。"""


class LastLoginMethod(Exception):
    """移除後就沒有任何可用的登入方式。"""


class EmailTaken(Exception):
    pass


class UsernameTaken(Exception):
    pass


@dataclass(frozen=True)
class Flow:
    provider: str
    state: str
    nonce: str
    code_verifier: str
    mode: FlowMode
    next_path: str | None = None
    invite_id: UUID | None = None
    user_id: UUID | None = None
    token_version: int | None = None


@dataclass(frozen=True)
class Pending:
    provider: str
    subject: str
    display_name: str | None
    email: str | None
    invite_id: UUID | None


def _signing_key(purpose: str) -> bytes:
    """從 JWT secret 衍生各用途專用的金鑰；與 access／refresh token 的金鑰不同，
    所以這些 cookie 不可能被當成 session token，反之亦然。"""
    secret = get_settings().jwt_secret.encode("utf-8")
    return hmac.new(secret, f"ims-oauth-{purpose}-v1".encode(), hashlib.sha256).digest()


def _encode(purpose: str, claims: dict[str, Any], ttl: timedelta) -> str:
    now = datetime.now(UTC)
    payload = {**claims, "typ": purpose, "iat": int(now.timestamp()),
               "exp": int((now + ttl).timestamp())}
    return jwt.encode(payload, _signing_key(purpose), algorithm="HS256")


def _decode(purpose: str, token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    try:
        payload = jwt.decode(
            token, _signing_key(purpose), algorithms=["HS256"], options={"require": ["exp"]}
        )
    except jwt.PyJWTError:
        return None
    return payload if payload.get("typ") == purpose else None


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(value) if isinstance(value, str) else None
    except ValueError:
        return None


def safe_next_path(value: str | None) -> str | None:
    """只接受站內相對路徑（`/` 開頭、不是 `//`、沒有反斜線或控制字元）。"""
    if not value or len(value) > 512:
        return None
    if not value.startswith("/") or value.startswith("//"):
        return None
    if "\\" in value or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value):
        return None
    parsed = urlsplit(value)
    if parsed.scheme or parsed.netloc:
        return None
    # 瀏覽器會把 `/.`、`/%2e` 這些片段收掉：`/%2e//evil.example` 會變成 `//evil.example`，也就是別的網站。
    segments = unquote(parsed.path).split("/")
    if "//" in unquote(parsed.path) or "." in segments or ".." in segments:
        return None
    return value


def new_flow(
    provider: str,
    *,
    mode: FlowMode,
    next_path: str | None = None,
    invite_id: UUID | None = None,
    user: User | None = None,
) -> Flow:
    return Flow(
        provider=provider,
        state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32),
        # RFC 7636：43–128 個 unreserved 字元；token_urlsafe(64) 是 86 個。
        code_verifier=secrets.token_urlsafe(64),
        mode=mode,
        next_path=safe_next_path(next_path),
        invite_id=invite_id,
        user_id=user.id if user is not None else None,
        token_version=user.token_version if user is not None else None,
    )


def code_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def encode_flow(flow: Flow) -> str:
    return _encode("flow", {
        "p": flow.provider, "st": flow.state, "n": flow.nonce, "cv": flow.code_verifier,
        "m": flow.mode, "nx": flow.next_path,
        "inv": str(flow.invite_id) if flow.invite_id else None,
        "uid": str(flow.user_id) if flow.user_id else None,
        "ver": flow.token_version,
    }, FLOW_TTL)


def decode_flow(token: str | None) -> Flow | None:
    payload = _decode("flow", token)
    if payload is None:
        return None
    fields = (payload.get("p"), payload.get("st"), payload.get("n"), payload.get("cv"))
    if not all(isinstance(field, str) and field for field in fields):
        return None
    mode = payload.get("m")
    if mode not in ("login", "link"):
        return None
    version = payload.get("ver")
    return Flow(
        provider=fields[0], state=fields[1], nonce=fields[2], code_verifier=fields[3],
        mode=mode,
        next_path=safe_next_path(payload.get("nx")),
        invite_id=_uuid(payload.get("inv")),
        user_id=_uuid(payload.get("uid")),
        token_version=version if isinstance(version, int) and not isinstance(version, bool) else None,
    )


def encode_pending(identity: ProviderIdentity, invite_id: UUID | None) -> str:
    return _encode("pending", {
        "p": identity.provider, "ps": identity.subject, "nm": identity.display_name,
        "em": identity.email, "inv": str(invite_id) if invite_id else None,
    }, PENDING_TTL)


def decode_pending(token: str | None) -> Pending | None:
    payload = _decode("pending", token)
    if payload is None:
        return None
    provider, subject = payload.get("p"), payload.get("ps")
    if provider not in oauth_providers.PROVIDERS or not isinstance(subject, str) or not subject:
        return None
    name, email = payload.get("nm"), payload.get("em")
    return Pending(
        provider=provider, subject=subject,
        display_name=name if isinstance(name, str) else None,
        email=email if isinstance(email, str) else None,
        invite_id=_uuid(payload.get("inv")),
    )


def _set_cookie(response: Response, name: str, value: str, ttl: timedelta) -> None:
    response.set_cookie(
        key=name, value=value, max_age=int(ttl.total_seconds()), httponly=True,
        secure=get_settings().environment != "dev", samesite="lax", path=COOKIE_PATH,
    )


def set_flow_cookie(response: Response, flow: Flow) -> None:
    _set_cookie(response, FLOW_COOKIE, encode_flow(flow), FLOW_TTL)


def set_pending_cookie(
    response: Response, identity: ProviderIdentity, invite_id: UUID | None
) -> None:
    _set_cookie(response, PENDING_COOKIE, encode_pending(identity, invite_id), PENDING_TTL)


def clear_cookie(response: Response, name: str) -> None:
    response.delete_cookie(name, path=COOKIE_PATH)


async def find_identity(
    session: AsyncSession, provider: str, subject: str
) -> UserIdentity | None:
    stmt = select(UserIdentity).where(
        UserIdentity.provider == provider, UserIdentity.subject == subject
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def list_identities(session: AsyncSession, user_id: UUID) -> list[UserIdentity]:
    stmt = (
        select(UserIdentity)
        .where(UserIdentity.user_id == user_id)
        .order_by(UserIdentity.created_at)
    )
    return list((await session.execute(stmt)).scalars().all())


async def line_user_id(session: AsyncSession, user_id: UUID) -> str | None:
    """使用者連結的 LINE userId（給 Messaging API 推播用；沒有連結 → None）。

    LINE Login 與 Messaging API channel 在同一個 provider 底下時，兩邊的
    userId 相同，可以直接拿來 push。
    """
    return await session.scalar(
        select(UserIdentity.subject).where(
            UserIdentity.user_id == user_id, UserIdentity.provider == "line"
        )
    )


async def user_id_for_line(session: AsyncSession, line_uid: str) -> UUID | None:
    """LINE userId → IMS 使用者（群組指令要辨識發話者時用）。"""
    return await session.scalar(
        select(UserIdentity.user_id).where(
            UserIdentity.provider == "line", UserIdentity.subject == line_uid
        )
    )


async def touch_login(
    session: AsyncSession, identity: UserIdentity, claims: ProviderIdentity
) -> None:
    identity.last_login_at = _utcnow()
    if claims.display_name:
        identity.display_name = claims.display_name
    if claims.email:
        identity.email = claims.email
    await session.commit()


async def link(session: AsyncSession, user: User, claims: ProviderIdentity) -> bool:
    """把外部身分連到已登入的帳號。已經連的是同一個 → False（不重複建立）。"""
    existing = await find_identity(session, claims.provider, claims.subject)
    if existing is not None:
        if existing.user_id == user.id:
            return False
        raise IdentityInUse()
    mine = await session.scalar(
        select(UserIdentity.id).where(
            UserIdentity.user_id == user.id, UserIdentity.provider == claims.provider
        )
    )
    if mine is not None:
        raise ProviderAlreadyLinked()
    session.add(UserIdentity(
        user_id=user.id, provider=claims.provider, subject=claims.subject,
        display_name=claims.display_name, email=claims.email,
    ))
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise IdentityInUse() from None
    return True


async def unlink(session: AsyncSession, user: User, provider: str) -> bool:
    """移除連結；會讓帳號沒有任何可用登入方式時拒絕。找不到 → False。"""
    # 鎖住使用者列：同時解除兩個連結的請求不會都通過「還有別的方式」的檢查。
    locked = await session.scalar(
        select(User).where(User.id == user.id).with_for_update()
    )
    identities = await list_identities(session, user.id)
    target = next((row for row in identities if row.provider == provider), None)
    if locked is None or target is None:
        await session.rollback()
        return False
    enabled = set(oauth_providers.enabled_providers())
    other_usable = any(
        row.provider != provider and row.provider in enabled for row in identities
    )
    if not has_usable_password(locked.password_hash) and not other_usable:
        await session.rollback()
        raise LastLoginMethod()
    await session.delete(target)
    await session.commit()
    return True


async def create_account(
    session: AsyncSession,
    pending: Pending,
    *,
    email: str,
    username: str,
) -> tuple[User, Invite | None]:
    """以外部身分建立帳號（沒有可用密碼），帳號、身分與邀請次數在同一個交易。

    失敗時整個 rollback：不會留下沒有登入方式的帳號，也不會白扣邀請次數。
    """
    await invite_service.lock_registration(session)
    if await find_identity(session, pending.provider, pending.subject) is not None:
        raise IdentityInUse()
    requires_invite = await invite_service.registration_requires_invite(session)
    bootstrap = (
        get_settings().registration_mode == "invite"
        and not await invite_service.has_any_user(session)
    )
    invite: Invite | None = None
    try:
        if pending.invite_id is not None:
            invite = await invite_service.claim(session, pending.invite_id)
        elif requires_invite:
            raise invite_service.InviteInvalid()
        if await session.scalar(select(User.id).where(User.email == email)) is not None:
            raise EmailTaken()
        if await session.scalar(select(User.id).where(User.username == username)) is not None:
            raise UsernameTaken()
        user = User(
            email=email, username=username, password_hash=UNUSABLE_PASSWORD,
            is_admin=bootstrap,
        )
        session.add(user)
        await session.flush()
        session.add(UserIdentity(
            user_id=user.id, provider=pending.provider, subject=pending.subject,
            display_name=pending.display_name, email=pending.email,
            last_login_at=_utcnow(),
        ))
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise IdentityInUse() from None
    except Exception:
        await session.rollback()
        raise
    await session.refresh(user)
    return user, invite
