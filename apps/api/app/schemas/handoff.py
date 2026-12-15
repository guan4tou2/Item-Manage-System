from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

HandoffKind = Literal["reserve", "find", "return", "child_return"]
HandoffAction = Literal["report", "confirm", "cancel", "claim"]


class HandoffCreate(BaseModel):
    request_id: UUID
    kind: HandoffKind
    quantity: int | None = Field(default=None, ge=1, le=2_147_483_647)
    hours: int | None = Field(default=None, ge=1, le=168)
    assignee_id: UUID | None = None
    note: str | None = Field(default=None, max_length=240)

    @model_validator(mode="after")
    def validate_fields(self) -> "HandoffCreate":
        if self.kind == "reserve":
            if self.quantity is None or self.hours is None:
                raise ValueError("reservations require quantity and duration")
        elif self.quantity is not None or self.hours is not None:
            raise ValueError("quantity and duration are only for reservations")
        if (self.kind == "child_return") != (self.assignee_id is not None):
            raise ValueError("child return tasks require an assigned family member")
        return self


class HandoffChange(BaseModel):
    action: HandoffAction
    note: str | None = Field(default=None, max_length=240)


class HandoffRead(BaseModel):
    id: UUID
    item_id: UUID
    item_name: str
    kind: HandoffKind
    status: Literal["open", "reported", "completed", "cancelled", "expired"]
    quantity: int | None
    note: str | None
    report_note: str | None
    assignee_name: str | None
    creator_name: str | None
    reported_by_name: str | None
    location_name: str | None
    expires_at: datetime | None
    updated_at: datetime
    actions: list[HandoffAction]


class HandoffMovementRead(BaseModel):
    id: UUID
    item_id: UUID
    item_name: str
    actor_name: str | None
    kind: Literal["buy", "use"]
    quantity: int
    at: datetime


class HandoffOverview(BaseModel):
    work: list[HandoffRead]
    history: list[HandoffRead]
    movements: list[HandoffMovementRead]


class HandoffItemRead(HandoffOverview):
    available: int
    reserved: int
    can_reserve: bool
    can_assign_child: bool
    household_id: UUID | None
