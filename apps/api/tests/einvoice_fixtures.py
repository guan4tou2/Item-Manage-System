"""電子發票 QR 測試資料（Phase 56）。

全部依《電子發票證明聯一維及二維條碼規格說明》1.9 版的欄位定義組出；
`SPEC_*` 為規格書第貳章「四、範例」的原文。**沒有任何一筆來自真實發票。**
"""
from __future__ import annotations

import base64

#: 規格書範例的 77 碼固定欄位（AB11223344、102/05/23、隨機碼 9999、
#: 銷售額 0x144=324、總計 0x154=340、買方 00000000、賣方 01234567）
SPEC_HEADER = (
    "AB112233441020523999900000144000001540000000001234567"
    "ydXZt4LAN1UHN/j1juVcRA=="
)
SPEC_LEFT_BIG5 = SPEC_HEADER + ":**********:3:3:0:乾電池:1:105:"
SPEC_LEFT_UTF8 = SPEC_HEADER + ":**********:3:3:1:乾電池:1:105:"
SPEC_RIGHT = "**口罩:1:210:牛奶:1:25"
SPEC_LEFT_BASE64 = SPEC_HEADER + ":**********:3:3:2:5Lm+6Zu75rGg"
SPEC_RIGHT_BASE64 = "**OjE6MTA1OuWPo+e9qToxOjIxMDrniZvlpbY6MToyNQ=="

VERIFY = "ydXZt4LAN1UHN/j1juVcRA=="


def header(
    *,
    number: str = "AB11223344",
    roc_date: str = "1151018",
    random: str = "9999",
    sales: int = 0,
    total: int = 340,
    buyer: str = "00000000",
    seller: str = "01234567",
) -> str:
    text = f"{number}{roc_date}{random}{sales:08X}{total:08X}{buyer}{seller}{VERIFY}"
    assert len(text) == 77
    return text


def left(
    items: str,
    *,
    recorded: int | str = 1,
    total_count: int | str = 1,
    encoding: str = "1",
    area: str = "**********",
    **fields,
) -> str:
    return f"{header(**fields)}:{area}:{recorded}:{total_count}:{encoding}:{items}"


def b64(text: str) -> str:
    return base64.b64encode(text.encode("utf-8")).decode("ascii")
