from __future__ import annotations

from typing import Literal

from pydantic import BaseModel


class BulkImportRowError(BaseModel):
    """`row`：檔案中的列號（標題列為 1；0 表示整個檔案）。

    `code`／`field`／`value` 供介面組出在地化訊息；`reason` 是英文說明（舊欄位，保留）。
    """

    row: int
    reason: str
    field: str | None = None
    code: str = "invalid"
    value: str | None = None


class BulkImportSkippedRow(BaseModel):
    """沒有匯入、但不是錯誤的列。

    `already_exists`：編號是自己的物品（含回收站裡的）。
    `not_yours`：編號是家人的物品，或檔案的擁有者欄寫著別人。
    """

    row: int
    code: Literal["already_exists", "not_yours"]
    name: str


class BulkImportSummary(BaseModel):
    #: 實際建立的筆數；預覽（`dry_run=true`）時是 0
    created_count: int
    total_rows: int
    errors: list[BulkImportRowError]
    #: 會建立的筆數；實際匯入時等於 `created_count`
    would_create: int
    #: 略過的列的總數；`skipped_rows` 最多列出前 50 列
    skipped_existing: int
    skipped_rows: list[BulkImportSkippedRow]
