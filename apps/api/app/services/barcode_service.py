"""條碼服務：canonicalize／分類／外部 provider／快取／分類建議。

- `canonicalize`：寫入正規化的唯一入口（表單／CSV／API 皆套用）。
- `classify`：分派 provider——ISBN（978/979／ISBN-10）→ Open Library；
  EAN-8/13、UPC-A → Open Food Facts；其餘（含 checksum 無效）→ other。
- 快取：`barcode_lookups` 正（payload）負（payload=None）結果皆存，
  正快取 30 天、負快取 7 天；`unavailable`（逾時/網路/非 JSON/5xx）不寫快取。
- Phase 57：外查預設關閉（`BARCODE_EXTERNAL_LOOKUP_ENABLED`）；出站請求一律經
  `barcode_guard`（主機白名單、大小上限、User-Agent、頻率限制、斷路器）。
  店內碼（GS1 限制流通前綴）不外查。
"""
from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Optional, Protocol
from uuid import UUID

import httpx
from sqlalchemy import select

from app.services.household_service import visible_taxonomy
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.barcode_lookup import BarcodeLookup
from app.config import get_settings
from app.models.category import Category
from app.services import barcode_guard as guard

CACHE_TTL_DAYS = 30
#: 查無的快取較短：Open Food Facts 的台灣商品持續有人補登。
NEGATIVE_CACHE_TTL_DAYS = 7
EXTERNAL_TIMEOUT_SECONDS = 3.0
#: 單次外查的總時限（httpx timeout 是逐階段計算，慢速滴流需另設上限）。
TOTAL_DEADLINE_SECONDS = 6.0

OFF_URL = "https://world.openfoodfacts.org/api/v2/product/{code}.json"
OFF_FIELDS = (
    "product_name,product_name_zh,product_name_en,generic_name,"
    "brands,categories,quantity,image_front_small_url"
)
OFF_NAME_FIELDS = ("product_name", "product_name_zh", "product_name_en", "generic_name")
OFF_PRODUCT_PAGE = "https://world.openfoodfacts.org/product/{code}"
OL_URL = "https://openlibrary.org/api/books"
OL_BOOK_PAGE = "https://openlibrary.org/isbn/{code}"

_DIGITS_RE = re.compile(r"^\d{8,14}$")
_ISBN10_RE = re.compile(r"^\d{9}[\dXx]$")

STATUS_OK = "ok"
STATUS_NOT_FOUND = "not_found"
STATUS_UNAVAILABLE = "unavailable"
STATUS_UNSUPPORTED = "unsupported"
STATUS_DISABLED = "disabled"
STATUS_RATE_LIMITED = "rate_limited"

#: 送往外部的條碼只會是這兩種形狀（`classify` 已驗過檢查碼；此為第二道防線）。
#: 刻意用 `[0-9]`：`\d` 與 `str.isdigit()` 會接受全形等非 ASCII 數字。
_REQUESTABLE_RE = re.compile(r"^(?:[0-9]{8}|[0-9]{12,13}|[0-9]{9}[0-9X])$")


def canonicalize(raw: Optional[str]) -> str:
    """去空白／連字號／底線；數字（8–14 位）或 ISBN-10 收斂為 canonical。

    其餘（Code128 等英數 SKU）保留 trim 原樣，避免破壞使用者輸入。
    """
    if not raw:
        return ""
    trimmed = raw.strip()
    cleaned = re.sub(r"[\s\-_]+", "", trimmed)
    if _DIGITS_RE.match(cleaned) or _ISBN10_RE.match(cleaned):
        return cleaned.upper()
    return trimmed


def _ean_checksum_ok(digits: str) -> bool:
    """EAN-8／EAN-13／UPC-A 共同檢查碼演算法。"""
    if not digits.isdigit():
        return False
    body, check = digits[:-1], int(digits[-1])
    total = sum(
        int(ch) * (3 if i % 2 == 0 else 1) for i, ch in enumerate(reversed(body))
    )
    return (10 - total % 10) % 10 == check


def _isbn10_checksum_ok(code: str) -> bool:
    if len(code) != 10:
        return False
    total = 0
    for i, ch in enumerate(code):
        weight = 10 - i
        if ch == "X":
            if i != 9:
                return False
            value = 10
        elif ch.isdigit():
            value = int(ch)
        else:
            return False
        total += value * weight
    return total % 11 == 0


def classify(code: str) -> str:
    """回傳 `isbn`／`ean`／`other`（provider 分派種類）。"""
    if _isbn10_checksum_ok(code):
        return "isbn"
    if (
        len(code) == 13
        and code.isdigit()
        and code[:3] in ("978", "979")
        and _ean_checksum_ok(code)
    ):
        return "isbn"
    if len(code) in (8, 12, 13) and code.isdigit() and _ean_checksum_ok(code):
        return "ean"
    return "other"


