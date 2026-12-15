from datetime import UTC, datetime
from unittest.mock import AsyncMock

from sqlalchemy import select

from app.models.notification import Notification
from app.models.notification_schedule import NotificationSchedule
from app.models.user import User
from app.services import external_notifications, notification_schedule_service as svc
from tests.test_items_idempotency import login


async def test_quiet_hours_preserve_urgent_and_personal_preferences(client, db_session, monkeypatch):
    headers = await login(client, "quiet_hours")
    other = await login(client, "quiet_other")
    user_id = await db_session.scalar(select(User.id).where(User.username == "quiet_hours"))
    target = "/api/notifications/schedule"
    assert (await client.get(target, headers=headers)).json()["quiet_start"] is None
    assert (await client.put(target, headers=headers, json={"timezone": "Mars/Olympus"})).status_code == 422
    assert (await client.put(target, headers=headers, json={"quiet_start": "22:30"})).status_code == 422
    value = await client.put(target, headers=headers, json={
        "timezone": "Asia/Taipei", "quiet_start": "22:00", "quiet_end": "07:00", "digest_time": "08:00",
    })
    assert value.status_code == 200, value.text
    assert (await client.get(target, headers=other)).json()["digest_time"] is None
    midnight = datetime(2026, 12, 12, 16, 0, tzinfo=UTC)
    day = datetime(2026, 12, 12, 0, 0, tzinfo=UTC)
    assert not await svc.external_allowed(db_session, user_id, "low_stock", now=midnight)
    for kind in ("expired", "loan_overdue", "system.welcome", "group_invite", "system.delivery_test"):
        assert await svc.external_allowed(db_session, user_id, kind, now=midnight)
    assert await svc.external_allowed(db_session, user_id, "low_stock", now=day)
    monkeypatch.setattr(svc, "_utcnow", lambda: midnight)
    email = AsyncMock(return_value=True)
    monkeypatch.setattr(external_notifications, "deliver_email", email)
    args = {"user_id": user_id, "title": "Test", "body": "Test", "link": None}
    assert await external_notifications.deliver_all(db_session, **args, type="low_stock") == {}
    email.assert_not_awaited()
    assert (await external_notifications.deliver_all(db_session, **args, type="system.welcome"))["email"]
    email.assert_awaited_once()


async def test_digest_is_deduplicated_aligned_to_local_time_and_respects_prefs(client, db_session, monkeypatch):
    headers = await login(client, "digest_member")
    user_id = await db_session.scalar(select(User.id).where(User.username == "digest_member"))
    db_session.add(NotificationSchedule(
        user_id=user_id, timezone="Asia/Taipei", quiet_start=22 * 60, quiet_end=9 * 60,
        digest_time=8 * 60, digest_channel="in_app", enabled_at=datetime(2026, 12, 10, 0, tzinfo=UTC),
    ))
    db_session.add_all([
        Notification(user_id=user_id, type="low_stock", title="Low stock", created_at=datetime(2026, 12, 11, 12, tzinfo=UTC)),
        Notification(user_id=user_id, type="loan_returned", title="Loan", created_at=datetime(2026, 12, 11, 12, tzinfo=UTC)),
        Notification(user_id=user_id, type="expired", title="Read", created_at=datetime(2026, 12, 11, 12, tzinfo=UTC),
                     read_at=datetime(2026, 12, 11, 13, tzinfo=UTC)),
    ])
    await db_session.commit()
    disabled = await client.put("/api/notifications/preferences", headers=headers, json={
        "updates": [{"type": "loan_returned", "channel": "in_app", "enabled": False}],
    })
    assert disabled.status_code == 200
    day = datetime(2026, 12, 12, 0, 30, tzinfo=UTC)
    assert (await svc.run_digest(db_session, day.date(), now=day)).emitted == 0
    later = datetime(2026, 12, 12, 1, 1, tzinfo=UTC)
    assert (await svc.run_digest(db_session, later.date(), now=later)).emitted == 1
    assert (await svc.run_digest(db_session, later.date(), now=later)).emitted == 0
    result = await db_session.scalar(select(Notification).where(Notification.type == svc.DIGEST_TYPE))
    assert result.title == "每日摘要 · 1 則未讀"
    assert result.body == "庫存 1"
    assert result.link == "/notifications"


async def test_digest_job_endpoint_uses_existing_admin_scheduler(client, db_session, monkeypatch):
    from sqlalchemy import update

    admin = await login(client, "digest_job_admin")
    standard = await login(client, "digest_standard")
    await db_session.execute(update(User).where(User.username == "digest_job_admin").values(is_admin=True))
    user_id = await db_session.scalar(select(User.id).where(User.username == "digest_standard"))
    db_session.add(NotificationSchedule(
        user_id=user_id, timezone="UTC", digest_time=8 * 60, digest_channel="in_app",
        enabled_at=datetime(2026, 12, 10, tzinfo=UTC),
    ))
    db_session.add(Notification(
        user_id=user_id, type="low_stock", title="Private item",
        created_at=datetime(2026, 12, 11, 14, tzinfo=UTC),
    ))
    await db_session.commit()
    monkeypatch.setattr(svc, "_utcnow", lambda: datetime(2026, 12, 12, 8, 2, tzinfo=UTC))
    endpoint = "/api/jobs/notification-digest/run"
    assert (await client.post(endpoint, headers=standard)).status_code == 403
    first = await client.post(endpoint, headers=admin)
    assert first.status_code == 200, first.text
    assert first.json() == {"job": "notification-digest", "status": "succeeded", "processed": 1, "emitted": 1}
    retry = await client.post(endpoint, headers=admin)
    assert retry.status_code == 200
    assert retry.json()["emitted"] == 0
    assert (await client.get("/api/jobs/notification-digest/status", headers=standard)).status_code == 200
