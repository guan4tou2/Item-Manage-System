"""條碼外查的出站防護（Phase 57）：主機白名單、回應大小上限、User-Agent、
頻率限制、斷路器與外部文字清理。

- 只向 `ALLOWED_HOSTS` 送 https 請求、不跟隨 redirect；回應超過 `MAX_RESPONSE_BYTES` 即放棄。
- 頻率限制只計「真的要送出外部請求」的查詢（快取命中、內查、自家紀錄都不計）。
  Open Food Facts 對讀取商品的限制是每個 IP 每分鐘 15 次，這裡保留餘裕。
- 狀態存在行程記憶體：重啟歸零；多 worker 時上限會乘上 worker 數（compose 為單 worker）。
  測試請在每個案例前呼叫 `reset()`。
"""
from __future__ import annotations

import json
import time
import unicodedata
from collections import deque
from typing import Any, Optional
from uuid import UUID

import httpx

from app.config import get_settings

ALLOWED_HOSTS = frozenset({"world.openfoodfacts.org", "openlibrary.org"})
ALLOWED_IMAGE_HOSTS = frozenset(
    {"images.openfoodfacts.org", "static.openfoodfacts.org", "covers.openlibrary.org"}
)
MAX_RESPONSE_BYTES = 256 * 1024
MAX_IMAGE_URL_LENGTH = 500
NAME_LIMIT = 200  # 與 items.name 欄寬一致
DESCRIPTION_LIMIT = 500
CATEGORIES_LIMIT = 500

APP_USER_AGENT_NAME = "ItemManageSystem/2.0"
DEFAULT_CONTACT = "https://github.com/guan4tou2/Item-Manage-System"
CONTACT_LIMIT = 120

MINUTE = 60.0
DAY = 24 * 60 * 60.0
USER_PER_MINUTE = 6
USER_PER_DAY = 100
PROVIDER_LIMITS: dict[str, tuple[int, int]] = {
    # (每分鐘, 每日)；Open Food Facts：15 req/min/IP，超過幾百筆請改用資料下載
    "openfoodfacts": (10, 300),
    "openlibrary": (20, 500),
}
DEFAULT_PROVIDER_LIMIT = (10, 300)

FAILURE_THRESHOLD = 3
FAILURE_WINDOW = 60.0
BREAKER_SECONDS = 60.0
BREAKER_MAX_SECONDS = 600.0


class GuardError(httpx.HTTPError):
    """出站防護拒絕或回應不合規；沿用 `httpx.HTTPError` 讓呼叫端一律 fail-soft。"""


