from __future__ import annotations

from typing import Optional
from uuid import UUID

from pydantic import BaseModel


class BarcodeLocalMatch(BaseModel):
    id: UUID
    name: str
    quantity: int
    image_id: Optional[UUID] = None
    location_path: Optional[str] = None


class BarcodeItemRef(BaseModel):
    id: UUID
    name: str


class BarcodeHistory(BaseModel):
    """家中紀錄的建議值（Phase 57）：來自自己刪除過、或已合併到現有物品的同條碼物品。"""

    name: str
    description: str = ""
    unit: str = ""
    pack_size: int = 1
    category_id: Optional[int] = None
    merged_into: Optional[BarcodeItemRef] = None


class BarcodeExternal(BaseModel):
    source: str
    name: str
    description: str
    image_url: Optional[str] = None
    suggested_category_id: Optional[int] = None
    source_url: Optional[str] = None


class BarcodeLookupResponse(BaseModel):
    code: str
    local_matches: list[BarcodeLocalMatch]
    external: Optional[BarcodeExternal] = None
    # ok｜not_found｜unavailable｜unsupported｜skipped｜disabled｜rate_limited
    external_status: str
    cached: bool = False
    history: Optional[BarcodeHistory] = None
    # 名稱或別名與建議名稱相同的現有物品（避免重複建立）；選填以維持既有用戶端型別相容
    name_matches: Optional[list[BarcodeLocalMatch]] = None
