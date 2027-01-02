"""電子發票證明聯二維條碼解析（Phase 56；純函式、無 DB、無網路、無金鑰）。

規格來源：財政部財政資訊中心《電子發票證明聯一維及二維條碼規格說明》
版本 1.9（民國 111 年 5 月）第貳章「二維條碼規格」。

左方條碼前 77 碼為固定欄位（依位置切割，不以分隔符號判斷）：

| 位置 | 長度 | 欄位 |
|------|------|------|
| 0–9   | 10 | 發票字軌號碼 |
| 10–16 | 7  | 開立日期（民國年 3 碼＋月 2 碼＋日 2 碼） |
| 17–20 | 4  | 隨機碼（B2B 發票為 4 個空白） |
| 21–28 | 8  | 銷售額（未稅，十六進位；無法分離稅項時為 00000000） |
| 29–36 | 8  | 總計額（含稅，十六進位） |
| 37–44 | 8  | 買方統一編號（一般消費者為 00000000） |
| 45–52 | 8  | 賣方統一編號 |
| 53–76 | 24 | 加密驗證資訊（AES＋Base64；需營業人金鑰，本模組不驗證） |

其後以「:」區隔：營業人自行使用區（10 碼）、二維條碼記載完整品目筆數、
該張發票交易品目總筆數、中文編碼參數（0=Big5、1=UTF-8、2=Base64、
3=境外電商 UTF-8），接著是「品名:數量:單價」的重複，最後可有補充說明。
境外電商（參數 3）在品目前多兩個 10 碼欄位（銷售額、總計額：8 碼十六進位整數
＋2 碼十六進位小數）。

右方條碼以「**」起始，內容直接接續左方條碼不敷記載的部分。

本模組對任何輸入都不丟例外：無法辨識時回傳 `ParseOutcome.error`。
"""
from __future__ import annotations

import base64
import binascii
import re
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Literal, Optional, Sequence

#: 左方條碼固定欄位總長
HEADER_LENGTH = 77
#: 右方條碼起始符號
RIGHT_PREFIX = "**"
#: 單一條碼可接受的最大字元數（QR Code 版本 40 的位元組容量為 2953）
MAX_CODE_LENGTH = 4096
#: 解析的品目上限（防止惡意輸入產生過多列）
MAX_ITEMS = 200
#: 品名內容許出現的「:」數（規格要求避免，實務偶見）
MAX_NAME_COLONS = 2
#: ROC 年與西元年的差
ROC_OFFSET = 1911

_HEADER_RE = re.compile(
    r"(?P<number>[A-Z]{2}\d{8})"
    r"(?P<date>\d{7})"
    r"(?P<random>\d{4}| {4})"
    r"(?P<sales>[0-9A-Fa-f]{8})"
    r"(?P<total>[0-9A-Fa-f]{8})"
    r"(?P<buyer>\d{8})"
    r"(?P<seller>\d{8})"
    r"(?P<verify>[A-Za-z0-9+/= ]{24})",
    re.ASCII,
)
_NUMBER_RE = re.compile(r"[+-]?\d{1,12}(?:\.\d{1,6})?", re.ASCII)
_COUNT_RE = re.compile(r"\d{1,4}", re.ASCII)
_FOREIGN_AMOUNT_RE = re.compile(r"[0-9A-Fa-f]{10}")
_ANONYMOUS_BUYER = "00000000"

Side = Literal["left", "right"]
ParseError = Literal["invalid", "left_required"]
Warning = Literal[
    "no_item_section",
    "malformed_counts",
    "unknown_encoding",
    "name_encoding_uncertain",
    "malformed_items",
    "base64_invalid",
]


@dataclass(frozen=True)
class EinvoiceItem:
    """條碼上的一筆品目（數量與單價皆為十進位，可能含小數或負值）。"""

    name: str
    quantity: Decimal
    unit_price: Decimal

    @property
    def amount(self) -> Decimal:
        return self.quantity * self.unit_price


