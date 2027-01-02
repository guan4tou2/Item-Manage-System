"""到期掃描 job（Phase 24）。

流程：候選批次（owner 自有、未刪除、未耗盡、有到期日）→ 依 Asia/Taipei
「今天」判級（`d30`/`d7`/`d0` 首次跨入各一次、補發語義；`expired` 每日至
過期 14 天止）→ 冪等寫入 `expiry_alerts`（UNIQUE 為最後防線）→ 每用戶每
類型最多一則摘要 `emit()`（Phase 23 偏好自動過濾）。共用物品通知擁有者與
看得到它的家人；有共同通知對象的物品一起處理、一起提交，單一家庭失敗不阻斷
其他人；重跑依 dedupe 只補差額。同一個 job 也處理家庭提醒、借出逾期、快用完與票券到期。
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import days_left, today_taipei
from app.models.home import HomeRecord
from app.models.item import Item
from app.models.item_batch import ItemBatch
from app.repositories import expiry_alerts_repository as alerts_repo
from app.services import (
    daily_use_service,
    food_service,
    household_service,
    jobs_service,
    loan_notices,
    notifications_service,
    vouchers_service,
)

logger = logging.getLogger(__name__)

#: 進階級別 → 門檻天數（每批每級只發一次；補發語義）
ADVANCE_LEVEL_DAYS: dict[str, int] = {"d30": 30, "d7": 7, "d0": 0}
EXPIRED_LEVEL = "expired"
#: 過期推播截止：過期 14 天內（含）每日一則；15 天起停止（站內資料保留）
EXPIRED_STOP_DAYS = 14
#: 級別 → 通知偏好類型（d30/d7/d0 共用 expiring_soon）
LEVEL_TYPE: dict[str, str] = {
    "d30": "expiring_soon",
    "d7": "expiring_soon",
    "d0": "expiring_soon",
    EXPIRED_LEVEL: "expired",
}
#: 摘要 deep link（落點：清單到期檢視）
DIGEST_LINK: dict[str, str] = {
    "expiring_soon": "/items?sort=expiry_asc",
    "expired": "/items?expiry=expired&sort=expiry_asc",
}


@dataclass(frozen=True)
class _Candidate:
    batch_id: UUID
    owner_id: UUID
    household_id: UUID | None
    item_name: str
    expiry_date: date


_Entry = tuple[_Candidate, list[str]]
_Recipients = dict[household_service.ItemAudience, list[UUID]]


def _levels_for(expiry_date: date, today: date) -> list[str]:
    """今天應發的級別（未去重既有記錄前）。"""
    remaining = days_left(expiry_date, today=today)
    if remaining < 0:
        return [EXPIRED_LEVEL] if remaining >= -EXPIRED_STOP_DAYS else []
    return [
        level
        for level, threshold in ADVANCE_LEVEL_DAYS.items()
        if remaining <= threshold
    ]


async def _candidates(session: AsyncSession, item_id: UUID | None = None) -> list[_Candidate]:
    opened = select(func.coalesce(func.sum(HomeRecord.remaining_quantity), 0)).where(
        HomeRecord.batch_id == ItemBatch.id, HomeRecord.kind == "opened", HomeRecord.completed_at.is_(None),
    ).correlate(ItemBatch).scalar_subquery()
    stmt = (
        select(ItemBatch.id, Item.owner_id, Item.household_id, Item.name, ItemBatch.expiry_date)
        .join(Item, Item.id == ItemBatch.item_id)
        .where(
            ItemBatch.is_depleted.is_(False),
            ItemBatch.quantity > opened,
            ItemBatch.expiry_date.is_not(None),
            Item.is_deleted.is_(False),
        )
    )
    if item_id is not None:
        stmt = stmt.where(Item.id == item_id)
    return [_Candidate(*row) for row in (await session.execute(stmt)).all()]


async def _pending(
    session: AsyncSession, candidates: list[_Candidate], day: date,
) -> list[_Entry]:
    """今天還沒發過的 (批次, 級別)。"""
    batch_ids = [c.batch_id for c in candidates]
    fired_advance = await alerts_repo.advance_levels_for(session, batch_ids)
    fired_expired = await alerts_repo.expired_on(session, batch_ids, day)
    entries: list[_Entry] = []
    for c in candidates:
        new_levels = [
            level
            for level in _levels_for(c.expiry_date, day)
            if (c.batch_id, level) not in fired_advance
            and not (level == EXPIRED_LEVEL and c.batch_id in fired_expired)
        ]
        if new_levels:
            entries.append((c, new_levels))
    return entries


async def _circles(session: AsyncSession, entries: list[_Entry]) -> list[tuple[list[_Entry], _Recipients]]:
    """把有共同通知對象的物品歸成一組：每個人一種提醒只收一則摘要，且一組一起成功或失敗。"""
    recipients = await household_service.notice_recipients(
        session, [(c.owner_id, c.household_id) for c, _ in entries],
    )
    parent: dict[UUID, UUID] = {}

    def root(user_id: UUID) -> UUID:
        while (above := parent.setdefault(user_id, user_id)) != user_id:
            user_id = above
        return user_id

    for people in recipients.values():
        for user_id in people[1:]:
            parent[root(user_id)] = root(people[0])
    circles: dict[UUID, list[_Entry]] = {}
    for entry in entries:
        circles.setdefault(root(entry[0].owner_id), []).append(entry)
    return [(group, recipients) for group in circles.values()]


async def check_item(session: AsyncSession, item_id: UUID, today: date | None = None) -> int:
    """新增或修改到期日之後立刻檢查這件物品，不必等隔天的排程。

    判級與去重和每日掃描完全相同（同一批同一級只會通知一次），所以排程之後不會重複發。
    失敗只記錄、不影響已經完成的儲存。回傳送出的通知數。
    """
    day = today if today is not None else today_taipei()
    try:
        pending = await _pending(session, await _candidates(session, item_id), day)
        emitted = 0
        for entries, recipients in await _circles(session, pending):
            emitted += (await _process(session, entries, recipients, day))[1]
        if pending:
            await session.commit()
        return emitted
    except Exception:  # noqa: BLE001 — 通知失敗不得讓物品儲存回報錯誤
        await session.rollback()
        logger.exception("expiry check for item %s failed", item_id)
        return 0


async def _due_reminders(session: AsyncSession, day: date) -> tuple[int, int]:
    opened_stock = Item.quantity > 0
    effective_due = food_service.effective_opening_due()
    stmt = (
        select(HomeRecord, Item)
        .join(Item, HomeRecord.item_id == Item.id)
        .outerjoin(ItemBatch, ItemBatch.id == HomeRecord.batch_id)
        .where(
            HomeRecord.completed_at.is_(None), HomeRecord.notified_on.is_(None),
            Item.is_deleted.is_(False), effective_due <= day,
            or_(
                HomeRecord.kind != "opened",
                (opened_stock & or_(HomeRecord.batch_id.is_(None), ItemBatch.quantity > 0)),
            ),
        )
        .order_by(HomeRecord.id).with_for_update(of=HomeRecord, skip_locked=True)
    )
    by_recipient: dict[UUID, int] = {}
    due = (await session.execute(stmt)).all()
    family = await household_service.notice_recipients(session, [(item.owner_id, item.household_id) for _, item in due])
    for row, item in due:
        row.notified_on = day
        recipients = [item.owner_id]
        if row.assignee_id is not None and row.assignee_id in await food_service.assignee_ids(session, item):
            recipients = [row.assignee_id]
        elif row.kind == "opened":
            # 開封期限和到期日一樣，是誰先看到誰處理；保養、保固仍只通知擁有者。
            recipients = family[(item.owner_id, item.household_id)]
        for recipient in recipients:
            by_recipient[recipient] = by_recipient.get(recipient, 0) + 1
    notices = [
        (recipient, f"有 {count} 筆家庭提醒已到期", "請至我的家確認待辦事項。", "/home")
        for recipient, count in by_recipient.items()
    ]
    for notice in notices:
        await food_service.stage_notice(session, *notice)
    if notices:
        await session.commit()
        for notice in notices:
            await food_service.deliver_notice(session, *notice)
    return len(due), len(by_recipient)


async def scan(
    session: AsyncSession, today: date | None = None
) -> jobs_service.JobResult:
    """掃描到期批次並發送摘要；`today` 供測試注入（預設 Asia/Taipei 今天）。"""
    day = today if today is not None else today_taipei()
    result = jobs_service.JobResult()

    try:
        # 限時檢視者的期限是查詢時才判斷的，沒有「到期」事件；每日在這裡收尾。
        if await household_service.detach_lost_taxonomy(session):
            await session.commit()
    except Exception as exc:  # noqa: BLE001 — 不影響到期掃描
        await session.rollback()
        logger.exception("解除失效的位置／分類連結失敗")
        result.errors.append(f"taxonomy: {type(exc).__name__}")
    try:
        result.processed, result.emitted = await _due_reminders(session, day)
    except Exception as exc:
        await session.rollback()
        logger.exception("家庭提醒掃描失敗")
        result.errors.append(f"home: {type(exc).__name__}")
    for label, notify in (
        ("loans", loan_notices.notify_overdue), ("daily-use", daily_use_service.notify_running_out),
        ("vouchers", vouchers_service.notify_expiring),
    ):
        try:
            processed, emitted = await notify(session, day)
            result.processed += processed
            result.emitted += emitted
        except Exception as exc:  # noqa: BLE001 — 不影響其他提醒
            await session.rollback()
            logger.exception("%s 提醒掃描失敗", label)
            result.errors.append(f"{label}: {type(exc).__name__}")
    candidates = await _candidates(session)
    if not candidates:
        return result

    for entries, recipients in await _circles(session, await _pending(session, candidates, day)):
        owner_id = entries[0][0].owner_id
        try:
            created, emitted = await _process(session, entries, recipients, day)
            await session.commit()
        except Exception as exc:  # noqa: BLE001 — 單一用戶失敗不阻斷其他用戶
            await session.rollback()
            logger.exception("expiry-scan 使用者 %s 失敗", owner_id)
            result.errors.append(f"user {owner_id}: {type(exc).__name__}: {exc}")
            continue
        result.processed += created
        result.emitted += emitted

    return result


async def _process(
    session: AsyncSession,
    entries: list[_Entry],
    recipients: _Recipients,
    day: date,
) -> tuple[int, int]:
    """一組物品：寫入 alert 列＋每人每類型一則摘要；回 (新增列數, 摘要數)。"""
    created = 0
    new_by_digest: dict[tuple[UUID, str], list[_Candidate]] = {}
    for c, levels in entries:
        types: set[str] = set()
        for level in levels:
            row = await alerts_repo.create(
                session, batch_id=c.batch_id, level=level, sent_on=day
            )
            if row is not None:
                created += 1
                types.add(LEVEL_TYPE[level])
        for type_key in types:
            for user_id in recipients[(c.owner_id, c.household_id)]:
                new_by_digest.setdefault((user_id, type_key), []).append(c)

    emitted = 0
    for (user_id, type_key), group in new_by_digest.items():
        await notifications_service.emit(
            session,
            user_id=user_id,
            type=type_key,
            title=_digest_title(type_key, len(group)),
            body=_digest_body(type_key, min(group, key=lambda c: c.expiry_date), day),
            link=DIGEST_LINK[type_key],
        )
        emitted += 1
    return created, emitted


def _digest_title(type_key: str, count: int) -> str:
    if type_key == "expired":
        return f"{count} 件物品已過期"
    return f"{count} 件物品即將到期"


def _digest_body(type_key: str, soonest: _Candidate, day: date) -> str:
    remaining = days_left(soonest.expiry_date, today=day)
    if type_key == "expired":
        return f"最急：{soonest.item_name}（已過期 {abs(remaining)} 天）"
    if remaining == 0:
        return f"最急：{soonest.item_name}（今天到期）"
    return f"最急：{soonest.item_name}（剩 {remaining} 天）"


jobs_service.register(
    jobs_service.JobSpec(
        name="expiry-scan",
        run=scan,
        thresholds={
            "advance_days": list(ADVANCE_LEVEL_DAYS.values()),
            "expired_stop_days": EXPIRED_STOP_DAYS,
        },
    )
)
