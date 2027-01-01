"""LINE bot 指令：解析「是否在對 bot 說話」與查詢結果文字（Phase 55）。

呼叫慣例（避免洗版家庭聊天）：

- 群組內只回應 (a) 以 `/`（或全形 `／`）開頭的訊息，或 (b) @提及 bot 的訊息。
  其餘訊息一律不回應、不留任何紀錄。`/` 開頭但不是已知指令也不回應
  （可能是別的 bot 或純聊天）；@提及但看不懂才回一則簡短說明。
- 一對一聊天全部視為對 bot 說話，`/` 可省略。

查詢範圍由呼叫端以 `Scope` 傳入：群組內固定為「綁定家庭群組共享的資料」
（`household_id == 該群組`），不含任何人的私人物品，也不含成本與備註。
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from unicodedata import normalize
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import EXPIRING_SOON_DAYS, today_taipei
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.shopping import ShoppingEntry
from app.repositories.item_aliases_repository import alias_match
from app.services import household_service, items_service

#: 每個指令最多列出的筆數；超過以「另有 N 項」收尾
MAX_LINES = 10
#: 關鍵字長度上限
MAX_KEYWORD = 40
#: 已過期多久內仍列入「即將到期」（比照到期掃描的停止門檻）
EXPIRED_WINDOW_DAYS = 14
#: 不再需要購買的採買狀態（已購買待入庫、已入庫、已取消）；其餘都列為待採買
DONE_SHOPPING = ("purchased", "received", "cancelled")

_ALIASES: dict[str, tuple[str, ...]] = {
    "bind": ("綁定", "绑定", "bind"),
    "find": ("查詢", "查", "找", "搜尋", "find"),
    "low": ("低庫存", "庫存不足", "缺貨", "low"),
    "expiring": ("即將到期", "快過期", "快到期", "到期", "expiring"),
    "shopping": ("採買", "購物清單", "待買", "買什麼", "shopping"),
    "help": ("說明", "幫助", "指令", "help", "?", "？"),
}
#: 需要參數的指令；其餘指令必須整句相符才成立
_WITH_ARG = frozenset({"bind", "find"})

HELP_TEXT = (
    "可用指令（群組內請以 / 開頭，或 @我）：\n"
    "/查 關鍵字　查物品放在哪、還有多少\n"
    "/低庫存　低於提醒數量的物品\n"
    "/即將到期　7 天內到期與已過期的物品\n"
    "/採買　還沒買的採買項目\n"
    "/說明　顯示這份說明\n"
    "查詢結果只包含這個家庭群組共享的物品。"
)


@dataclass(frozen=True)
class Command:
    name: str  # bind | find | low | expiring | shopping | help | unknown
    arg: str = ""
    #: 是否由 @提及觸發（影響未知指令是否回覆）
    mentioned: bool = False


@dataclass(frozen=True)
class Scope:
    """查詢可見範圍。`item`／`shopping` 是 SQLAlchemy 條件式。"""

    item: Any
    shopping: Any
    label: str


def group_scope(group_id: UUID, name: str) -> Scope:
    return Scope(
        item=Item.household_id == group_id,
        shopping=ShoppingEntry.household_id == group_id,
        label=name,
    )


def personal_scope(user_id: UUID) -> Scope:
    groups = household_service.group_id_query(user_id)
    return Scope(
        item=household_service.visible_item(user_id),
        shopping=or_(ShoppingEntry.owner_id == user_id, ShoppingEntry.household_id.in_(groups)),
        label="我的物品",
    )


def _strip_self_mentions(text: str, mention: dict | None) -> tuple[str, bool]:
    """移除 @bot 的文字片段；回傳（剩餘文字, 是否提及 bot）。"""
    spans: list[tuple[int, int]] = []
    for entry in (mention or {}).get("mentionees") or []:
        if not isinstance(entry, dict) or entry.get("isSelf") is not True:
            continue
        index, length = entry.get("index"), entry.get("length")
        if isinstance(index, int) and isinstance(length, int) and index >= 0 and length > 0:
            spans.append((index, length))
    if not spans:
        return text, False
    # index／length 以 UTF-16 code unit 計；轉成 UTF-16 後再切。
    raw = text.encode("utf-16-le")
    for index, length in sorted(spans, reverse=True):
        raw = raw[: index * 2] + raw[(index + length) * 2 :]
    return raw.decode("utf-16-le", errors="ignore"), True


def parse(text: str, *, in_group: bool, mention: dict | None = None) -> Command | None:
    """解析訊息；`None` 代表「不是在對 bot 說話」，呼叫端不得回覆。"""
    body, mentioned = _strip_self_mentions(text or "", mention)
    body = normalize("NFKC", body).strip()
    slash = body.startswith("/")
    if slash:
        body = body[1:].strip()
    if in_group and not (slash or mentioned):
        return None
    if not body:
        return Command("help", mentioned=mentioned) if (mentioned or not in_group) else None
    lowered = body.casefold()
    for name, aliases in _ALIASES.items():
        for alias in aliases:
            if not lowered.startswith(alias.casefold()):
                continue
            rest = body[len(alias) :].strip(" :：　")
            if name in _WITH_ARG:
                return Command(name, rest, mentioned)
            if not rest:
                return Command(name, "", mentioned)
    return Command("unknown", body, mentioned)


def _qty(quantity: int, unit: str | None) -> str:
    return f"{quantity}{(' ' + unit) if unit else ''}"


def _more(total: int, shown: int) -> list[str]:
    return [f"…另有 {total - shown} 項，請到 IMS 查看"] if total > shown else []


def _md(day: date) -> str:
    return f"{day.month}/{day.day}"


@dataclass(frozen=True)
class Section:
    total: int
    lines: list[str]


async def find_section(session: AsyncSession, scope: Scope, keyword: str, limit: int) -> Section:
    match = or_(Item.name.icontains(keyword, autoescape=True), alias_match(keyword))
    criteria = (Item.is_deleted.is_(False), scope.item, match)
    total = await session.scalar(select(func.count(Item.id)).where(*criteria)) or 0
    items = list(
        await session.scalars(
            select(Item).where(*criteria).order_by(Item.name, Item.id).limit(limit)
        )
    )
    paths = await items_service.paths_for_items(session, items)
    lines = [
        f"・{item.name}：{_qty(item.quantity, item.unit)}｜"
        f"{paths.get(item.location_id) or '未指定位置'}"
        for item in items
    ]
    return Section(total, lines)


async def low_section(session: AsyncSession, scope: Scope, limit: int) -> Section:
    criteria = (
        Item.is_deleted.is_(False), scope.item,
        Item.min_quantity.is_not(None), Item.quantity < Item.min_quantity,
    )
    total = await session.scalar(select(func.count(Item.id)).where(*criteria)) or 0
    items = await session.scalars(
        select(Item).where(*criteria).order_by(Item.name, Item.id).limit(limit)
    )
    lines = [
        f"・{item.name}：剩 {_qty(item.quantity, item.unit)}（提醒數量 {item.min_quantity}）"
        for item in items
    ]
    return Section(total, lines)


async def expiring_section(
    session: AsyncSession, scope: Scope, limit: int, today: date
) -> Section:
    criteria = (
        Item.is_deleted.is_(False), scope.item,
        ItemBatch.is_depleted.is_(False), ItemBatch.quantity > 0,
        ItemBatch.expiry_date.is_not(None),
        ItemBatch.expiry_date <= today + timedelta(days=EXPIRING_SOON_DAYS),
        ItemBatch.expiry_date >= today - timedelta(days=EXPIRED_WINDOW_DAYS),
    )
    base = select(ItemBatch, Item).join(Item, Item.id == ItemBatch.item_id).where(*criteria)
    total = await session.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = (
        await session.execute(base.order_by(ItemBatch.expiry_date, Item.name, ItemBatch.id).limit(limit))
    ).all()
    lines = []
    for batch, item in rows:
        state = "已過期" if batch.expiry_date < today else "到期"
        lines.append(
            f"・{item.name} ×{_qty(batch.quantity, item.unit)}：{_md(batch.expiry_date)} {state}"
        )
    return Section(total, lines)


async def shopping_section(session: AsyncSession, scope: Scope, limit: int) -> Section:
    criteria = (scope.shopping, ShoppingEntry.status.not_in(DONE_SHOPPING))
    total = await session.scalar(select(func.count(ShoppingEntry.id)).where(*criteria)) or 0
    entries = await session.scalars(
        select(ShoppingEntry).where(*criteria)
        .order_by(ShoppingEntry.updated_at.desc(), ShoppingEntry.id).limit(limit)
    )
    lines = []
    for entry in entries:
        remaining = max(entry.requested_quantity - (entry.received_quantity or 0), 0)
        store = f"（{entry.store}）" if entry.store else ""
        lines.append(f"・{entry.item_name} ×{_qty(remaining, entry.unit)}{store}")
    return Section(total, lines)


def _render(title: str, section: Section, empty: str) -> str:
    if section.total == 0:
        return empty
    return "\n".join([f"{title}（{section.total}）", *section.lines, *_more(section.total, len(section.lines))])


async def answer(
    session: AsyncSession, scope: Scope, command: Command, *, today: date | None = None
) -> str:
    """執行查詢指令並回傳回覆文字（已套用筆數上限）。"""
    if command.name == "find":
        keyword = command.arg[:MAX_KEYWORD].strip()
        if not keyword:
            return "請在「/查」後面加上關鍵字，例如：/查 牛奶"
        section = await find_section(session, scope, keyword, MAX_LINES)
        return _render(f"【{scope.label}】「{keyword}」", section, f"【{scope.label}】找不到「{keyword}」。")
    if command.name == "low":
        section = await low_section(session, scope, MAX_LINES)
        return _render(f"【{scope.label}】低庫存", section, f"【{scope.label}】目前沒有低庫存的物品。")
    if command.name == "expiring":
        section = await expiring_section(session, scope, MAX_LINES, today or today_taipei())
        return _render(
            f"【{scope.label}】即將到期", section,
            f"【{scope.label}】{EXPIRING_SOON_DAYS} 天內沒有到期的物品。",
        )
    if command.name == "shopping":
        section = await shopping_section(session, scope, MAX_LINES)
        return _render(f"【{scope.label}】待採買", section, f"【{scope.label}】目前沒有待採買的項目。")
    return HELP_TEXT
