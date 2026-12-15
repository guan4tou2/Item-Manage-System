from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.item import ItemCreate


class SharePreviewRequest(BaseModel):
    household_id: UUID
    item_ids: list[UUID] = Field(default_factory=list, max_length=100)
    draft: ItemCreate | None = None
    hide_cost: bool | None = None
    hide_notes: bool | None = None

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_target(self) -> "SharePreviewRequest":
        if bool(self.item_ids) == (self.draft is not None):
            raise ValueError("provide existing items or one draft")
        if self.draft is not None and self.draft.household_id not in (None, self.household_id):
            raise ValueError("draft household does not match target")
        return self


class SharedItemPreview(BaseModel):
    id: UUID | None
    updated_at: datetime | None
    owner_username: str
    name: str
    description: str | None
    barcode: str | None
    quantity: int
    unit: str
    category: str | None
    location: str | None
    tags: list[str]
    image_id: UUID | None
    cost: Decimal | None
    notes: str | None
    hide_cost: bool
    hide_notes: bool


class SharePreviewRead(BaseModel):
    household_name: str
    items: list[SharedItemPreview]
