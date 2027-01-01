from __future__ import annotations

from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.types import DbId, TrimmedStr


class CategoryCreate(BaseModel):
    name: TrimmedStr = Field(min_length=1, max_length=100)
    parent_id: Optional[DbId] = None
    #: 根分類要與哪個家庭共用；省略＝私人。子分類一律跟著父分類。
    household_id: Optional[UUID] = None



class CategoryUpdate(BaseModel):
    name: Optional[TrimmedStr] = Field(default=None, min_length=1, max_length=100)
    parent_id: Optional[DbId] = None
    #: 只能用在根分類、只有擁有者可以改；套用到整棵樹。`null`＝收回共用。
    household_id: Optional[UUID] = None

    model_config = ConfigDict(extra="forbid")


class CategoryRead(BaseModel):
    id: int
    name: str
    parent_id: Optional[int]
    #: 這棵樹的擁有者、共用的家庭（`null`＝私人），以及目前使用者能不能修改。
    owner_id: Optional[UUID] = None
    household_id: Optional[UUID] = None
    can_edit: bool = True

    model_config = ConfigDict(from_attributes=True)


class CategoryTreeNode(CategoryRead):
    children: list["CategoryTreeNode"] = []


CategoryTreeNode.model_rebuild()