@dataclass(frozen=True)
class ParsedEinvoice:
    invoice_number: str
    #: 原始民國日期 7 碼（去重鍵的一部分）
    roc_date: str
    invoice_date: date
    #: 4 碼隨機碼；B2B 發票為 `None`
    random_code: Optional[str]
    #: 未稅銷售額；條碼記 0（無法分離稅項）時為 `None`
    sales_amount: Optional[Decimal]
    #: 含稅總計；境外電商未記載時為 `None`
    total_amount: Optional[Decimal]
    #: 買方統編；一般消費者（00000000）為 `None`
    buyer_tax_id: Optional[str]
    seller_tax_id: str
    #: 營業人自行使用區（未使用時為 `None`）
    seller_area: Optional[str]
    #: 二維條碼記載完整品目筆數
    recorded_count: Optional[int]
    #: 該張發票交易品目總筆數
    total_count: Optional[int]
    #: 中文編碼參數（"0"／"1"／"2"／"3"；缺漏時為 `None`）
    encoding: Optional[str]
    #: 境外電商格式（金額可能為外幣）
    foreign: bool
    items: tuple[EinvoiceItem, ...]
    #: 補充說明
    note: Optional[str]
    #: 是否提供了右方條碼
    has_right: bool
    warnings: tuple[Warning, ...] = field(default_factory=tuple)

    @property
    def needs_right(self) -> bool:
        """尚缺右方條碼才能取得條碼記載的全部品目。"""
        if self.has_right:
            return False
        return self.recorded_count is None or len(self.items) < self.recorded_count

    @property
    def truncated(self) -> bool:
        """已解析的品目少於發票實際品目數（條碼未記載完整或尚缺右方條碼）。"""
        expected = max(self.recorded_count or 0, self.total_count or 0)
        return len(self.items) < expected


@dataclass(frozen=True)
class ParseOutcome:
    invoice: Optional[ParsedEinvoice] = None
    error: Optional[ParseError] = None


def _clean(payload: object) -> str:
    if not isinstance(payload, str):
        return ""
    # 僅去除掃描器可能附加的 BOM 與行尾；欄位內的空白（B2B 隨機碼）必須保留
    return payload.lstrip("\ufeff").rstrip("\r\n")


def classify(payload: object) -> Optional[Side]:
    """判斷字串是左方或右方條碼；都不是回 `None`。"""
    text = _clean(payload)
    if not text or len(text) > MAX_CODE_LENGTH:
        return None
    if text.startswith(RIGHT_PREFIX):
        return "right"
    match = _HEADER_RE.match(text)
    if match is None:
        return None
    rest = text[HEADER_LENGTH:]
    if rest and not rest.startswith(":"):
        return None
    if _roc_date(match.group("date")) is None:
        return None
    return "left"


def _roc_date(raw: str) -> Optional[date]:
    try:
        return date(int(raw[:3]) + ROC_OFFSET, int(raw[3:5]), int(raw[5:7]))
    except ValueError:
        return None


def _number(raw: str) -> Optional[Decimal]:
    token = raw.strip()
    if not _NUMBER_RE.fullmatch(token):
        return None
    return Decimal(token)


def _count(raw: str) -> Optional[int]:
    token = raw.strip()
    return int(token) if _COUNT_RE.fullmatch(token) else None


def _foreign_amount(raw: str) -> Optional[Decimal]:
    """境外電商金額：8 碼十六進位整數＋2 碼十六進位小數（例 0000016B63 → 363.99）。"""
    if not _FOREIGN_AMOUNT_RE.fullmatch(raw):
        return None
    cents = int(raw[8:], 16)
    if cents > 99:
        return None
    return Decimal(int(raw[:8], 16)) + Decimal(cents) / Decimal(100)


def _decode_bytes(data: bytes) -> tuple[str, bool]:
    """位元組 → 文字；回傳 `(文字, 是否確定)`。先 UTF-8，再 Big5（cp950）。"""
    for codec in ("utf-8", "cp950"):
        try:
            return data.decode(codec), True
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace"), False


