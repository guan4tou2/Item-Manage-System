from __future__ import annotations

from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel


class BackupImportEntitySummary(BaseModel):
    """單一實體的匯入摘要；`imported = created + reused + renamed + skipped + errors`。"""

    entity: str
    #: 匯入前帳號內既有列數（preferences 為 1）
    existing: int = 0
    #: 備份檔內列數
    imported: int = 0
    #: 新建列數
    created: int = 0
    #: 名稱匹配沿用既有列數（taxonomy）
    reused: int = 0
    #: 名稱衝突加後綴新建數
    renamed: int = 0
    #: 刻意略過（如 create_only 下已存在的通知偏好格）
    skipped: int = 0
    #: 列級錯誤數
    errors: int = 0


class BackupImportError(BaseModel):
    entity: str
    index: int
    name: Optional[str] = None
    message: str
    #: 穩定的錯誤代碼：required、blank、wrong_type、too_long、too_many、out_of_range、
    #: invalid_date、invalid_reference、duplicate、invalid
    code: str = "invalid"
    #: 出錯的欄位（備份檔裡的欄位名稱）；與單一欄位無關時為 null
    field: Optional[str] = None


class BackupPlaceholder(BaseModel):
    """備份裡名稱是空白的列，以及還原時補上的名稱。`index` 從 0 起算，與 errors 相同。"""

    entity: str
    index: int
    name: str


class BackupReconciliationItem(BaseModel):
    """批次對帳不一致：`quantity` 應等於未耗盡批次總和。"""

    item_id: UUID
    name: str
    quantity: int
    batch_total: int


class BackupImportResult(BaseModel):
    format_version: int
    mode: Literal["create_only", "replace"]
    dry_run: bool
    status: Literal["ok", "partial", "error"]
    #: replace 模式實際（dry-run 為預計）刪除列數；create_only 恆為 0
    deleted_total: int = 0
    entities: list[BackupImportEntitySummary] = []
    errors: list[BackupImportError] = []
    errors_total: int = 0
    warnings: list[str] = []
    #: 補上名稱的列（最多 100 筆；總數寫在 warnings）
    placeholders: list[BackupPlaceholder] = []
    reconciliation: list[BackupReconciliationItem] = []
