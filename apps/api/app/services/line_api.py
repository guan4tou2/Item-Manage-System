"""LINE Messaging API 的出站呼叫（Phase 55）。

全部 fail-soft：失敗只記 warning 並回傳 `False`／`None`，呼叫端自行決定後續。
計費重點（官方文件 Messaging API pricing）：

- reply message **不計入**每月訊息額度；push message 計入。
- 計數單位是「收到訊息的人數」：對 5 人聊天室 push 一次 ＝ 5 則（與一次
  request 內的 message object 數量無關）。
"""
from __future__ import annotations

import logging
import re

import httpx

from app.config import get_settings

logger = logging.getLogger(__name__)

API_BASE = "https://api.line.me/v2/bot"
#: LINE 文字訊息上限為 5000（UTF-16 code unit）；本系統自行收斂在 2000 字內
MAX_TEXT = 2000
_TIMEOUT = 8


#: LINE 的群組 ID 只有英數字；其他內容不放進網址與記錄檔。
_LINE_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")


def configured() -> bool:
    return bool(get_settings().line_channel_access_token)


def clip(text: str, limit: int = MAX_TEXT) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {get_settings().line_channel_access_token}"}


async def _post(path: str, payload: dict) -> bool:
    if not configured():
        return False
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as http:
            response = await http.post(f"{API_BASE}{path}", headers=_headers(), json=payload)
        if response.status_code >= 400:
            logger.warning("LINE %s failed: %s", path, response.status_code)
            return False
        return True
    except Exception as error:  # noqa: BLE001 — 出站失敗不得影響主流程
        logger.warning("LINE %s error: %s", path, type(error).__name__)
        return False


async def _get(path: str, *, timeout: float = _TIMEOUT) -> dict | None:
    if not configured():
        return None
    try:
        async with httpx.AsyncClient(timeout=timeout) as http:
            response = await http.get(f"{API_BASE}{path}", headers=_headers())
        if response.status_code >= 400:
            logger.warning("LINE %s failed: %s", path, response.status_code)
            return None
        body = response.json()
        return body if isinstance(body, dict) else None
    except Exception as error:  # noqa: BLE001
        logger.warning("LINE %s error: %s", path, type(error).__name__)
        return None


async def reply_text(reply_token: str, text: str) -> bool:
    """以 reply token 回覆（不計額度；token 單次有效、需盡快使用）。"""
    if not reply_token or not text:
        return False
    return await _post(
        "/message/reply",
        {"replyToken": reply_token, "messages": [{"type": "text", "text": clip(text)}]},
    )


async def push_text(to: str, text: str) -> bool:
    """主動推播（計入額度；對群組以成員數計）。"""
    if not to or not text:
        return False
    return await _post(
        "/message/push", {"to": to, "messages": [{"type": "text", "text": clip(text)}]}
    )


async def group_name(line_group_id: str, *, timeout: float = 3) -> str | None:
    if not _LINE_ID.fullmatch(line_group_id):
        return None
    body = await _get(f"/group/{line_group_id}/summary", timeout=timeout)
    name = (body or {}).get("groupName")
    return name[:200] if isinstance(name, str) and name else None


async def group_member_count(line_group_id: str) -> int | None:
    if not _LINE_ID.fullmatch(line_group_id):
        return None
    body = await _get(f"/group/{line_group_id}/members/count")
    count = (body or {}).get("count")
    return count if isinstance(count, int) else None


async def quota_remaining() -> int | None:
    """本月剩餘可送則數；方案無上限或查詢失敗時回傳 `None`（視為不設限）。"""
    quota = await _get("/message/quota")
    if not quota or quota.get("type") != "limited" or not isinstance(quota.get("value"), int):
        return None
    usage = await _get("/message/quota/consumption")
    used = (usage or {}).get("totalUsage")
    if not isinstance(used, int):
        return None
    return max(quota["value"] - used, 0)
