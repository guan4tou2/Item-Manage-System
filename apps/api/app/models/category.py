from __future__ import annotations

from typing import TYPE_CHECKING, Optional
from uuid import UUID

from sqlalchemy import ForeignKey, Index, Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.user import GUID

if TYPE_CHECKING:
    from app.models.item import Item


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (
        # 根節點名稱在各自的範圍內唯一：私人的根一組、共用給某個家庭的根一組（migration 0051）。
        # 混在一起的話，家庭成員改共用根節點的名稱時會撞到擁有者「私人」的同名根節點而得知它存在。
        Index(
            "uq_categories_owner_root_name",
            "owner_id",
            "name",
            unique=True,
            postgresql_where=text("parent_id IS NULL AND household_id IS NULL"),
            sqlite_where=text("parent_id IS NULL AND household_id IS NULL"),
        ),
        Index(
            "uq_categories_shared_root_name",
            "owner_id",
            "household_id",
            "name",
            unique=True,
            postgresql_where=text("parent_id IS NULL AND household_id IS NOT NULL"),
            sqlite_where=text("parent_id IS NULL AND household_id IS NOT NULL"),
        ),
        Index(
            "uq_categories_owner_parent_name",
            "owner_id",
            "parent_id",
            "name",
            unique=True,
            postgresql_where=text("parent_id IS NOT NULL"),
            sqlite_where=text("parent_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[UUID] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    #: 與哪個家庭共用；NULL＝私人。整棵樹共用同一個 owner_id 與 household_id。
    household_id: Mapped[Optional[UUID]] = mapped_column(
        GUID(), ForeignKey("groups.id", ondelete="SET NULL"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    parent_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("categories.id", ondelete="SET NULL"), nullable=True)

    parent: Mapped[Optional["Category"]] = relationship(
        "Category", remote_side=[id], back_populates="children"
    )
    children: Mapped[list["Category"]] = relationship(
        "Category", back_populates="parent"
    )
    items: Mapped[list["Item"]] = relationship("Item", back_populates="category")
