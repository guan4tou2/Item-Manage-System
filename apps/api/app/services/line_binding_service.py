"""LINE 綁定：綁定碼、個人連結與群組連結（Phase 55）。

綁定碼：8 碼（32 字元字母表，去除易混淆的 0/O/1/I）、10 分鐘有效、單次使用，
資料庫只存 SHA-256 摘要。碼由已登入的 IMS 使用者在網頁產生，再由 LINE 端傳給
bot，藉此證明「這個 LINE 帳號／群組」與「這個 IMS 帳號／家庭群組」屬於同一方。

`link_line_user` 是對外的整合點：LINE Login（Phase 54）取得 userId 後可直接呼叫。
注意 LINE Login 與 Messaging API 的 userId 只有在兩個 channel 屬於同一個
provider 時才相同。
"""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta
from hashlib import sha256
from unicodedata import normalize
from uuid import UUID

from sqlalchemy import delete, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.base import _utcnow
from app.models.external_channels import LineUserLink
from app.models.line_bot import LineBindingCode, LineGroupLink
from app.models.user import User
from app.services import audit_service, household_service

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8
CODE_TTL = timedelta(minutes=10)


def normalize_code(raw: str) -> str:
    """去除空白與連字號、全形轉半形、轉大寫；格式不符回傳空字串。"""
    value = normalize("NFKC", raw or "").upper()
    value = "".join(ch for ch in value if ch not in " -\u3000\t")
    if len(value) != CODE_LENGTH or any(ch not in CODE_ALPHABET for ch in value):
        return ""
    return value


def format_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def _digest(code: str) -> str:
    return sha256(code.encode()).hexdigest()


async def _issue(
    session: AsyncSession, *, kind: str, user_id: UUID, group_id: UUID | None
) -> tuple[str, datetime]:
    now = _utcnow()
    scope = (
        LineBindingCode.group_id == group_id
        if group_id is not None
        else LineBindingCode.user_id == user_id
    )
    # 同一對象只保留最新一組碼；順手清掉過期一天以上的殘留。
    await session.execute(
        delete(LineBindingCode).where(
            or_(
                (LineBindingCode.kind == kind) & scope,
                LineBindingCode.expires_at < now - timedelta(days=1),
            )
        )
    )
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
    expires = now + CODE_TTL
    session.add(
        LineBindingCode(
            code_digest=_digest(code), kind=kind, user_id=user_id, group_id=group_id,
            expires_at=expires,
        )
    )
    await session.commit()
    return format_code(code), expires


async def issue_user_code(session: AsyncSession, user_id: UUID) -> tuple[str, datetime]:
    return await _issue(session, kind="user", user_id=user_id, group_id=None)


async def issue_group_code(
    session: AsyncSession, user_id: UUID, group_id: UUID
) -> tuple[str, datetime]:
    return await _issue(session, kind="group", user_id=user_id, group_id=group_id)


def _usable(code: str):
    return (
        LineBindingCode.code_digest == _digest(code),
        LineBindingCode.used_at.is_(None),
        LineBindingCode.expires_at > _utcnow(),
    )


async def peek_code(session: AsyncSession, raw: str) -> LineBindingCode | None:
    """查詢仍可使用的綁定碼（不消耗）。"""
    code = normalize_code(raw)
    if not code:
        return None
    return await session.scalar(select(LineBindingCode).where(*_usable(code)))


async def consume_code(session: AsyncSession, raw: str) -> bool:
    """原子消耗：同一組碼並發送達時只有一方成功。呼叫端負責 commit。"""
    code = normalize_code(raw)
    if not code:
        return False
    consumed = await session.scalar(
        update(LineBindingCode)
        .where(*_usable(code))
        .values(used_at=_utcnow())
        .returning(LineBindingCode.id)
        # 不在 Python 端重算條件：SQLite 讀回的時間不帶時區，與 aware 時間比較會出錯。
        .execution_options(synchronize_session=False)
    )
    return consumed is not None


async def link_line_user(
    session: AsyncSession, *, user_id: UUID, line_user_id: str, verified: bool = True
) -> LineUserLink:
    """把 LINE userId 連到 IMS 帳號（每個帳號一筆，upsert）。

    `verified=True` 代表呼叫端已證明使用者持有該 LINE 帳號（綁定碼、LINE Login）：
    會寫入 `verified_at`，並移除其他帳號上同一個 LINE userId 的連結——一個 LINE
    帳號只對應一個 IMS 帳號，群組指令才能唯一辨識傳送者。`verified=False` 供手動
    貼上 ID 的舊流程使用：不動他人連結，ID 變更時清除 `verified_at`。
    """
    if verified:
        await session.execute(
            delete(LineUserLink).where(
                LineUserLink.line_user_id == line_user_id, LineUserLink.user_id != user_id
            )
        )
    link = await session.scalar(select(LineUserLink).where(LineUserLink.user_id == user_id))
    if link is None:
        link = LineUserLink(user_id=user_id, line_user_id=line_user_id)
        session.add(link)
    elif link.line_user_id != line_user_id:
        link.line_user_id = line_user_id
        link.verified_at = None
    if verified:
        link.verified_at = _utcnow()
    try:
        await session.commit()
    except IntegrityError:
        # 並發建立同一帳號的連結：以既有列為準再寫一次。
        await session.rollback()
        link = await session.scalar(select(LineUserLink).where(LineUserLink.user_id == user_id))
        if link is None:
            raise
        link.line_user_id = line_user_id
        link.verified_at = _utcnow() if verified else None
        await session.commit()
    return link


