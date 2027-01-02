"""LINE webhook 事件處理（Phase 55）。

流程：route 先以 channel secret 驗證 `X-Line-Signature`（對**原始 body** 做
HMAC-SHA256 再 base64），通過後呼叫 `handle_events`。這裡只做資料庫工作並產生
「待回覆清單」，實際呼叫 LINE reply API 由 route 丟到 background task，讓 webhook
盡快回 200。

可靠性：
- 每個事件以 `webhookEventId` 去重（LINE 可能因網路或重送機制重複投遞；重送的
  事件內容除 `deliveryContext.isRedelivery` 外完全相同）。先登記再處理，
  同一事件最多處理一次。
- 單一事件失敗只記 log、rollback，不影響同批其他事件，也不會讓 route 回非 2xx
  （非 2xx 會觸發 LINE 重送）。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import _utcnow
from app.models.group import Group
from app.models.line_bot import LineWebhookEvent
from app.models.user import User
from app.services import audit_service, line_api, line_binding_service, line_commands

logger = logging.getLogger(__name__)

#: 去重紀錄保留天數（LINE 重送期間遠短於此）
EVENT_RETENTION = timedelta(days=3)
#: 單次 webhook 最多處理的事件數（防異常大量事件拖慢回應）
MAX_EVENTS = 100

JOIN_TEXT = (
    "大家好，我是物品管理系統（IMS）的 LINE 小幫手。\n"
    "啟用步驟：\n"
    "1. 家庭群組的擁有者或管理員到 IMS 的家庭群組頁面，產生「LINE 群組綁定碼」。\n"
    "2. 已完成個人 LINE 綁定的家庭成員，在這個群組傳送：/綁定 綁定碼\n"
    "綁定後這裡會收到家庭共享物品的摘要，也可以用指令查詢；群組內所有人都看得到。\n"
    "我只回應以 / 開頭或 @我 的訊息，輸入 /說明 查看指令。"
)
ROOM_TEXT = "目前只支援 LINE 群組，不支援多人聊天室。請建立群組後再邀請我加入。"
FOLLOW_TEXT = (
    "歡迎使用物品管理系統（IMS）的 LINE 小幫手。\n"
    "請到 IMS「設定 › 通知管道」產生 LINE 綁定碼，再把綁定碼傳給我完成帳號綁定。\n"
    "輸入「說明」查看可用指令。"
)
CODE_INVALID_TEXT = "綁定碼無效或已過期（有效 10 分鐘、只能使用一次）。請回 IMS 重新產生。"
NEED_LINK_TEXT = (
    "還沒辦法確認你的 IMS 帳號。請先和我一對一聊天，"
    "並傳送在 IMS「設定 › 通知管道」產生的 LINE 綁定碼。"
)
NEED_LINK_DM_TEXT = "請先傳送在 IMS「設定 › 通知管道」產生的 LINE 綁定碼，完成帳號綁定後才能查詢。"
UNBOUND_TEXT = (
    "這個 LINE 群組還沒綁定家庭群組。請家庭群組的擁有者或管理員到 IMS 產生"
    "「LINE 群組綁定碼」，再由家庭成員在這裡傳送：/綁定 綁定碼"
)
NOT_MEMBER_TEXT = "你不是這個家庭群組的成員，無法使用查詢。"
GROUP_CODE_IN_DM_TEXT = "這是群組綁定碼，請在要綁定的 LINE 群組內傳送：/綁定 綁定碼"
USER_CODE_IN_GROUP_TEXT = (
    "這是個人綁定碼，群組裡的人都看得到，所以已經作廢。"
    "請回 IMS 重新產生，並改在和我的一對一聊天中傳送。"
)
BIND_NOT_MEMBER_TEXT = "你不是該家庭群組的成員，無法綁定。"

_DATA_COMMANDS = frozenset({"find", "low", "expiring", "shopping"})


@dataclass(frozen=True)
class Reply:
    token: str
    text: str


def verify_signature(body: bytes, signature: str | None, secret: str) -> bool:
    """`X-Line-Signature` ＝ base64(HMAC-SHA256(channel secret, 原始 body))。"""
    if not secret or not signature:
        return False
    expected = base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest())
    return hmac.compare_digest(expected, signature.strip().encode("utf-8", errors="ignore"))


async def _claim(session: AsyncSession, event: dict) -> bool:
    """登記 `webhookEventId`；已處理過回傳 False。沒有 id 的事件不去重。"""
    event_id = event.get("webhookEventId")
    if not isinstance(event_id, str) or not event_id:
        return True
    session.add(LineWebhookEvent(webhook_event_id=event_id[:64]))
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        return False
    return True


async def _bind_user(session: AsyncSession, line_user_id: str, raw_code: str) -> str:
    row = await line_binding_service.peek_code(session, raw_code)
    if row is None:
        return CODE_INVALID_TEXT
    if row.kind != "user":
        return GROUP_CODE_IN_DM_TEXT
    user_id = row.user_id
    if not await line_binding_service.consume_code(session, raw_code):
        await session.rollback()
        return CODE_INVALID_TEXT
    # consume 與連結在同一個 transaction 內提交；連結失敗時綁定碼不會被白白消耗。
    await line_binding_service.link_line_user(
        session, user_id=user_id, line_user_id=line_user_id, verified=True
    )
    await audit_service.log(
        session, user_id=user_id, action="line.user_linked", resource_type="user",
        resource_id=str(user_id), meta={"via": "binding_code"},
    )
    user = await session.get(User, user_id)
    name = user.username if user is not None else ""
    return (
        f"綁定完成：IMS 帳號 {name}。\n"
        "之後會在這裡收到通知，也可以在已綁定的家庭 LINE 群組使用查詢指令。輸入「說明」查看指令。"
    )


async def _bind_group(session: AsyncSession, source: dict, raw_code: str) -> str:
    line_group_id = source.get("groupId")
    if not isinstance(line_group_id, str) or not line_group_id:
        return CODE_INVALID_TEXT
    row = await line_binding_service.peek_code(session, raw_code)
    if row is not None and row.kind == "user":
        # 個人綁定碼被貼到群組＝已曝光給所有成員；立即作廢，避免他人拿去綁定。
        await line_binding_service.consume_code(session, raw_code)
        await session.commit()
        return USER_CODE_IN_GROUP_TEXT
    # 先確認傳送者身分再回報綁定碼是否有效，未綁定的人無法用這個指令試探群組綁定碼。
    sender = await line_binding_service.verified_user(session, source.get("userId"))
    if sender is None:
        return NEED_LINK_TEXT
    if row is None or row.group_id is None:
        return CODE_INVALID_TEXT
    group_id = row.group_id
    if not await line_binding_service.is_member(session, group_id, sender.id):
        return BIND_NOT_MEMBER_TEXT
    sender_id = sender.id
    name = await line_api.group_name(line_group_id)
    if not await line_binding_service.consume_code(session, raw_code):
        await session.rollback()
        return CODE_INVALID_TEXT
    await line_binding_service.bind_group(
        session, group_id=group_id, line_group_id=line_group_id, bound_by=sender_id,
        line_group_name=name,
    )
    group = await session.get(Group, group_id)
    label = group.name if group is not None else ""
    return (
        f"綁定完成：這個 LINE 群組已連結家庭群組「{label}」。\n"
        "預設每天 09:00 推播一次家庭共享物品摘要（沒有變化就不重複推播），"
        "可在 IMS 的家庭群組頁面調整或關閉。\n"
        "群組內所有人都看得到推播與查詢結果。輸入 /說明 查看指令。"
    )


async def _direct_text(session: AsyncSession, source: dict, text: str) -> str | None:
    line_user_id = source.get("userId")
    if not isinstance(line_user_id, str) or not line_user_id:
        return None
    if line_binding_service.normalize_code(text):
        return await _bind_user(session, line_user_id, text)
    command = line_commands.parse(text, in_group=False)
    if command is None:
        return None
    if command.name == "bind":
        return await _bind_user(session, line_user_id, command.arg)
    if command.name not in _DATA_COMMANDS:
        return line_commands.HELP_TEXT
    user = await line_binding_service.verified_user(session, line_user_id)
    if user is None:
        return NEED_LINK_DM_TEXT
    return await line_commands.answer(session, line_commands.personal_scope(user.id), command)


async def _group_text(
    session: AsyncSession, source: dict, text: str, mention: dict | None
) -> str | None:
    command = line_commands.parse(text, in_group=True, mention=mention)
    if command is None:
        return None
    if command.name == "unknown":
        return line_commands.HELP_TEXT if command.mentioned else None
    if command.name == "help":
        return line_commands.HELP_TEXT
    if command.name == "bind":
        return await _bind_group(session, source, command.arg)
    link = await line_binding_service.group_link(session, line_group_id=source.get("groupId"))
    if link is None:
        return UNBOUND_TEXT
    user = await line_binding_service.verified_user(session, source.get("userId"))
    if user is None:
        return NEED_LINK_TEXT
    if not await line_binding_service.is_member(session, link.group_id, user.id):
        return NOT_MEMBER_TEXT
    group = await session.get(Group, link.group_id)
    if group is None:
        return UNBOUND_TEXT
    return await line_commands.answer(
        session, line_commands.group_scope(group.id, group.name), command
    )


async def _handle(session: AsyncSession, event: dict) -> str | None:
    kind = event.get("type")
    source = event.get("source") if isinstance(event.get("source"), dict) else {}
    where = source.get("type")
    if kind == "leave":
        if where == "group" and isinstance(source.get("groupId"), str):
            await line_binding_service.unbind_line_group(session, source["groupId"])
        return None
    if event.get("mode") == "standby":
        # standby 代表其他模組正在與使用者互動，bot 不應回覆。
        return None
    if kind == "join":
        return JOIN_TEXT if where == "group" else ROOM_TEXT
    if kind == "follow":
        return FOLLOW_TEXT
    if kind != "message":
        return None
    message = event.get("message") if isinstance(event.get("message"), dict) else {}
    text = message.get("text")
    if message.get("type") != "text" or not isinstance(text, str):
        return None
    if where == "user":
        return await _direct_text(session, source, text)
    mention = message.get("mention") if isinstance(message.get("mention"), dict) else None
    if where == "group":
        return await _group_text(session, source, text, mention)
    if where == "room":
        return ROOM_TEXT if line_commands.parse(text, in_group=True, mention=mention) else None
    return None


async def handle_events(session: AsyncSession, events: list) -> list[Reply]:
    """處理一批 webhook 事件，回傳待送出的回覆。任何例外都不外拋。"""
    replies: list[Reply] = []
    if not events:
        return replies
    try:
        await session.execute(
            delete(LineWebhookEvent).where(
                LineWebhookEvent.received_at < _utcnow() - EVENT_RETENTION
            )
        )
        await session.commit()
    except Exception:  # noqa: BLE001
        logger.warning("line webhook prune failed", exc_info=True)
        await session.rollback()
    for event in events[:MAX_EVENTS]:
        if not isinstance(event, dict):
            continue
        try:
            if not await _claim(session, event):
                continue
            text = await _handle(session, event)
            token = event.get("replyToken")
            if text and isinstance(token, str) and token:
                replies.append(Reply(token, text))
        except Exception:  # noqa: BLE001 — 單一事件失敗不得影響其他事件與 HTTP 回應
            kind = str(event.get("type"))[:40].replace("\r", " ").replace("\n", " ")
            logger.exception("line webhook event failed: %s", kind)
            try:
                await session.rollback()
            except Exception:  # noqa: BLE001
                logger.warning("line webhook rollback failed", exc_info=True)
    return replies


async def send_replies(replies: list[Reply]) -> None:
    for reply in replies:
        try:
            await line_api.reply_text(reply.token, reply.text)
        except Exception:  # noqa: BLE001
            logger.warning("line reply failed", exc_info=True)
