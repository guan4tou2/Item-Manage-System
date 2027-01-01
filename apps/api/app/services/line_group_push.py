"""LINE 群組摘要推播（Phase 55）。job 名稱：`line-group-digest`。

可見性：摘要只由「綁定家庭群組共享的資料」組成（`household_id == 該群組` 的
物品、批次與採買項目），這些資料對群組每一位有效成員原本就可見。個人通知
（`notifications`）可能涉及私人物品，因此**不**轉送到群組；也不含成本與備註。

額度：push 對群組以成員數計費（5 人群組推一次＝5 則），所以——
- 只送摘要、每個摘要日最多一則；
- 沒有內容不送；內容與上次送出的相同且未滿 `REPEAT_AFTER` 不重送；
- 送出前查剩餘額度與群組人數，額度不足就略過並記錄 `quota`；
- 每群可設定 每日／每週（週一）／關閉 與時間。
"""
from __future__ import annotations

import logging
from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import TAIPEI
from app.config import get_settings
from app.db.base import _utcnow
from app.models.group import Group
from app.models.line_bot import LineGroupLink
from app.services import jobs_service, line_api, line_commands

logger = logging.getLogger(__name__)

JOB_NAME = "line-group-digest"
#: 摘要每區塊最多列出的筆數
SECTION_LINES = 5
#: 相同內容至少隔這麼久才重送
REPEAT_AFTER = timedelta(days=6, hours=12)
#: 每週模式的推播日（0＝週一）
WEEKLY_WEEKDAY = 0


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def build_digest(
    session: AsyncSession, group: Group, today: date
) -> tuple[str, str] | None:
    """組出（訊息文字, 內容雜湊）；沒有任何待辦時回傳 `None`。"""
    scope = line_commands.group_scope(group.id, group.name)
    sections = [
        ("即將到期", await line_commands.expiring_section(session, scope, SECTION_LINES, today)),
        ("低庫存", await line_commands.low_section(session, scope, SECTION_LINES)),
        ("待採買", await line_commands.shopping_section(session, scope, SECTION_LINES)),
    ]
    blocks: list[str] = []
    for title, section in sections:
        if section.total == 0:
            continue
        lines = [f"{title}（{section.total}）", *section.lines]
        if section.total > len(section.lines):
            lines.append(f"…另有 {section.total - len(section.lines)} 項")
        blocks.append("\n".join(lines))
    if not blocks:
        return None
    body = "\n\n".join(blocks)
    base = get_settings().public_web_url.rstrip("/")
    text = f"【{group.name}】家庭物品摘要 {today.month}/{today.day}\n\n{body}\n\n輸入 /說明 查看查詢指令"
    if base:
        text += f"\n{base}"
    return line_api.clip(text), sha256(body.encode()).hexdigest()


def _due_day(link: LineGroupLink, now: datetime) -> date | None:
    """現在應處理的摘要日；還沒到時間、今天不是推播日或已處理過回傳 `None`。"""
    if link.push_mode not in ("daily", "weekly"):
        return None
    local = now.astimezone(TAIPEI)
    at = time(link.digest_time // 60, link.digest_time % 60)
    if local.time() < at:
        return None
    day = local.date()
    if link.push_mode == "weekly" and day.weekday() != WEEKLY_WEEKDAY:
        return None
    if link.last_digest_on is not None and link.last_digest_on >= day:
        return None
    return day


async def _run_for_link(session: AsyncSession, link_id: UUID, now: datetime) -> bool:
    link = await session.scalar(
        select(LineGroupLink).where(LineGroupLink.id == link_id)
        .with_for_update().execution_options(populate_existing=True)
    )
    if link is None:
        return False
    day = _due_day(link, now)
    if day is None:
        return False
    group = await session.get(Group, link.group_id)
    if group is None:
        return False
    digest = await build_digest(session, group, day)
    # 先佔用這個摘要日再對外送出，重複執行不會重送。
    link.last_digest_on = day
    if digest is None:
        link.last_push_status = "empty"
        await session.commit()
        return False
    text, content_hash = digest
    if (
        link.last_push_hash == content_hash
        and link.last_pushed_at is not None
        and now - _aware(link.last_pushed_at) < REPEAT_AFTER
    ):
        link.last_push_status = "unchanged"
        await session.commit()
        return False
    line_group_id = link.line_group_id
    await session.commit()

    remaining = await line_api.quota_remaining()
    members = await line_api.group_member_count(line_group_id) if remaining is not None else None
    if remaining is not None and remaining < (members if members is not None else 1):
        link.last_push_status = "quota"
        await session.commit()
        logger.warning("line group digest skipped: monthly quota exhausted")
        return False

    delivered = await line_api.push_text(line_group_id, text)
    link.last_push_status = "sent" if delivered else "failed"
    if delivered:
        link.last_pushed_at = now
        link.last_push_hash = content_hash
    await session.commit()
    if not delivered:
        raise RuntimeError("line group digest delivery failed")
    return True


async def run_group_digest(
    session: AsyncSession, _today: date, *, now: datetime | None = None
) -> jobs_service.JobResult:
    outcome = jobs_service.JobResult()
    if not line_api.configured():
        return outcome
    now = now or _utcnow()
    link_ids = list(
        await session.scalars(select(LineGroupLink.id).where(LineGroupLink.push_mode != "off"))
    )
    for link_id in link_ids:
        outcome.processed += 1
        try:
            if await _run_for_link(session, link_id, now):
                outcome.emitted += 1
        except Exception as error:  # noqa: BLE001 — 單一群組失敗不影響其他群組
            logger.exception("line group digest failed for link %s", link_id)
            outcome.errors.append(type(error).__name__)
        finally:
            await session.rollback()
    return outcome


jobs_service.register(jobs_service.JobSpec(name=JOB_NAME, run=run_group_digest))
