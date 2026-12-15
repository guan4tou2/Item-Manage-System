from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.preferences import Language
from app.schemas.shopping import UtcDatetime

TemplateKey = Literal["apartment", "compact"]


class SetupSelection(BaseModel):
    template: TemplateKey
    language: Language = "zh-TW"
    locations: bool = True
    categories: bool = True
    household_name: str | None = Field(default=None, max_length=100)

    @field_validator("household_name")
    @classmethod
    def clean_household_name(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("household name must not be blank")
        return value.strip() if value else None

    @model_validator(mode="after")
    def require_selection(self):
        if not self.locations and not self.categories and not self.household_name:
            raise ValueError("choose at least one setup option")
        return self


class SetupLine(BaseModel):
    name: str
    path: str
    kind: Literal["location", "category", "household"]
    exists: bool


class SetupPreview(BaseModel):
    lines: list[SetupLine]


class SetupResult(BaseModel):
    created: int
    reused: int
    household_id: UUID | None


class ReturnActivity(BaseModel):
    type: Literal["item_created", "item_updated", "stock_changed", "shopping_received", "handoff_updated"]
    name: str
    item_id: UUID | None
    at: UtcDatetime


class ReturnTodos(BaseModel):
    low_stock: int
    food_expiring: int
    reminders_due: int
    shopping_open: int
    handoffs_open: int
    loans_overdue: int


class ReturnSummary(BaseModel):
    since: UtcDatetime
    until: UtcDatetime
    activity: list[ReturnActivity]
    todos: ReturnTodos


class WelcomeVisit(BaseModel):
    status: Literal["first", "recent", "returning"]
    summary: ReturnSummary | None


class DismissSummary(BaseModel):
    until: UtcDatetime
