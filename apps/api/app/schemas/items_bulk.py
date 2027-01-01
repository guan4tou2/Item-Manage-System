from __future__ import annotations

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


class BulkImportSummary(BaseModel):
    created_count: int
    total_rows: int
    errors: list[BulkImportRowError]