def _b64decode(raw: str) -> Optional[bytes]:
    token = "".join(raw.split())
    if not token:
        return b""
    token += "=" * (-len(token) % 4)
    try:
        return base64.b64decode(token, validate=True)
    except (binascii.Error, ValueError):
        return None


def _repair(text: str, encoding: Optional[str]) -> tuple[str, bool]:
    """修復掃描器把多位元組文字當成 Latin-1 解出的亂碼。

    掃描引擎回傳的是字串而非位元組；Big5／UTF-8 內容若被當成 Latin-1，
    每個字元都落在 U+0000–U+00FF，可無損還原為位元組後以正確編碼重解。
    其他誤判（例如當成 Shift_JIS）無法還原，僅回報不確定。
    """
    if "\ufffd" in text:
        return text, False
    if not text or text.isascii() or any(ord(ch) > 0xFF for ch in text):
        return text, True
    data = text.encode("latin-1")
    order = ("cp950", "utf-8") if encoding == "0" else ("utf-8", "cp950")
    for codec in order:
        try:
            return data.decode(codec), True
        except UnicodeDecodeError:
            continue
    return text, False


def _split_items(
    text: str, recorded: Optional[int]
) -> tuple[list[EinvoiceItem], Optional[str], bool]:
    """「品名:數量:單價」重複 → 品目清單；回傳 `(品目, 補充說明, 是否有殘缺資料)`。"""
    tokens = text.split(":")
    # 記載筆數為 0 或缺漏時不設上限（部分營業人未正確填寫筆數）
    limit = min(recorded, MAX_ITEMS) if recorded else MAX_ITEMS
    items: list[EinvoiceItem] = []
    index = 0
    while index < len(tokens) and len(items) < limit:
        found: Optional[int] = None
        last = min(index + MAX_NAME_COLONS, len(tokens) - 3)
        for end in range(index, last + 1):
            quantity = _number(tokens[end + 1])
            unit_price = _number(tokens[end + 2])
            if quantity is not None and unit_price is not None:
                found = end
                break
        if found is None:
            break
        name = ":".join(tokens[index : found + 1]).strip()
        items.append(
            EinvoiceItem(
                name=name,
                quantity=_number(tokens[found + 1]) or Decimal(0),
                unit_price=_number(tokens[found + 2]) or Decimal(0),
            )
        )
        index = found + 3

    leftover = ":".join(tokens[index:]).strip().strip(":").strip()
    if not leftover:
        return items, None, False
    if recorded is not None and len(items) < recorded:
        # 品目尚未湊齊：剩餘內容是被截斷的品目，不是補充說明
        return items, None, True
    return items, leftover, False


def _base64_items(left_raw: str, right_raw: str) -> tuple[Optional[str], bool]:
    """Base64 編碼參數：左右條碼各自編碼（規格範例），回傳 `(文字, 是否確定)`。

    另容許兩種實務變體：左右串接後才是一段完整 Base64；或僅品名欄位為 Base64
    （欄位間仍以「:」區隔）。
    """
    joined = (left_raw + right_raw).strip().strip(":")
    if ":" in joined:
        parts: list[str] = []
        certain = True
        for token in (left_raw + right_raw).split(":"):
            data = _b64decode(token) if _number(token) is None else None
            if data:
                text, ok = _decode_bytes(data)
                certain = certain and ok
                parts.append(text)
            else:
                parts.append(token)
        return ":".join(parts), certain

    left = _b64decode(left_raw.strip().strip(":"))
    right = _b64decode(right_raw.strip().strip(":"))
    if left is None or right is None:
        whole = _b64decode(joined)
        if whole is None:
            return None, False
        return _decode_bytes(whole)
    left_text, left_ok = _decode_bytes(left)
    right_text, right_ok = _decode_bytes(right)
    return left_text + right_text, left_ok and right_ok


def parse(codes: Sequence[object]) -> ParseOutcome:
    """解析 1–2 個條碼字串（順序不拘）。任何輸入都不丟例外。"""
    try:
        return _parse(codes)
    except Exception:  # noqa: BLE001 — 防線：畸形輸入一律視為無法辨識
        return ParseOutcome(error="invalid")


