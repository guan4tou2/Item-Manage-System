"""票券：新增、共用、標示已使用與到期提醒。

權限與共用物品相同：能編輯的家人都可以修改與標示已使用；刪除限建立的人與家庭的擁有者、
管理員；給誰看只有建立的人能改。
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from uuid import UUID

from anyio import to_thread
from fastapi import HTTPException
from sqlalchemy import delete as sa_delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import days_left, today_taipei
from app.db.base import _utcnow
from app.models.notification import Notification
from app.models.user import User
from app.models.voucher import Voucher
from app.schemas.voucher import MAX_REMIND_DAYS, VoucherCode, VoucherCreate, VoucherRead, VoucherUpdate
from app.services import audit_service, code_reader, household_service, images_service

LINK = "/vouchers"


def link(voucher_id: UUID) -> str:
    return f"{LINK}/{voucher_id}"


def _visible(user_id: UUID, *, write: bool = False, admin: bool = False):
    return or_(
        Voucher.owner_id == user_id,
        Voucher.household_id.in_(household_service.group_id_query(user_id, write=write, admin=admin)),
    )


def _status(row: Voucher, left: int | None) -> str:
    if row.uses_total is not None and row.uses_count >= row.uses_total:
        return "used"
    return "expired" if left is not None and left < 0 else "active"


async def _read_many(session: AsyncSession, user_id: UUID, rows: list[Voucher]) -> list[VoucherRead]:
    writable = await household_service.group_ids(session, user_id, write=True)
    managed = await household_service.group_ids(session, user_id, admin=True)
    people = {row.owner_id for row in rows} | {row.last_used_by for row in rows if row.last_used_by}
    names = dict((await session.execute(select(User.id, User.username).where(User.id.in_(people)))).all())
    today = today_taipei()
    result = []
    for row in rows:
        left = None if row.expires_on is None else days_left(row.expires_on, today=today)
        mine = row.owner_id == user_id
        result.append(VoucherRead(
            id=row.id, owner_id=row.owner_id, owner_username=names.get(row.owner_id, ""),
            household_id=row.household_id, name=row.name, store=row.store,
            codes=[VoucherCode.model_validate(code) for code in row.codes],
            image_id=row.image_id, note=row.note, expires_on=row.expires_on, days_left=left,
            remind_days=row.remind_days, uses_total=row.uses_total, uses_count=row.uses_count,
            last_used_at=row.last_used_at, last_used_by=names.get(row.last_used_by) if row.last_used_by else None,
            status=_status(row, left),
            can_edit=mine or row.household_id in writable, can_delete=mine or row.household_id in managed,
            created_at=row.created_at, updated_at=row.updated_at,
        ))
    return result


async def _find(
    session: AsyncSession, user_id: UUID, voucher_id: UUID, *,
    write: bool = False, admin: bool = False, for_update: bool = False,
) -> Voucher:
    stmt = select(Voucher).where(Voucher.id == voucher_id, _visible(user_id, write=write, admin=admin))
    if for_update:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    row = await session.scalar(stmt)
    if row is None:
        raise HTTPException(404, "voucher not found")
    return row


async def list_vouchers(session: AsyncSession, user_id: UUID) -> list[VoucherRead]:
    """可以用的在前、快到期的最前面；用過與過期的在後，最近的先列。"""
    rows = await _read_many(session, user_id, list(await session.scalars(select(Voucher).where(_visible(user_id)))))
    active = sorted(
        (row for row in rows if row.status == "active"),
        key=lambda row: (row.expires_on or date.max, row.name, str(row.id)),
    )
    past = sorted((row for row in rows if row.status != "active"), key=lambda row: row.updated_at, reverse=True)
    return active + past


async def get(session: AsyncSession, user_id: UUID, voucher_id: UUID) -> VoucherRead:
    return (await _read_many(session, user_id, [await _find(session, user_id, voucher_id)]))[0]


async def _check_household(session: AsyncSession, user_id: UUID, household_id: UUID | None) -> None:
    if household_id is not None and household_id not in await household_service.group_ids(session, user_id, write=True):
        raise HTTPException(404, "household not found")


async def create(session: AsyncSession, user_id: UUID, body: VoucherCreate) -> VoucherRead:
    fields = body.model_dump(mode="python")
    if "household_id" in body.model_fields_set:
        await _check_household(session, user_id, body.household_id)
    else:
        fields["household_id"] = await household_service.default_household_for_item(session, user_id, None)
    await images_service.claim(session, user_id, body.image_id)
    row = Voucher(owner_id=user_id, **fields)
    session.add(row)
    await session.commit()
    return await get(session, user_id, row.id)


async def edit(session: AsyncSession, user_id: UUID, voucher_id: UUID, body: VoucherUpdate) -> VoucherRead:
    row = await _find(session, user_id, voucher_id, write=True, for_update=True)
    fields = body.model_dump(mode="python", exclude_unset=True)
    for required in ("name", "codes"):
        if required in fields and fields[required] is None:
            raise HTTPException(422, f"{required} cannot be null")
    if "household_id" in fields and fields["household_id"] != row.household_id:
        if row.owner_id != user_id:
            raise HTTPException(403, {"code": "owner_only_fields", "fields": ["household_id"]})
        await _check_household(session, user_id, fields["household_id"])
    replaced = None
    if "image_id" in fields and fields["image_id"] != row.image_id:
        await images_service.claim(session, row.owner_id, fields["image_id"], actor_id=user_id)
        replaced = row.image_id
    if any(key in fields and fields[key] != getattr(row, key) for key in ("expires_on", "remind_days")):
        row.reminded_days = None
        await _drop_notices(session, voucher_id)
    for key, value in fields.items():
        setattr(row, key, value)
    await session.flush()
    await prune_notices(session, [voucher_id])
    await session.commit()
    await images_service.delete_unused(session, replaced)
    return await get(session, user_id, voucher_id)


async def remove(session: AsyncSession, user_id: UUID, voucher_id: UUID) -> None:
    row = await _find(session, user_id, voucher_id, admin=True)
    image_id, name = row.image_id, row.name
    await _drop_notices(session, voucher_id)
    await session.delete(row)
    await audit_service.log(
        session, user_id=user_id, action="voucher.deleted", resource_type="voucher",
        resource_id=str(voucher_id), meta={"name": name},
    )
    await session.commit()
    await images_service.delete_unused(session, image_id)


async def change_uses(
    session: AsyncSession, user_id: UUID, voucher_id: UUID, *, seen: int, step: int,
) -> VoucherRead:
    """標示用了一次（`step=1`）或改回來（`-1`）。

    兩個人在不同櫃檯同時按，只有一個會成功：更新時比對他們看到的次數，另一個回 409 並說明是誰用的。
    """
    row = await _find(session, user_id, voucher_id, write=True)
    if row.uses_total is None:
        raise HTTPException(409, {"code": "voucher_unlimited"})
    target = seen + step
    changed = None
    if 0 <= target <= row.uses_total:
        changed = await session.scalar(
            update(Voucher).where(Voucher.id == voucher_id, Voucher.uses_count == seen).values(
                uses_count=target, updated_at=_utcnow(),
                last_used_at=_utcnow() if step > 0 else None, last_used_by=user_id if step > 0 else None,
            ).returning(Voucher.id).execution_options(synchronize_session=False)
        )
    if changed is None:
        await session.refresh(row)
        by = await session.scalar(select(User.username).where(User.id == row.last_used_by))
        raise HTTPException(409, {
            "code": "voucher_changed", "uses_count": row.uses_count, "by": by,
            "at": row.last_used_at.isoformat() if row.last_used_at else None,
        })
    if target == row.uses_total:
        await _drop_notices(session, voucher_id)
    await audit_service.log(
        session, user_id=user_id, action="voucher.used" if step > 0 else "voucher.unused",
        resource_type="voucher", resource_id=str(voucher_id), meta={"name": row.name, "uses_count": target},
    )
    await session.commit()
    session.expire_all()
    return await get(session, user_id, voucher_id)


async def read_image(session: AsyncSession, user_id: UUID, image_id: UUID) -> list[VoucherCode]:
    image = await images_service.get_visible(session, user_id, image_id)
    if image is None or not image.mime_type.startswith("image/"):
        raise HTTPException(404, "image not found")
    return await to_thread.run_sync(code_reader.read_codes, image.storage_path)


# ---------------------------------------------------------------------------
# 到期提醒
# ---------------------------------------------------------------------------


async def _drop_notices(session: AsyncSession, voucher_id: UUID) -> None:
    await session.execute(sa_delete(Notification).where(Notification.link == link(voucher_id)))


async def prune_notices(session: AsyncSession, voucher_ids: list[UUID]) -> None:
    """改成只有自己看、或有人離開家庭之後：撤下不該再看到它的人手上的通知（不提交）。"""
    rows = (await session.execute(
        select(Voucher.id, Voucher.owner_id, Voucher.household_id).where(Voucher.id.in_(voucher_ids))
    )).all()
    recipients = await household_service.notice_recipients(session, [(owner, home) for _, owner, home in rows])
    for voucher_id, owner, home in rows:
        await session.execute(sa_delete(Notification).where(
            Notification.link == link(voucher_id), Notification.user_id.not_in(recipients[(owner, home)]),
        ))


async def release(session: AsyncSession, shared: list[UUID], owner_id: UUID | None = None) -> None:
    """家庭解散，或 `owner_id` 離開之後：他共用的票券改回只有自己看得到（不提交）。

    `shared` 是變動之前那個家庭共用的票券。
    """
    stmt = update(Voucher).where(Voucher.id.in_(shared))
    if owner_id is not None:
        stmt = stmt.where(Voucher.owner_id == owner_id)
    await session.execute(stmt.values(household_id=None).execution_options(synchronize_session=False))
    await prune_notices(session, shared)


def _when(left: int, day: date) -> str:
    return "今天到期" if left == 0 else f"還有 {left} 天到期（{day.month}/{day.day}）"


async def notify_expiring(session: AsyncSession, day: date) -> tuple[int, int]:
    """每日掃描：進入提醒天數時一次、到期當天再一次；用完的不提醒。看得到的家人都會收到。"""
    from app.services import notifications_service

    rows = list(await session.scalars(
        select(Voucher).where(
            Voucher.expires_on >= day, Voucher.expires_on <= day + timedelta(days=MAX_REMIND_DAYS),
            Voucher.remind_days.is_not(None),
            or_(Voucher.uses_total.is_(None), Voucher.uses_count < Voucher.uses_total),
        ).order_by(Voucher.expires_on, Voucher.name, Voucher.id).with_for_update(skip_locked=True)
    ))
    due: list[tuple[Voucher, int]] = []
    for row in rows:
        left = days_left(row.expires_on, today=day)
        if (left == 0 and row.reminded_days != 0) or (row.reminded_days is None and left <= row.remind_days):
            row.reminded_days = left
            due.append((row, left))
    family = await household_service.notice_recipients(session, [(row.owner_id, row.household_id) for row, _ in due])
    by_user: dict[UUID, list[tuple[UUID, str, str]]] = defaultdict(list)
    for row, left in due:
        for user_id in family[(row.owner_id, row.household_id)]:
            by_user[user_id].append((row.id, row.name, _when(left, row.expires_on)))
    await session.commit()
    for user_id, notices in by_user.items():
        voucher_id, name, when = notices[0]
        one = len(notices) == 1
        await notifications_service.emit(
            session, user_id=user_id, type="expiring_soon",
            title=f"票券「{name}」{when}" if one else f"{len(notices)} 張票券快到期",
            body="記得在到期前使用。" if one else f"最快的是「{name}」，{when}。",
            link=link(voucher_id) if one else LINK,
        )
    return len(due), len(by_user)
