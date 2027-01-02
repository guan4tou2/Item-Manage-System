"""AI 助理可以使用的動作。

刻意只開放日常記錄：沒有刪除、沒有改分享對象、沒有帳號、權限與設定。回傳內容不含價格、
備註與票券條碼——這些資料會離開這台伺服器，送到使用者自己選的 AI 服務。

每個動作都走網站原有的 service，權限、批次、低庫存通知與紀錄的規則完全相同。
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import today_taipei
from app.models.user import User
from app.routes import inventory
from app.schemas.item import ItemCreate, ItemRead, ItemUpdate
from app.schemas.shopping import ShoppingCreate, ShoppingEntryRead
from app.services import (
    daily_use_service, household_service, items_service, locations_service, shopping_service,
    visibility_service, vouchers_service,
)

#: 單次最多回傳幾筆
MAX_ROWS = 50
#: 「快用完」往前看幾天
RUNNING_OUT_DAYS = 14
#: 助理單次最多增減多少；更大的數量多半是聽錯，請使用者到網站上改
MAX_AMOUNT = 1000


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoArgs(_Args):
    pass


class SearchArgs(_Args):
    keyword: str = Field(default="", max_length=100, description="物品名稱的一部分，例如「牛奶」。留空會列出全部物品")
    place_id: int | None = Field(
        default=None, ge=1, le=2_147_483_647, description="只找這個位置（含裡面的位置），ID 來自 list_places",
    )
    page: int = Field(default=1, ge=1, le=1000, description="第幾頁；結果的 more 為 true 時可以看下一頁")


class _Write(_Args):
    request_id: UUID | None = Field(
        default=None, description="選填的 UUID。沒有收到結果而重試同一個動作時，帶相同的值就不會重複記錄",
    )


class UseArgs(_Write):
    item_id: UUID = Field(description="物品 ID，來自 search_items")
    amount: int = Field(default=1, ge=1, le=MAX_AMOUNT, description="用掉幾個庫存單位")


class RestockArgs(_Write):
    item_id: UUID = Field(description="物品 ID，來自 search_items")
    amount: int = Field(ge=1, le=MAX_AMOUNT, description="增加幾個庫存單位")
    expiry_date: date | None = Field(
        default=None, description="這一批的到期日（YYYY-MM-DD）。只有分批記錄到期日的物品可以填",
    )


class UndoArgs(_Args):
    item_id: UUID = Field(description="物品 ID")
    change_id: UUID = Field(description="record_use 或 record_restock 回傳的 change_id")


class AddItemArgs(_Write):
    name: str = Field(min_length=1, max_length=200, description="物品名稱")
    quantity: int = Field(default=1, ge=0, le=MAX_AMOUNT, description="現有數量")
    unit: str = Field(default="", max_length=32, description="單位，例如「瓶」")
    place_id: int | None = Field(
        default=None, ge=1, le=2_147_483_647,
        description="放在哪裡，ID 來自 list_places。誰看得到由位置決定：放在共用的位置，家人就看得到；"
        "不填的話通常也會給家人看，使用者想保密時先問要放在哪個私人的位置",
    )
    expiry_date: date | None = Field(default=None, description="到期日（YYYY-MM-DD）")

    @model_validator(mode="after")
    def _expiry_needs_stock(self) -> AddItemArgs:
        if self.expiry_date is not None and self.quantity < 1:
            raise ValueError("填到期日時，數量至少要 1")
        return self


class MoveArgs(_Args):
    item_id: UUID = Field(description="物品 ID，來自 search_items")
    place_id: int = Field(ge=1, le=2_147_483_647, description="新的位置，ID 來自 list_places")


class AddShoppingArgs(_Write):
    item_id: UUID | None = Field(default=None, description="已經在清單上的物品請填 ID；沒有登記過的東西改填 name")
    name: str | None = Field(default=None, min_length=1, max_length=200, description="沒有登記過的東西的名稱")
    quantity: int | None = Field(default=None, ge=1, le=MAX_AMOUNT, description="要買幾個")
    unit: str = Field(default="", max_length=32, description="單位；只在填 name 時使用")
    store: str | None = Field(default=None, max_length=100, description="要去哪一家店買")

    @model_validator(mode="after")
    def _one_target(self) -> AddShoppingArgs:
        if (self.item_id is None) == (self.name is None):
            raise ValueError("item_id 與 name 請擇一填寫")
        return self


def _item(row: ItemRead) -> dict[str, Any]:
    return {
        "id": str(row.id), "name": row.name, "quantity": row.quantity, "unit": row.unit,
        "place": row.location.path if row.location else None,
        "expires_on": row.soonest_expiry.isoformat() if row.soonest_expiry else None,
        "remind_below": row.min_quantity, "shared_with_family": row.household_id is not None,
        "can_edit": row.can_edit,
    }


async def _items(session: AsyncSession, user: User, *, page: int = 1, **filters: Any) -> dict[str, Any]:
    args = {"q": None, "category_id": None, "location_id": None, "tag_ids": None, **filters}
    found = await items_service.list_items(session, user.id, page=page, per_page=MAX_ROWS, **args)
    return {"total": found.total, "more": page * MAX_ROWS < found.total, "items": [_item(row) for row in found.items]}


async def search_items(session: AsyncSession, user: User, args: SearchArgs) -> dict[str, Any]:
    return await _items(
        session, user, q=args.keyword.strip() or None, names_only=True, location_id=args.place_id, sort="name_asc", page=args.page,
    )


async def list_low_stock(session: AsyncSession, user: User, _: NoArgs) -> dict[str, Any]:
    return await _items(session, user, low_stock=True, sort="name_asc")


async def list_expiring(session: AsyncSession, user: User, _: NoArgs) -> dict[str, Any]:
    return {
        "today": today_taipei().isoformat(),
        "expired": await _items(session, user, expiry="expired", sort="expiry_asc"),
        "within_7_days": await _items(session, user, expiry="expiring_soon", sort="expiry_asc"),
    }


async def list_running_out(session: AsyncSession, user: User, _: NoArgs) -> dict[str, Any]:
    """只回傳物品與天數；誰在吃、一天吃多少不送出去。"""
    rows = await daily_use_service.running_out(session, user.id, RUNNING_OUT_DAYS)
    return {"items": [
        {"id": str(row.item_id), "name": row.item_name, "days_left": row.days_left} for row in rows[:MAX_ROWS]
    ]}


async def list_places(session: AsyncSession, user: User, _: NoArgs) -> dict[str, Any]:
    return {"places": [
        {
            "id": row["id"], "path": row["path"], "item_count": row["item_count"],
            "shared_with_family": row["household_id"] is not None,
        }
        for row in await locations_service.list_all(session, user.id)
    ]}


def _entry(row: ShoppingEntryRead) -> dict[str, Any]:
    return {
        "id": str(row.id), "item_id": str(row.item_id) if row.item_id else None, "name": row.item_name,
        "quantity": max(row.requested_quantity - row.received_quantity, 0), "unit": row.unit,
        "store": row.store, "status": row.status, "shared_with_family": row.household_id is not None,
    }


async def list_shopping(session: AsyncSession, user: User, _: NoArgs) -> dict[str, Any]:
    found = await shopping_service.view(
        session, user, history=False, offset=0, suggestions_offset=0, limit=MAX_ROWS, focus_item=None,
        scope=None, personal=False, read_only=await visibility_service.is_read_only(session, user.id),
    )
    return {"more": found.has_more, "entries": [_entry(row) for row in found.entries]}


async def list_vouchers(session: AsyncSession, user: User, _: NoArgs) -> dict[str, Any]:
    """條碼與序號等於錢，只在網站上出示。"""
    rows = [row for row in await vouchers_service.list_vouchers(session, user.id) if row.status == "active"]
    return {"total": len(rows), "vouchers": [
        {
            "name": row.name, "store": row.store,
            "expires_on": row.expires_on.isoformat() if row.expires_on else None, "days_left": row.days_left,
            "uses_left": row.uses_total - row.uses_count if row.uses_total is not None else None,
        }
        for row in rows[:MAX_ROWS]
    ]}


async def _adjust(
    session: AsyncSession, user: User, args: UseArgs | RestockArgs, reason: str, expiry: date | None = None,
) -> dict[str, Any]:
    result = await inventory.adjust(
        args.item_id,
        inventory.Adjustment(
            request_id=args.request_id or uuid4(), reason=reason, amount=args.amount, expiry_date=expiry,
        ),
        user=user, session=session,
    )
    item = await household_service.get_item(session, user.id, args.item_id)
    return {
        "name": item.name, "change": result.delta, "quantity": result.quantity, "unit": item.unit,
        "change_id": str(result.id),
    }


async def record_use(session: AsyncSession, user: User, args: UseArgs) -> dict[str, Any]:
    return await _adjust(session, user, args, "use")


async def record_restock(session: AsyncSession, user: User, args: RestockArgs) -> dict[str, Any]:
    return await _adjust(session, user, args, "restock", args.expiry_date)


async def undo_change(session: AsyncSession, user: User, args: UndoArgs) -> dict[str, Any]:
    result = await inventory.undo(args.item_id, args.change_id, user=user, session=session)
    return {"quantity": result.quantity}


async def add_item(session: AsyncSession, user: User, args: AddItemArgs) -> dict[str, Any]:
    body = ItemCreate(
        name=args.name, quantity=args.quantity, unit=args.unit, location_id=args.place_id,
        track_batches=args.expiry_date is not None, expiry_date=args.expiry_date,
    )
    row, _ = await items_service.create_item_idempotent(session, user.id, body, args.request_id or uuid4())
    return _item(row)


async def move_item(session: AsyncSession, user: User, args: MoveArgs) -> dict[str, Any]:
    """只改位置；誰看得到不變（與網站相同）。"""
    return _item(await items_service.update_item(
        session, user.id, args.item_id, ItemUpdate(location_id=args.place_id),
    ))


async def add_to_shopping(session: AsyncSession, user: User, args: AddShoppingArgs) -> dict[str, Any]:
    request_id = args.request_id or uuid4()
    if args.item_id is not None:
        body = ShoppingCreate(item_id=args.item_id, quantity=args.quantity, store=args.store, request_id=request_id)
    else:
        body = ShoppingCreate(
            item_name=args.name, unit=args.unit, quantity=args.quantity, store=args.store, request_id=request_id,
            # 與新增物品同一條規則：只有一個家庭（或偏好設定選過）就給家人看
            household_id=await household_service.default_household_for_item(session, user.id, None),
        )
    return _entry(await shopping_service.create(session, user, body))


@dataclass(frozen=True)
class Tool:
    title: str
    description: str
    args: type[BaseModel]
    run: Callable[[AsyncSession, User, Any], Awaitable[dict[str, Any]]]
    writes: bool = False
    #: 重複執行會再記一次（助理與使用者據此決定要不要再確認）
    repeatable: bool = True


TOOLS: dict[str, Tool] = {
    "search_items": Tool(
        "查物品", "查家裡有沒有某樣東西、放在哪裡、還有多少。其他動作需要的物品 ID 也從這裡取得。",
        SearchArgs, search_items,
    ),
    "list_low_stock": Tool("低庫存", "列出低於提醒數量的物品。", NoArgs, list_low_stock),
    "list_expiring": Tool("快到期", "列出已過期與 7 天內到期的物品。", NoArgs, list_expiring),
    "list_running_out": Tool(
        "快用完", f"依每日用量估算，列出 {RUNNING_OUT_DAYS} 天內會用完的物品，例如保健品。", NoArgs, list_running_out,
    ),
    "list_places": Tool("位置", "列出家裡的位置與 ID。", NoArgs, list_places),
    "list_shopping": Tool("採買清單", "列出還沒買的東西。", NoArgs, list_shopping),
    "list_vouchers": Tool(
        "票券", "列出還能用的折價券、禮券與到期日。條碼不會提供，請使用者到網站出示。", NoArgs, list_vouchers,
    ),
    "record_use": Tool(
        "記錄用掉", "使用者說用掉或吃掉某樣東西時，減少庫存。同名的物品有好幾個時，先問是哪一個。",
        UseArgs, record_use, writes=True, repeatable=False,
    ),
    "record_restock": Tool(
        "記錄補貨", "使用者說補了貨時，增加既有物品的庫存。", RestockArgs, record_restock, writes=True, repeatable=False,
    ),
    "undo_change": Tool(
        "復原數量變更", "復原一筆 record_use 或 record_restock。", UndoArgs, undo_change, writes=True,
    ),
    "add_item": Tool(
        "新增物品", "登記一樣新的物品。先用 search_items 確認還沒有登記過；已經有的用 record_restock。",
        AddItemArgs, add_item, writes=True, repeatable=False,
    ),
    "move_item": Tool("換位置", "把物品改到另一個位置。", MoveArgs, move_item, writes=True),
    "add_to_shopping": Tool(
        "加入採買清單", "把東西加入採買清單，通常家人也看得到。先用 list_shopping 確認清單上還沒有。",
        AddShoppingArgs, add_to_shopping, writes=True, repeatable=False,
    ),
}
