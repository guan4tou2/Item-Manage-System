"""每日用量：粗估什麼時候用完。

沒有人會每吃一顆就按一次「取用」，所以不靠取用紀錄，而是從使用者填的「現在剩多少」往後推：

- 每過一天扣掉每天的用量，最少到 0
- 數量增加（補貨）→ 加上新的份量
- 數量減少（吃完一瓶、送人）→ 剩下的不會多於現有數量裝得下的量。
  減少的那一瓶本來就已經按天扣掉了，不能再扣一次
- 復原的操作當作沒發生

估算只在讀取時計算，不寫回物品數量，也不需要排程。
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Iterable, Optional, Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import TAIPEI, today_taipei
from app.db.base import _utcnow
from app.models.daily_use import DailyUse
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.models.item_history import QuantityLog
from app.schemas.daily_use import DailyUseRead, DailyUseRow, DailyUseWrite, UnfinishedRead
from app.services import household_service, low_stock_service

#: 首頁列出「幾天內會用完」
SOON_DAYS = 14
#: 剩這麼多天時發通知，來得及去買
NOTIFY_DAYS = 7
#: 超過這麼久的預估沒有意義，也避免日期溢位
_MAX_DAYS = 3650


@dataclass(frozen=True)
class Change:
    """一次數量變動。"""

    on: date
    old: int
    new: int
    undo: bool = False


def _day(value: datetime) -> date:
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).astimezone(TAIPEI).date()


def _without_undone(changes: Iterable[Change]) -> list[Change]:
    """復原與它復原的那一次互相抵銷；找不到對象（在起算日之前）時當作一般變動。"""
    kept: list[Change] = []
    for change in changes:
        if change.undo:
            delta = change.new - change.old
            index = next(
                (i for i in range(len(kept) - 1, -1, -1) if kept[i].new - kept[i].old == -delta), None
            )
            if index is not None:
                del kept[index]
                continue
        kept.append(change)
    return kept


def amount_left(
    plan: DailyUse, changes: Sequence[Change], *, quantity: int, today: date
) -> Decimal:
    """今天開始時大約還有多少（以 `dose_unit` 計）。"""
    left, day = plan.remaining, _day(plan.counted_at)
    for change in _without_undone(changes):
        left = max(Decimal(0), left - plan.per_day * max(0, (change.on - day).days))
        day = max(day, change.on)
        if change.new > change.old:
            left += (change.new - change.old) * plan.unit_amount
        else:
            left = min(left, Decimal(change.new * plan.unit_amount))
    left = max(Decimal(0), left - plan.per_day * max(0, (today - day).days))
    return min(left, Decimal(quantity * plan.unit_amount))


def first_unfinished(
    plan: DailyUse, batches: Iterable[tuple[int, Optional[date]]], *, left: Decimal, today: date
) -> Optional[UnfinishedRead]:
    """照這個速度，第一個在到期前用不完的批次。先到期的先用，正在用的也是最早到期的那一批。"""
    rows = sorted(batches, key=lambda row: (row[1] is None, row[1] or date.max))
    later = sum(quantity for quantity, _ in rows) * plan.unit_amount
    for quantity, expiry in rows:
        later -= quantity * plan.unit_amount
        if expiry is None or expiry < today:
            continue  # 已過期的由到期提醒處理
        # 到這一批為止要用掉的量，扣掉到期日當天為止用得掉的量
        through = left - later
        spare = through - plan.per_day * ((expiry - today).days + 1)
        if spare > 0 and through > 0:
            return UnfinishedRead(expiry_date=expiry, amount=float(min(spare, through)))
    return None


def _read(
    plan: DailyUse, item: Item, changes: Sequence[Change],
    batches: Iterable[tuple[int, Optional[date]]], today: date,
) -> DailyUseRead:
    left = amount_left(plan, changes, quantity=item.quantity, today=today)
    days = min(int(left // plan.per_day), _MAX_DAYS)
    return DailyUseRead(
        per_day=float(plan.per_day), dose_unit=plan.dose_unit, unit_amount=plan.unit_amount,
        remaining=float(left), days_left=days, runs_out_on=today + timedelta(days=days),
        counted_on=_day(plan.counted_at),
        unfinished=first_unfinished(plan, batches, left=left, today=today),
    )


async def _read_many(
    session: AsyncSession, rows: Sequence[tuple[DailyUse, Item]], today: date | None = None,
) -> list[tuple[Item, DailyUseRead]]:
    if not rows:
        return []
    ids = [item.id for _, item in rows]
    changes: dict[UUID, list[Change]] = defaultdict(list)
    for log in await session.scalars(
        select(QuantityLog).join(DailyUse, DailyUse.item_id == QuantityLog.item_id)
        .where(QuantityLog.item_id.in_(ids), QuantityLog.created_at > DailyUse.counted_at)
        .order_by(QuantityLog.created_at, QuantityLog.id)
    ):
        changes[log.item_id].append(Change(
            _day(log.created_at), log.old_quantity, log.new_quantity,
            undo=log.reason == "inventory:undo" or (log.reason or "").startswith("merge-undo"),
        ))
    batches: dict[UUID, list[tuple[int, Optional[date]]]] = defaultdict(list)
    for item_id, quantity, expiry in await session.execute(
        select(ItemBatch.item_id, ItemBatch.quantity, ItemBatch.expiry_date)
        .where(ItemBatch.item_id.in_(ids), ItemBatch.quantity > 0)
    ):
        batches[item_id].append((quantity, expiry))
    today = today or today_taipei()
    return [(item, _read(plan, item, changes[item.id], batches[item.id], today)) for plan, item in rows]


async def get(session: AsyncSession, user_id: UUID, item_id: UUID) -> Optional[DailyUseRead]:
    item = await household_service.get_item(session, user_id, item_id)
    plan = await session.get(DailyUse, item.id)
    return None if plan is None else (await _read_many(session, [(plan, item)]))[0][1]


async def put(
    session: AsyncSession, user_id: UUID, item_id: UUID, body: DailyUseWrite
) -> DailyUseRead:
    """設定或更正；每次都以送來的 `remaining` 從今天重新起算。"""
    item = await household_service.get_item(session, user_id, item_id, write=True, for_update=True)
    limit = item.quantity * body.unit_amount
    if body.remaining > limit:
        raise HTTPException(status_code=422, detail={"code": "remaining_exceeds_stock", "max": limit})
    plan = await session.get(DailyUse, item.id)
    if plan is None:
        plan = DailyUse(item_id=item.id)
        session.add(plan)
    plan.per_day, plan.dose_unit, plan.unit_amount = body.per_day, body.dose_unit, body.unit_amount
    plan.remaining, plan.counted_at = body.remaining, _utcnow()
    await session.commit()
    return (await _read_many(session, [(plan, item)]))[0][1]


async def rescale(session: AsyncSession, item: Item, factor: int) -> Optional[DailyUse]:
    """庫存單位換小（1 瓶 → 60 粒）之前呼叫。除不盡時設定不再成立，直接移除。

    回傳的設定要在數量紀錄寫入後把 `counted_at` 往後移，換算才不會被當成補貨。
    """
    plan = await session.get(DailyUse, item.id)
    if plan is None:
        return None
    if plan.unit_amount % factor:
        await session.delete(plan)
        return None
    plan.remaining = Decimal(str((await _read_many(session, [(plan, item)]))[0][1].remaining))
    plan.unit_amount //= factor
    return plan


async def remove(session: AsyncSession, user_id: UUID, item_id: UUID) -> None:
    item = await household_service.get_item(session, user_id, item_id, write=True, for_update=True)
    plan = await session.get(DailyUse, item.id)
    if plan is not None:
        await session.delete(plan)
        await session.commit()


async def running_out(session: AsyncSession, user_id: UUID, within_days: int) -> list[DailyUseRow]:
    """快用完的物品，最急的在前；包含家人共用的。數量已經是 0 的不列（那是缺貨，不是快用完）。"""
    rows = (await session.execute(
        select(DailyUse, Item).join(Item, Item.id == DailyUse.item_id)
        .where(household_service.visible_item(user_id), Item.is_deleted.is_(False), Item.quantity > 0)
    )).all()
    found = [
        DailyUseRow(item_id=item.id, item_name=item.name, **read.model_dump())
        for item, read in await _read_many(session, rows)
        if read.days_left <= within_days
    ]
    return sorted(found, key=lambda row: (row.days_left, row.item_name))


async def notify_running_out(session: AsyncSession, day: date) -> tuple[int, int]:
    """每日掃描：剩不到一週時提醒擁有者與家人一次；補貨之後再快用完會重新提醒。"""
    from app.services import notifications_service

    rows = (await session.execute(
        select(DailyUse, Item).join(Item, Item.id == DailyUse.item_id)
        .where(Item.is_deleted.is_(False), Item.quantity > 0)
        .order_by(DailyUse.item_id).with_for_update(of=DailyUse, skip_locked=True)
    )).all()
    plans = {item.id: plan for plan, item in rows}
    due: list[tuple[Item, DailyUseRead]] = []
    restocked: list[UUID] = []
    for item, read in await _read_many(session, rows, day):
        plan = plans[item.id]
        if read.days_left > NOTIFY_DAYS:
            if plan.notified_on is not None:
                plan.notified_on = None
                restocked.append(item.id)
        elif plan.notified_on is None:
            plan.notified_on = day
            due.append((item, read))
    await low_stock_service.dismiss_for_items(session, restocked, type="running_out")
    due.sort(key=lambda row: (row[1].days_left, row[0].name))
    family = await household_service.notice_recipients(session, [(item.owner_id, item.household_id) for item, _ in due])
    by_user: dict[UUID, list[tuple[UUID, str, DailyUseRead]]] = defaultdict(list)
    for item, read in due:
        for user_id in family[(item.owner_id, item.household_id)]:
            by_user[user_id].append((item.id, item.name, read))
    await session.commit()
    for user_id, notices in by_user.items():
        item_id, name, read = notices[0]
        when = (
            "依每日用量估算，差不多用完了" if read.days_left == 0
            else f"約剩 {read.days_left} 天（{read.runs_out_on.year}/{read.runs_out_on.month}/{read.runs_out_on.day}）"
        )
        one = len(notices) == 1
        await notifications_service.emit(
            session, user_id=user_id, type="running_out",
            title=f"「{name}」快用完了" if one else f"{len(notices)} 件物品快用完了",
            body=when if one else f"最急：{name}，{when}",
            link=f"/items/{item_id}" if one else "/shopping",
        )
    return len(due), len(by_user)