async def link_from_line_login(session: AsyncSession, *, user_id: UUID, line_user_id: str) -> bool:
    """用 LINE 登入（ID token 已驗證）後，順便建立 LINE 通知連結。回傳是否有寫入。

    只有 LINE Login 與 Messaging API 兩個 channel 在同一個 Provider 底下時，兩邊的
    userId 才相同。伺服器無法確認這一點，所以：
    - 沒設定 Messaging API 時不做事；
    - 帳號已經有驗證過的連結（綁定碼）時不覆寫——若兩個 channel 其實分屬不同
      Provider，覆寫會把原本可用的連結換成推播不到的 ID。
    """
    settings = get_settings()
    if not (settings.line_channel_secret or settings.line_channel_access_token):
        return False
    existing = await session.scalar(select(LineUserLink).where(LineUserLink.user_id == user_id))
    if existing is not None and existing.verified_at is not None:
        return False
    await link_line_user(session, user_id=user_id, line_user_id=line_user_id, verified=True)
    return True


async def verified_user(session: AsyncSession, line_user_id: str | None) -> User | None:
    """LINE userId → 已驗證連結的啟用中 IMS 帳號。"""
    if not line_user_id:
        return None
    return await session.scalar(
        select(User)
        .join(LineUserLink, LineUserLink.user_id == User.id)
        .where(
            LineUserLink.line_user_id == line_user_id,
            LineUserLink.verified_at.is_not(None),
            User.is_active.is_(True),
        )
        .order_by(LineUserLink.verified_at.desc())
        .limit(1)
    )


async def is_member(session: AsyncSession, group_id: UUID, user_id: UUID) -> bool:
    """擁有者或有效（未過期）成員。"""
    return group_id in await household_service.group_ids(session, user_id)


async def group_link(
    session: AsyncSession, *, group_id: UUID | None = None, line_group_id: str | None = None
) -> LineGroupLink | None:
    if group_id is not None:
        return await session.scalar(select(LineGroupLink).where(LineGroupLink.group_id == group_id))
    if line_group_id:
        return await session.scalar(
            select(LineGroupLink).where(LineGroupLink.line_group_id == line_group_id)
        )
    return None


async def bind_group(
    session: AsyncSession,
    *,
    group_id: UUID,
    line_group_id: str,
    bound_by: UUID,
    line_group_name: str | None = None,
) -> LineGroupLink:
    """綁定 LINE 群組與家庭群組；任一方既有的綁定會被取代（兩邊各自唯一）。"""
    await session.execute(
        delete(LineGroupLink).where(
            or_(LineGroupLink.group_id == group_id, LineGroupLink.line_group_id == line_group_id)
        )
    )
    link = LineGroupLink(
        group_id=group_id, line_group_id=line_group_id, line_group_name=line_group_name,
        bound_by=bound_by,
    )
    session.add(link)
    await session.commit()
    await audit_service.log(
        session, user_id=bound_by, action="line.group_bound", resource_type="group",
        resource_id=str(group_id),
    )
    return link


async def unbind_group(session: AsyncSession, group_id: UUID, *, actor_id: UUID | None) -> bool:
    removed = await session.scalar(
        delete(LineGroupLink).where(LineGroupLink.group_id == group_id).returning(LineGroupLink.id)
    )
    await session.commit()
    if removed is None:
        return False
    await audit_service.log(
        session, user_id=actor_id, action="line.group_unbound", resource_type="group",
        resource_id=str(group_id), meta={"via": "web"},
    )
    return True


async def unbind_line_group(session: AsyncSession, line_group_id: str) -> bool:
    """bot 被移出 LINE 群組（leave 事件）時解除綁定。"""
    group_id = await session.scalar(
        delete(LineGroupLink)
        .where(LineGroupLink.line_group_id == line_group_id)
        .returning(LineGroupLink.group_id)
    )
    await session.commit()
    if group_id is None:
        return False
    await audit_service.log(
        session, user_id=None, action="line.group_unbound", resource_type="group",
        resource_id=str(group_id), meta={"via": "line_leave"},
    )
    return True