def is_store_internal(code: str) -> bool:
    """GS1 限制流通碼（店內自編，如生鮮秤重標籤）：公開資料庫不會有，不外查。

    EAN-13 前綴 `02`／`04`／`2x`、UPC-A 前綴 `2`／`4`、EAN-8 前綴 `0`／`2`。
    """
    if not code.isdigit():
        return False
    if len(code) == 13:
        return code[0] == "2" or code[:2] in ("02", "04")
    if len(code) == 12:
        return code[0] in ("2", "4")
    if len(code) == 8:
        return code[0] in ("0", "2")
    return False


def external_lookup_enabled() -> bool:
    return get_settings().barcode_external_lookup_enabled


def source_url(source: str, code: str) -> Optional[str]:
    """來源頁（標註出處用）；`code` 必須已通過 `classify`。"""
    if not _REQUESTABLE_RE.match(code):
        return None
    if source == "openfoodfacts":
        return OFF_PRODUCT_PAGE.format(code=code)
    if source == "openlibrary":
        return OL_BOOK_PAGE.format(code=code)
    return None


def _names(entries: Any) -> list[str]:
    """Open Library 的 `[{"name": …}]` 清單 → 乾淨字串清單（格式不符的項目略過）。"""
    if not isinstance(entries, list):
        return []
    names = [
        guard.clean_text(entry.get("name"), guard.NAME_LIMIT)
        for entry in entries
        if isinstance(entry, dict)
    ]
    return [name for name in names if name]


@dataclass
class ExternalResult:
    source: str
    name: str
    description: str
    image_url: Optional[str] = None
    categories_text: str = ""


class BarcodeProvider(Protocol):
    name: str

    async def fetch(
        self, http: httpx.AsyncClient, code: str
    ) -> Optional[ExternalResult]: ...


class OpenFoodFactsProvider:
    name = "openfoodfacts"

    async def fetch(
        self, http: httpx.AsyncClient, code: str
    ) -> Optional[ExternalResult]:
        data = await guard.get_json(
            http, OFF_URL.format(code=code), params={"fields": OFF_FIELDS}
        )
        if data is None:
            return None
        if not isinstance(data, dict):
            raise ValueError("unexpected Open Food Facts payload")
        if data.get("status") != 1:
            return None
        product = data.get("product")
        if not isinstance(product, dict):
            return None
        name = next(
            (
                text
                for text in (
                    guard.clean_text(product.get(field), guard.NAME_LIMIT)
                    for field in OFF_NAME_FIELDS
                )
                if text
            ),
            "",
        )
        if not name:
            return None
        categories = guard.clean_text(product.get("categories"), guard.CATEGORIES_LIMIT)
        parts = [
            guard.clean_text(product.get("brands"), guard.NAME_LIMIT),
            categories,
            guard.clean_text(product.get("quantity"), 64),
        ]
        description = "，".join(part for part in parts if part)
        return ExternalResult(
            source=self.name,
            name=name,
            description=description[: guard.DESCRIPTION_LIMIT],
            image_url=guard.safe_image_url(product.get("image_front_small_url")),
            categories_text=categories,
        )


class OpenLibraryProvider:
    name = "openlibrary"

    async def fetch(
        self, http: httpx.AsyncClient, code: str
    ) -> Optional[ExternalResult]:
        data = await guard.get_json(
            http,
            OL_URL,
            params={"bibkeys": f"ISBN:{code}", "format": "json", "jscmd": "data"},
        )
        if data is None:
            return None
        if not isinstance(data, dict):
            raise ValueError("unexpected Open Library payload")
        book = data.get(f"ISBN:{code}")
        if not isinstance(book, dict):
            return None
        title = guard.clean_text(book.get("title"), guard.NAME_LIMIT)
        if not title:
            return None

        authors = "、".join(_names(book.get("authors")))
        publishers = "、".join(_names(book.get("publishers")))
        publish_date = guard.clean_text(book.get("publish_date"), 64)
        parts: list[str] = []
        if authors:
            parts.append(f"作者：{authors}")
        if publish_date:
            parts.append(f"出版：{publish_date}")
        if publishers:
            parts.append(f"出版社：{publishers}")

        cover = book.get("cover")
        if not isinstance(cover, dict):
            cover = {}
        image = guard.safe_image_url(cover.get("medium")) or guard.safe_image_url(
            cover.get("small")
        )
        subjects = "，".join(_names(book.get("subjects")))
        return ExternalResult(
            source=self.name,
            name=title,
            description="；".join(parts)[: guard.DESCRIPTION_LIMIT],
            image_url=image,
            categories_text=subjects[: guard.CATEGORIES_LIMIT],
        )


PROVIDERS: dict[str, BarcodeProvider] = {
    "openfoodfacts": OpenFoodFactsProvider(),
    "openlibrary": OpenLibraryProvider(),
}

KIND_PROVIDER = {"isbn": "openlibrary", "ean": "openfoodfacts"}


