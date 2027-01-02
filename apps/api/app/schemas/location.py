from __future__ import annotations

from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.types import INT32_MAX, DbId, TrimmedStr


class PlanRegion(BaseModel):
    """相對父位置平面圖的正規化矩形。"""

    model_config = ConfigDict(extra="forbid")

    x: float = Field(ge=0, le=1, strict=True, allow_inf_nan=False)
    y: float = Field(ge=0, le=1, strict=True, allow_inf_nan=False)
    w: float = Field(ge=0.02, le=1, strict=True, allow_inf_nan=False)
    h: float = Field(ge=0.02, le=1, strict=True, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_bounds(self) -> PlanRegion:
        if self.x + self.w > 1 + 1e-12 or self.y + self.h > 1 + 1e-12:
            raise ValueError("區域不可超出圖片邊界")
        for key in ("x", "y", "w", "h"):
            setattr(self, key, round(getattr(self, key), 4))
        # 獨立四捨五入可能讓右／下邊界多出 0.0001，向圖片內夾限。
        self.w = min(self.w, round(1 - self.x, 4))
        self.h = min(self.h, round(1 - self.y, 4))
        return self


class LocationCreate(BaseModel):
    parent_id: Optional[DbId] = None
    name: TrimmedStr = Field(min_length=1, max_length=50)
    kind: Optional[str] = Field(default=None, max_length=20)
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    floor_plan_image_id: Optional[UUID] = None
    #: 根位置要與哪個家庭共用；省略＝私人。子位置一律跟著父位置，不必送。
    household_id: Optional[UUID] = None

    model_config = ConfigDict(extra="forbid")


class LocationUpdate(BaseModel):
    plan_region: Optional[PlanRegion] = None
    parent_id: Optional[DbId] = None
    name: Optional[TrimmedStr] = Field(default=None, min_length=1, max_length=50)
    kind: Optional[str] = Field(default=None, max_length=20)
    sort_order: Optional[int] = Field(default=None, ge=0, le=INT32_MAX)
    floor_plan_image_id: Optional[UUID] = None
    #: 只能用在根位置、只有樹的擁有者可以改；套用到整棵樹。`null`＝收回共用。
    household_id: Optional[UUID] = None

    model_config = ConfigDict(extra="forbid")


class LocationRead(BaseModel):
    plan_region: Optional[PlanRegion] = None
    id: int
    parent_id: Optional[int] = None
    name: str
    kind: Optional[str] = None
    sort_order: int = 0
    floor_plan_image_id: Optional[UUID] = None
    path: str
    #: 這棵樹的擁有者、共用的家庭（`null`＝私人），以及目前使用者能不能修改。
    owner_id: Optional[UUID] = None
    household_id: Optional[UUID] = None
    can_edit: bool = True


class LocationTreeNode(LocationRead):
    item_count: int = 0
    children: list["LocationTreeNode"] = Field(default_factory=list)


class LocationPathNode(BaseModel):
    id: int
    name: str
    kind: Optional[str] = None


class LocationPath(BaseModel):
    id: int
    path: str
    nodes: list[LocationPathNode]


class LocationReorder(BaseModel):
    parent_id: Optional[DbId] = None
    location_ids: list[DbId] = Field(min_length=1)


# --- 拍照建立房間 -------------------------------------------------------------

#: 一張照片最多幾個位置（辨識結果超出截斷；寫入時超出回 422）
MAX_ROOM_PLACES = 40


class RoomPhotoRequest(BaseModel):
    image_id: UUID

    model_config = ConfigDict(extra="forbid")


class RoomPlaceSuggestion(BaseModel):
    name: str
    #: 在照片上的位置；`null`＝辨識不出位置，由使用者自己標
    plan_region: Optional[PlanRegion] = None


class RoomPhotoSuggestion(BaseModel):
    room: Optional[str] = None
    places: list[RoomPlaceSuggestion]


class RoomPlace(BaseModel):
    name: TrimmedStr = Field(min_length=1, max_length=50)
    plan_region: Optional[PlanRegion] = None

    model_config = ConfigDict(extra="forbid")


class RoomPhotoApply(BaseModel):
    """`name`（建立新房間）與 `location_id`（套用到既有位置）二選一。"""

    image_id: UUID
    name: Optional[TrimmedStr] = Field(default=None, min_length=1, max_length=50)
    location_id: Optional[DbId] = None
    #: 只用在新房間；省略＝伺服器預設（與 `POST /api/locations` 相同）
    household_id: Optional[UUID] = None
    places: list[RoomPlace] = Field(max_length=MAX_ROOM_PLACES)

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_target(self) -> RoomPhotoApply:
        if (self.name is None) == (self.location_id is None):
            raise ValueError("name 與 location_id 必須剛好給一個")
        if self.location_id is not None and "household_id" in self.model_fields_set:
            raise ValueError("既有位置的共用範圍不能在這裡改")
        names = [place.name.lower() for place in self.places]
        if len(set(names)) != len(names):
            raise ValueError("同一個房間裡的位置不可同名")
        return self


class RoomPhotoResult(BaseModel):
    location_id: int
    name: str
    created: int
    updated: int


LocationTreeNode.model_rebuild()