class ProviderBusy(GuardError):
    """外部服務回 429／503：立即開啟斷路器，並尊重 `Retry-After`。"""

    def __init__(self, message: str, retry_after: Optional[float] = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


def _now() -> float:
    return time.monotonic()


_user_hits: dict[UUID, deque[float]] = {}
_provider_hits: dict[str, deque[float]] = {}
_failures: dict[str, deque[float]] = {}
_breaker_until: dict[str, float] = {}


def reset() -> None:
    """清空頻率限制與斷路器狀態（測試用）。"""
    _user_hits.clear()
    _provider_hits.clear()
    _failures.clear()
    _breaker_until.clear()


def _prune(hits: deque[float], now: float, window: float) -> None:
    while hits and now - hits[0] >= window:
        hits.popleft()


def _recent(hits: deque[float], now: float, window: float) -> int:
    return sum(1 for stamp in hits if now - stamp < window)


def admit(user_id: Optional[UUID], provider: str) -> bool:
    """這次外部請求是否放行；放行時同時記錄一次。"""
    now = _now()
    per_minute, per_day = PROVIDER_LIMITS.get(provider, DEFAULT_PROVIDER_LIMIT)
    provider_hits = _provider_hits.setdefault(provider, deque())
    _prune(provider_hits, now, DAY)
    if len(provider_hits) >= per_day or _recent(provider_hits, now, MINUTE) >= per_minute:
        return False

    user_hits: Optional[deque[float]] = None
    if user_id is not None:
        user_hits = _user_hits.setdefault(user_id, deque())
        _prune(user_hits, now, DAY)
        if len(user_hits) >= USER_PER_DAY or _recent(user_hits, now, MINUTE) >= USER_PER_MINUTE:
            return False

    provider_hits.append(now)
    if user_hits is not None:
        user_hits.append(now)
    return True


def breaker_open(provider: str) -> bool:
    until = _breaker_until.get(provider)
    if until is None:
        return False
    if _now() >= until:
        _breaker_until.pop(provider, None)
        return False
    return True


def record_success(provider: str) -> None:
    _failures.pop(provider, None)


def record_failure(provider: str, error: Optional[BaseException] = None) -> None:
    """連續失敗達門檻才開斷路器；429／503 立即開啟。"""
    now = _now()
    if isinstance(error, ProviderBusy):
        wait = error.retry_after if error.retry_after is not None else BREAKER_SECONDS
        wait = min(max(wait, BREAKER_SECONDS), BREAKER_MAX_SECONDS)
        _breaker_until[provider] = now + wait
        _failures.pop(provider, None)
        return
    failures = _failures.setdefault(provider, deque())
    _prune(failures, now, FAILURE_WINDOW)
    failures.append(now)
    if len(failures) >= FAILURE_THRESHOLD:
        _breaker_until[provider] = now + BREAKER_SECONDS
        failures.clear()


def user_agent() -> str:
    """`AppName/Version (Contact)`——Open Food Facts 要求可辨識的自訂 User-Agent。"""
    raw = get_settings().barcode_lookup_contact
    contact = "".join(ch for ch in raw if ch.isascii() and ch.isprintable()).strip()
    contact = contact.replace("(", "").replace(")", "")[:CONTACT_LIMIT]
    return f"{APP_USER_AGENT_NAME} ({contact or DEFAULT_CONTACT})"


def _retry_after(response: httpx.Response) -> Optional[float]:
    value = response.headers.get("retry-after", "").strip()
    return float(value) if value.isdigit() else None


async def get_json(
    http: httpx.AsyncClient, url: str, *, params: Optional[dict[str, str]] = None
) -> Any:
    """向白名單主機取 JSON；404 回 `None`。其餘異常一律丟 `httpx.HTTPError`／`ValueError`。"""
    target = httpx.URL(url)
    if target.scheme != "https" or target.host not in ALLOWED_HOSTS:
        raise GuardError(f"host not allowed: {target.host}")
    headers = {"User-Agent": user_agent(), "Accept": "application/json"}
    async with http.stream(
        "GET", target, params=params, headers=headers, follow_redirects=False
    ) as response:
        status = response.status_code
        if status == 404:
            return None
        if status in (429, 503):
            raise ProviderBusy(f"provider busy: {status}", _retry_after(response))
        if status != 200:
            raise GuardError(f"unexpected status: {status}")
        declared = response.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > MAX_RESPONSE_BYTES:
            raise GuardError("response too large")
        chunks: list[bytes] = []
        total = 0
        async for chunk in response.aiter_bytes():
            total += len(chunk)
            if total > MAX_RESPONSE_BYTES:
                raise GuardError("response too large")
            chunks.append(chunk)
    return json.loads(b"".join(chunks))


def clean_text(value: Any, limit: int) -> str:
    """外部文字：去控制字元、收斂空白、截斷。非字串一律視為空。"""
    if not isinstance(value, str):
        return ""
    printable = "".join(
        " " if unicodedata.category(ch).startswith("C") else ch for ch in value
    )
    return " ".join(printable.split())[:limit].strip()


def safe_image_url(value: Any) -> Optional[str]:
    """只接受白名單圖床的 https 網址；其餘回 `None`（含舊快取裡的任意網址）。"""
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if not candidate or len(candidate) > MAX_IMAGE_URL_LENGTH:
        return None
    try:
        url = httpx.URL(candidate)
    except (httpx.InvalidURL, ValueError, TypeError):
        return None
    if url.scheme != "https" or url.host not in ALLOWED_IMAGE_HOSTS:
        return None
    if url.userinfo or url.port not in (None, 443):
        return None
    return str(url)
