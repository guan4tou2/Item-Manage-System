"""包裝日期換算：台灣常見寫法、進口寫法，以及不猜的情況。"""
from __future__ import annotations

import json
from datetime import date

import pytest

from app.services.ai_service import parse_suggest_response
from app.services.printed_date import expiry_from_label, parse_printed_date

TODAY = date(2027, 1, 2)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("2029/03/14", date(2029, 3, 14)),
        ("有效日期：2027 年 06 月 30 日", date(2027, 6, 30)),
        ("118.08.19", date(2029, 8, 19)),  # 民國年
        ("民國118年8月19日", date(2029, 8, 19)),
        ("1180819", date(2029, 8, 19)),
        ("20270630", date(2027, 6, 30)),
        ("20270630 14:25 A1", date(2027, 6, 30)),
        ("EXP 2027.11", date(2027, 11, 30)),  # 只有年月 → 月底
        ("02/2028", date(2028, 2, 29)),
        ("27.11.05", date(2027, 11, 5)),
        ("BEST BEFORE 15 NOV 2027", date(2027, 11, 15)),
        ("NOV 2027", date(2027, 11, 30)),
        ("25/12/2027", date(2027, 12, 25)),
        ("12/25/2027", date(2027, 12, 25)),
        ("01/09", date(2027, 1, 9)),  # 只有月日 → 最接近的一年
        ("12/30", date(2026, 12, 30)),
        ("2026/12/20", date(2026, 12, 20)),  # 已過期也要照實帶入
    ],
)
def test_reads_printed_dates(text, expected):
    assert parse_printed_date(text, TODAY) == expected


@pytest.mark.parametrize(
    "text",
    [
        "05/11/2027",  # 日月或月日都讀得通
        "2027/13/40", "2027/02/30", "1999/01/01", "2099/01/01",
        "A8820", "見瓶底", "", None, 20270630, ["2027/06/30"],
    ],
)
def test_leaves_unclear_dates_empty(text):
    assert parse_printed_date(text, TODAY) is None


def test_shelf_life_is_used_only_without_an_expiry_date():
    assert expiry_from_label(None, "2026.12.01", 6, TODAY) == date(2027, 6, 1)
    assert expiry_from_label(None, "2026/08/31", 6, TODAY) == date(2027, 2, 28)
    assert expiry_from_label("2027/05/01", "2026.12.01", 6, TODAY) == date(2027, 5, 1)
    # 印了有效日期但讀不懂：不要用推算的值代替
    assert expiry_from_label("05/11/2027", "2026.12.01", 6, TODAY) is None
    for months in (None, 0, 999, "6", True):
        assert expiry_from_label(None, "2026.12.01", months, TODAY) is None
    assert expiry_from_label(None, "2026.12.01", None, TODAY) is None


def test_suggestion_carries_expiry_and_tolerates_old_replies():
    with_date = parse_suggest_response(json.dumps({"name": "魚油", "expiry_text": "2035/03/14"}))
    assert with_date.expiry_date == date(2035, 3, 14)
    assert parse_suggest_response('{"name": "杯子"}').expiry_date is None
