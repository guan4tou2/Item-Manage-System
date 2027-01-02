"""一人一罐：推算每個人開封中的那一罐、空罐與備用罐。

庫存數量包含三種罐子：大家開封中的、已經吃完但還沒從數量扣掉的空罐、還沒開的備用罐。
沒有人會每天打卡，所以全部用推算的：

- 某個人的那罐吃完時自動接一罐備用的；沒有備用就停在 0，補貨後再接上
- 「取用」多半是有人吃完一罐：先扣掉推算出的空罐；沒有空罐時，視為剩最少的那個人提早吃完
- 丟棄、過期扣的是備用罐；直接改小數量則先當作清掉空罐
- 指定替誰開新的一罐時，那個人從滿罐重新起算

只做計算，不讀寫資料庫。
"""
from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from itertools import chain, repeat
from typing import Iterable, Iterator, Optional, Sequence
from uuid import UUID

#: 超過這麼久的預估沒有意義，也避免日期溢位
MAX_DAYS = 3650
_ZERO = Decimal(0)
_DISCARD = {"inventory:expired", "inventory:damaged", "inventory:waste"}


@dataclass(frozen=True)
class Change:
    """一次數量變動。"""

    on: date
    old: int
    new: int
    undo: bool = False
    reason: str = ""
    #: 指定替誰開了新的一罐
    person: Optional[UUID] = None


@dataclass
class Bottle:
    """某個人開封中的那一罐。"""

    person: UUID
    per_day: Decimal
    left: Decimal
    #: `left` 是這一天開始時的量
    day: date
    #: 推算吃完、但還算在庫存數量裡的空罐
    empties: int = 0
    #: 手上沒有罐子，等補貨
    dry: bool = False

    def out(self) -> date:
        """第一個不夠吃的日子。"""
        return self.day + timedelta(days=min(int(self.left // self.per_day), MAX_DAYS))


@dataclass
class Shelf:
    size: int
    bottles: list[Bottle]
    spares: int = 0

    @property
    def held(self) -> int:
        return sum(bottle.empties + (not bottle.dry) for bottle in self.bottles)

    def total(self) -> Decimal:
        return sum((b.left for b in self.bottles), _ZERO) + self.spares * self.size

    def can_open(self, bottle: Bottle) -> bool:
        return self.spares > 0 or (bottle.empties > 0 and not bottle.dry)

    def next_out(self) -> Optional[Bottle]:
        return min((b for b in self.bottles if not b.dry), key=Bottle.out, default=None)

    def finish(self, bottle: Bottle) -> bool:
        """`bottle` 這一罐吃完：有備用就接上（回傳 True），剩下不到一天份的也帶過去。"""
        out = bottle.out()
        bottle.left -= bottle.per_day * (out - bottle.day).days
        bottle.day = out
        bottle.empties += 1
        if self.spares:
            self.spares -= 1
            bottle.left += self.size
            return True
        bottle.left, bottle.dry = _ZERO, True
        return False

    def run(self, until: date) -> None:
        """推進到 `until` 這一天開始時。"""
        while (bottle := self.next_out()) is not None and bottle.out() < until:
            self.finish(bottle)
        for bottle in self.bottles:
            if not bottle.dry and bottle.day < until:
                bottle.left -= bottle.per_day * (until - bottle.day).days
                bottle.day = until

    def refill(self, on: date) -> None:
        """有備用罐時，讓沒有罐子的人接上，等最久的先。"""
        for bottle in sorted((b for b in self.bottles if b.dry), key=lambda b: b.day):
            if not self.spares:
                return
            self.spares -= 1
            bottle.left, bottle.day, bottle.dry = Decimal(self.size), on, False

    def open_for(self, bottle: Bottle, on: date) -> None:
        if bottle.empties and not bottle.dry:
            bottle.empties -= 1  # 已經推算接上新的一罐，這裡只是把空罐扣掉
        else:
            bottle.empties = max(0, bottle.empties - 1)
            self.spares = max(0, self.spares - 1)
        bottle.left, bottle.day, bottle.dry = Decimal(self.size), on, False

    def take(self, on: date, reason: str) -> None:
        """數量少了一罐，沒有說是誰的。"""
        emptied = max(self.bottles, key=lambda b: b.empties)
        if self.spares and (reason in _DISCARD or (not emptied.empties and reason != "inventory:use")):
            self.spares -= 1
        elif emptied.empties:
            emptied.empties -= 1
        elif (bottle := min((b for b in self.bottles if not b.dry), key=lambda b: b.left, default=None)) is None:
            return
        elif self.spares:
            self.open_for(bottle, on)
        else:
            bottle.left, bottle.day, bottle.dry = _ZERO, on, True

    def apply(self, change: Change) -> None:
        self.run(change.on)
        delta = change.new - change.old
        if delta > 0:
            self.spares += delta
            self.refill(change.on)
        elif (owner := next((b for b in self.bottles if b.person == change.person), None)) and delta == -1:
            self.open_for(owner, change.on)
        else:
            for _ in range(min(-delta, self.spares + self.held)):
                self.take(change.on, change.reason)


def shelf_on(
    today: date, *, size: int, bottles: list[Bottle], changes: Sequence[Change], quantity: int,
) -> Shelf:
    """從使用者填的量與之後的數量變動，推算今天開始時架上的樣子。"""
    shelf = Shelf(size, bottles)
    started = min((b.day for b in bottles), default=today)
    shelf.spares = max(0, (changes[0].old if changes else quantity) - shelf.held)
    shelf.refill(started)
    for change in changes:
        shelf.apply(change)
    shelf.run(today)
    # 以實際數量為準（例如沒有留下紀錄的變動）
    shelf.spares = max(0, quantity - shelf.held)
    shelf.refill(today)
    return shelf


@dataclass(frozen=True)
class Forecast:
    days: int
    #: 最先沒得吃的人
    person: Optional[UUID]
    #: 第一批到期前吃不完的量
    expiry: Optional[date] = None
    unfinished: Decimal = _ZERO


def forecast(shelf: Shelf, batches: Iterable[tuple[int, Optional[date]]], today: date) -> Forecast:
    """備用罐都用上之後，哪一天開始有人沒得吃。先到期的先用。"""
    shelf = deepcopy(shelf)
    rows = sorted(batches, key=lambda row: (row[1] is None, row[1] or date.max))
    expiries: Iterator[Optional[date]] = chain(
        chain.from_iterable(repeat(expiry, quantity) for quantity, expiry in rows), repeat(None),
    )
    for _ in range(sum(b.empties for b in shelf.bottles)):
        next(expiries)
    worst: Optional[tuple[date, Decimal]] = None

    def check(bottle: Bottle, amount: Decimal) -> None:
        nonlocal worst
        expiry = next(expiries)
        if expiry is None or expiry < today:
            return  # 已過期的由到期提醒處理
        left = min(amount, amount - bottle.per_day * ((expiry - bottle.day).days + 1))
        if left > 0 and (worst is None or expiry < worst[0]):
            worst = (expiry, left)

    for bottle in sorted((b for b in shelf.bottles if not b.dry), key=Bottle.out):
        check(bottle, bottle.left)
    limit = today + timedelta(days=MAX_DAYS)
    short = next((b for b in shelf.bottles if b.dry), None)
    while short is None:
        bottle = shelf.next_out()
        if bottle is None or bottle.out() >= limit:
            break
        if shelf.finish(bottle):
            check(bottle, Decimal(shelf.size))
        else:
            short = bottle
    days = MAX_DAYS if short is None else max(0, (short.day - today).days)
    return Forecast(days, short.person if short else None, *(worst or (None, _ZERO)))
