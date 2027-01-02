from decimal import Decimal

from pydantic import BaseModel

from app.schemas.preferences import Currency


class AssetInventorySummary(BaseModel):
    """財產清冊的預覽摘要（符合條件的全部物品，不受列數上限影響）。"""

    item_count: int
    total_value: Decimal
    currency: Currency
    #: 成本未登錄、未計入合計的件數
    unpriced_items: int
    #: 他人共享且成本未公開、未計入合計的件數
    hidden_value_items: int
    pdf_limit: int
    csv_limit: int
    photo_limit: int