def provider_for(code: str) -> Optional[BarcodeProvider]:
    if not _REQUESTABLE_RE.match(code) or is_store_internal(code):
        return None
    name = KIND_PROVIDER.get(classify(code))
    return PROVIDERS.get(name) if name else None


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=EXTERNAL_TIMEOUT_SECONDS,
        follow_redirects=False,
        limits=httpx.Limits(max_connections=4, max_keepalive_connections=0),
    )


@dataclass
class ExternalLookup:
    external: Optional[dict[str, Any]]
    status: str
    cached: bool
    categories_text: str = ""
    source: str = ""


async def _get_row(session: AsyncSession, code: str) -> Optional[BarcodeLookup]:
    return (
        await session.execute(
            select(BarcodeLookup).where(BarcodeLookup.code == code)
        )
    ).scalar_one_or_none()


def _fetched_at(row: BarcodeLookup) -> datetime:
    value = row.fetched_at
    if value.tzinfo is None:  # SQLite 回 naive
        value = value.replace(tzinfo=UTC)
    return value


def _from_row(row: BarcodeLookup) -> ExternalLookup:
    payload = row.payload
    return ExternalLookup(
        external=payload,
        status=STATUS_OK if payload else STATUS_NOT_FOUND,
        cached=True,
        categories_text=(payload or {}).get("categories_text", ""),
        source=row.source,
    )


async def _store_cache(
    session: AsyncSession,
    *,
    code: str,
    source: str,
    payload: Optional[dict[str, Any]],
    fetched_at: datetime,
) -> None:
    row = await _get_row(session, code)
    if row is None:
        try:
            async with session.begin_nested():
                session.add(
                    BarcodeLookup(
                        code=code, source=source, payload=payload, fetched_at=fetched_at
                    )
                )
        except IntegrityError:
            # 並發：另一請求已寫入 → 改 UPDATE
            row = await _get_row(session, code)
    if row is not None:
        row.source = source
        row.payload = payload
        row.fetched_at = fetched_at
    await session.commit()


def _fresh(row: BarcodeLookup, now: datetime) -> bool:
    days = CACHE_TTL_DAYS if row.payload else NEGATIVE_CACHE_TTL_DAYS
    return now - _fetched_at(row) < timedelta(days=days)


async def lookup_external(
    session: AsyncSession, code: str, user_id: Optional[UUID] = None
) -> ExternalLookup:
    """外查（含快取）；fail-soft 不拋錯。

    狀態：unsupported｜disabled｜ok｜not_found｜rate_limited｜unavailable。
    只有「快取沒有、真的要送出請求」才計入頻率限制；外部失敗時若有過期的
    正快取，退回該筆舊資料。
    """
    provider = provider_for(code)
    if provider is None:
        return ExternalLookup(external=None, status=STATUS_UNSUPPORTED, cached=False)
    if not external_lookup_enabled():
        return ExternalLookup(
            external=None, status=STATUS_DISABLED, cached=False, source=provider.name
        )

    row = await _get_row(session, code)
    now = datetime.now(UTC)
    if row is not None and _fresh(row, now):
        return _from_row(row)
    stale = _from_row(row) if row is not None and row.payload else None

    def failed(status: str) -> ExternalLookup:
        return stale or ExternalLookup(
            external=None, status=status, cached=False, source=provider.name
        )

    if guard.breaker_open(provider.name):
        return failed(STATUS_UNAVAILABLE)
    if not guard.admit(user_id, provider.name):
        return failed(STATUS_RATE_LIMITED)

    try:
        async with asyncio.timeout(TOTAL_DEADLINE_SECONDS):
            async with _client() as http:
                result = await provider.fetch(http, code)
    except (
        httpx.HTTPError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        TimeoutError,
    ) as exc:
        guard.record_failure(provider.name, exc)
        return failed(STATUS_UNAVAILABLE)
    guard.record_success(provider.name)

    payload: Optional[dict[str, Any]] = None
    if result is not None:
        payload = {
            "name": result.name,
            "description": result.description,
            "image_url": result.image_url,
            "categories_text": result.categories_text,
        }
    await _store_cache(
        session, code=code, source=provider.name, payload=payload, fetched_at=now
    )
    return ExternalLookup(
        external=payload,
        status=STATUS_OK if payload else STATUS_NOT_FOUND,
        cached=False,
        categories_text=result.categories_text if result else "",
        source=provider.name,
    )


async def suggest_category_id(
    session: AsyncSession, owner_id: UUID, categories_text: str
) -> Optional[int]:
    """外部分類字串與使用者葉分類名稱字面比對；唯一命中才建議。"""
    if not categories_text:
        return None
    rows = (
        await session.execute(
            select(Category.id, Category.name, Category.parent_id).where(
                visible_taxonomy(Category, owner_id)
            )
        )
    ).all()
    parent_ids = {row.parent_id for row in rows if row.parent_id is not None}
    haystack = categories_text.casefold()
    matches = [
        row.id
        for row in rows
        if row.id not in parent_ids
        and len(row.name) >= 2
        and row.name.casefold() in haystack
    ]
    if len(matches) == 1:
        return matches[0]
    return None