def _parse(codes: Sequence[object]) -> ParseOutcome:
    left: Optional[str] = None
    right: Optional[str] = None
    for raw in codes:
        side = classify(raw)
        if side == "left" and left is None:
            left = _clean(raw)
        elif side == "right" and right is None:
            right = _clean(raw)
    if left is None:
        return ParseOutcome(error="left_required" if right is not None else "invalid")

    match = _HEADER_RE.match(left)
    invoice_date = _roc_date(match.group("date")) if match else None
    if match is None or invoice_date is None:
        return ParseOutcome(error="invalid")

    warnings: list[Warning] = []
    sales = Decimal(int(match.group("sales"), 16))
    total: Optional[Decimal] = Decimal(int(match.group("total"), 16))
    buyer = match.group("buyer")
    random_code = match.group("random")

    seller_area: Optional[str] = None
    recorded: Optional[int] = None
    total_count: Optional[int] = None
    encoding: Optional[str] = None
    remainder = ""
    body = left[HEADER_LENGTH + 1 :]
    if not body:
        warnings.append("no_item_section")
    else:
        # 營業人自行使用區固定 10 碼；不符長度時退回以分隔符號切割
        if len(body) > 10 and body[10] == ":":
            area, rest = body[:10], body[11:]
        else:
            area, _, rest = body.partition(":")
        seller_area = area if area.strip("*").strip() else None
        parts = rest.split(":", 3)
        if len(parts) >= 3:
            recorded = _count(parts[0])
            total_count = _count(parts[1])
            encoding = parts[2].strip() or None
            remainder = parts[3] if len(parts) > 3 else ""
        if recorded is None or total_count is None:
            warnings.append("malformed_counts")
        if encoding not in ("0", "1", "2", "3"):
            if len(parts) >= 3:
                warnings.append("unknown_encoding")

    foreign = encoding == "3"
    sales_amount: Optional[Decimal] = sales if sales > 0 else None
    if foreign:
        fields = remainder.split(":", 2)
        foreign_sales = _foreign_amount(fields[0]) if len(fields) >= 2 else None
        foreign_total = _foreign_amount(fields[1]) if len(fields) >= 2 else None
        if len(fields) >= 2 and (foreign_sales is not None or foreign_total is not None):
            remainder = fields[2] if len(fields) > 2 else ""
            sales_amount = foreign_sales if foreign_sales else None
            total = foreign_total if foreign_total else None
        else:
            total = total if total else None

    right_body = right[len(RIGHT_PREFIX) :] if right is not None else ""
    text: Optional[str]
    certain = True
    if encoding == "2":
        text, certain = _base64_items(remainder, right_body)
        if text is None:
            warnings.append("base64_invalid")
            text = ""
    else:
        if remainder.endswith(":") and right_body.startswith(":"):
            # 右方條碼多帶了一個分隔符號：避免產生空白品名
            right_body = right_body[1:]
        text, certain = _repair(remainder + right_body, encoding)
    if not certain:
        warnings.append("name_encoding_uncertain")

    items, note, ragged = _split_items(text, recorded)
    if ragged and right is not None:
        warnings.append("malformed_items")

    return ParseOutcome(
        invoice=ParsedEinvoice(
            invoice_number=match.group("number"),
            roc_date=match.group("date"),
            invoice_date=invoice_date,
            random_code=random_code if random_code.strip() else None,
            sales_amount=sales_amount,
            total_amount=total,
            buyer_tax_id=buyer if buyer != _ANONYMOUS_BUYER else None,
            seller_tax_id=match.group("seller"),
            seller_area=seller_area,
            recorded_count=recorded,
            total_count=total_count,
            encoding=encoding,
            foreign=foreign,
            items=tuple(items),
            note=note,
            has_right=right is not None,
            warnings=tuple(dict.fromkeys(warnings)),
        )
    )
