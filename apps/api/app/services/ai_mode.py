"""AI 啟用判定（Phase 35）與供應商選擇。

集中「AI 是否可用」的判斷，避免各處散落金鑰檢查：

- `AI_MODE=stub`：一律可用（stub 供應器不需要 API 金鑰）
- `AI_MODE=live`：需要一家供應商的憑證。`AI_PROVIDER=auto`（預設）時，
  有 `GEMINI_API_KEY` 用 Gemini，否則用 Cloudflare Workers AI。
"""
from __future__ import annotations

from typing import Literal, Optional

from app.config import Settings, get_settings

Provider = Literal["gemini", "cloudflare"]


def active_provider(settings: Settings | None = None) -> Optional[Provider]:
    """live 模式會把資料送到哪一家；憑證不齊時為 `None`。"""
    current = settings if settings is not None else get_settings()
    ready: dict[str, bool] = {
        "gemini": bool(current.gemini_api_key),
        "cloudflare": bool(current.cloudflare_ai_account_id and current.cloudflare_ai_api_token),
    }
    # 明確指定了一家就只用那一家：不因為它沒設好而把家裡的資料改送到另一家。
    candidates: tuple[Provider, ...] = (
        ("gemini", "cloudflare") if current.ai_provider == "auto" else (current.ai_provider,)
    )
    return next((name for name in candidates if ready[name]), None)


def ai_enabled(settings: Settings | None = None) -> bool:
    """AI 功能（建議／收據／搜尋／問答／房間照片）目前是否可用。"""
    current = settings if settings is not None else get_settings()
    return current.ai_mode == "stub" or active_provider(current) is not None


def is_stub(settings: Settings | None = None) -> bool:
    """目前是否為 stub 模式。"""
    current = settings if settings is not None else get_settings()
    return current.ai_mode == "stub"
