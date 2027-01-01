"""請求欄位共用型別：整數落在資料庫 int4 範圍內、名稱去頭尾空白。

超出範圍的值在 schema 層回 422（帶欄位位置），不留到資料庫才變成 500。
"""
from __future__ import annotations

from typing import Annotated

from pydantic import BeforeValidator, Field

INT32_MAX = 2_147_483_647


def _strip(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


#: 先去頭尾空白再驗長度：全空白的名稱會因 `min_length=1` 被拒絕。
TrimmedStr = Annotated[str, BeforeValidator(_strip)]

#: 整數主鍵／外鍵（locations、categories、tags、warehouses）。
DbId = Annotated[int, Field(ge=-INT32_MAX - 1, le=INT32_MAX)]

#: 標籤名稱（`tags.name` 為 varchar(50)）；空白由 repository 正規化時略過。
TagName = Annotated[str, Field(max_length=50)]
