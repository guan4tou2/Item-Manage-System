"""包裝上印的日期 → 到期日。

模型只負責照抄包裝上的字；換算在這裡做，同樣的字永遠得到同樣的日期。
看不懂或有兩種讀法時回 `None`，由使用者自己填——錯的到期日比沒有更糟。
"""
from __future__ import annotations

import calendar
import re
from datetime import date, timedelta
from typing import Any, Optional

_MONTHS = {name.upper(): number for number, name in enumerate(calendar.month_abbr) if name}
#: 超出這個範圍多半是讀錯數字
_PAST = timedelta(days=365 * 10)
_FUTURE = timedelta(days=365 * 20)
_MAX_SHELF_LIFE_MONTHS = 120


def _build(year: int, month: int, day: Optional[int]) -> Optional[date]:
    """只有年月時取該月最後一天。"""
    if not 1 <= month <= 12:
        return None
    last = calendar.monthrange(year, month)[1]
    if day is None:
        day = last
    return date(year, month, day) if 1 <= day <= last else None


def _full_year(text: str) -> Optional[int]:
    value = int(text)
    if len(text) == 4:
        return value
    if len(text) == 3:
        return value + 1911  # 民國年
    return 2000 + value if 20 <= value <= 60 else None


def _without_year(month: int, day: int, today: date) -> Optional[date]:
    """只有月日（鮮乳、便當）：取最接近今天的那一年，剛過期的仍算今年。"""
    for year in (today.year - 1, today.year, today.year + 1):
        found = _build(year, month, day)
        if found is not None and found >= today - timedelta(days=60):
            return found
    return None


def _parse(text: str, today: date) -> Optional[date]:
    upper = text.upper()
    named = re.search(r"(?:(\d{1,2})[\s./-]*)?\b(" + "|".join(_MONTHS) + r")[A-Z]*[\s./,-]*(\d{4}|\d{2})\b", upper)
    if named:
        year = _full_year(named.group(3))
        day = int(named.group(1)) if named.group(1) else None
        return _build(year, _MONTHS[named.group(2)], day) if year else None

    compact = re.search(r"(?<!\d)(20\d{2}|1\d{2})(\d{2})(\d{2})(?!\d)", upper)
    if compact:
        return _build(_full_year(compact.group(1)) or 0, int(compact.group(2)), int(compact.group(3)))

    # 年／月／日、點、斜線、橫線與空白都當成分隔
    parts = re.findall(r"\d+", re.split(r"\d{1,2}:\d{2}", upper)[0])
    if len(parts) >= 3:
        first, second, third = parts[:3]
        if len(third) == 4 and len(first) <= 2:
            # 進口商品：日/月/年與月/日/年都有，兩種都讀得通時不猜。
            a, b = int(first), int(second)
            if a == b or b > 12:
                return _build(int(third), a, b)
            return _build(int(third), b, a) if a > 12 else None
        year = _full_year(first) if 2 <= len(first) <= 4 else None
        return _build(year, int(second), int(third)) if year else None
    if len(parts) == 2:
        first, second = parts
        if len(first) in (3, 4):
            return _build(_full_year(first) or 0, int(second), None)
        if len(second) == 4:
            return _build(int(second), int(first), None)
        if len(first) <= 2 and len(second) <= 2:
            return _without_year(int(first), int(second), today)
    return None


def parse_printed_date(value: Any, today: date) -> Optional[date]:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        found = _parse(value.strip()[:60], today)
    except ValueError:
        return None
    return found if found and today - _PAST <= found <= today + _FUTURE else None


def expiry_from_label(expires: Any, made: Any, shelf_life_months: Any, today: date) -> Optional[date]:
    """有印有效日期就用它；沒有時才用製造日期加保存期限。"""
    printed = parse_printed_date(expires, today)
    if printed is not None or (isinstance(expires, str) and expires.strip()):
        return printed
    start = parse_printed_date(made, today)
    if start is None or isinstance(shelf_life_months, bool) or not isinstance(shelf_life_months, int):
        return None
    if not 1 <= shelf_life_months <= _MAX_SHELF_LIFE_MONTHS:
        return None
    years, month = divmod(start.month - 1 + shelf_life_months, 12)
    year = start.year + years
    last = calendar.monthrange(year, month + 1)[1]
    return date(year, month + 1, min(start.day, last))
