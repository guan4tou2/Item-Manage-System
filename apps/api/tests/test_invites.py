"""Phase 54：註冊模式與邀請。所有帳密、token 都是測試用的假值。"""
from __future__ import annotations

import logging
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.config import Settings, get_settings
from app.db.base import _utcnow
from app.models.favorite_audit_token import AuditLog
from app.models.group import GroupMember
from app.models.oauth import Invite
from app.models.user import User
from app.services import invite_service

PASSWORD = "fake-pass-1234"


@pytest.fixture
def settings_env(monkeypatch):
    def apply(**env: str) -> None:
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        get_settings.cache_clear()

    get_settings.cache_clear()
    yield apply
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.fixture
def invite_mode(settings_env):
    settings_env(REGISTRATION_MODE="invite")


def _body(name: str, **extra) -> dict:
    return {"email": f"{name}@example.com", "username": name, "password": PASSWORD, **extra}


async def _register(client, name: str, **extra):
    return await client.post("/api/auth/register", json=_body(name, **extra))


async def _admin(client) -> dict:
    """invite 模式下第一個帳號就是管理員。"""
    resp = await _register(client, "owner")
    assert resp.status_code == 201, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


async def _invite(client, headers, **body) -> dict:
    resp = await client.post("/api/admin/invites", json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


# --- 預設值 ----------------------------------------------------------------


def test_registration_mode_defaults_to_invite_in_every_environment(monkeypatch):
    # 安全預設：自架者常保留 ENVIRONMENT=dev 就對外開放，所以不看環境，一律邀請制。
    monkeypatch.delenv("REGISTRATION_MODE", raising=False)
    secret = "0123456789abcdef0123456789abcdef"
    assert Settings(environment="dev", _env_file=None).registration_mode == "invite"
    assert Settings(environment="dev", registration_mode="open", _env_file=None).registration_mode == "open"
    assert (
        Settings(environment="production", jwt_secret=secret, _env_file=None).registration_mode
        == "invite"
    )
    assert (
        Settings(
            environment="production", jwt_secret=secret, registration_mode="open", _env_file=None
        ).registration_mode
        == "open"
    )
    assert Settings(environment="dev", registration_mode="invite", _env_file=None).registration_mode == "invite"


async def test_open_mode_registers_without_invite_and_is_not_admin(client):
    resp = await _register(client, "alice")
    assert resp.status_code == 201
    assert resp.json()["user"]["is_admin"] is False
    options = (await client.get("/api/auth/options")).json()
    assert options == {"providers": [], "registration_mode": "open", "invite_required": False}


# --- invite 模式 -----------------------------------------------------------


async def test_first_account_bootstraps_as_admin_then_invite_is_required(client, invite_mode):
    options = (await client.get("/api/auth/options")).json()
    assert options["registration_mode"] == "invite"
    assert options["invite_required"] is False  # 還沒有任何帳號

    first = await _register(client, "owner")
    assert first.status_code == 201
    assert first.json()["user"]["is_admin"] is True

    assert (await client.get("/api/auth/options")).json()["invite_required"] is True
    second = await _register(client, "bob")
    assert second.status_code == 403
    assert second.json()["detail"] == "invite_required"


async def test_invalid_invite_is_rejected_without_creating_account(client, invite_mode, db_session):
    await _admin(client)
    for token in ("nope", "A" * 43):
        resp = await _register(client, "bob", invite_token=token)
        assert resp.status_code == 403
        assert resp.json()["detail"] == "invite_invalid"
    names = (await db_session.execute(select(User.username))).scalars().all()
    assert names == ["owner"]


async def test_valid_invite_registers_and_is_single_use(client, invite_mode, db_session):
    headers = await _admin(client)
    created = await _invite(client, headers, note="給媽媽")
    assert created["status"] == "active"
    assert created["max_uses"] == 1

    ok = await _register(client, "mom", invite_token=created["token"])
    assert ok.status_code == 201
    assert ok.json()["user"]["is_admin"] is False

    again = await _register(client, "dad", invite_token=created["token"])
    assert again.status_code == 403
    assert again.json()["detail"] == "invite_invalid"

    listed = (await client.get("/api/admin/invites", headers=headers)).json()
    assert [(row["status"], row["use_count"]) for row in listed] == [("used_up", 1)]


async def test_multi_use_invite_stops_at_max_uses(client, invite_mode):
    headers = await _admin(client)
    created = await _invite(client, headers, max_uses=2)
    assert (await _register(client, "kid1", invite_token=created["token"])).status_code == 201
    assert (await _register(client, "kid2", invite_token=created["token"])).status_code == 201
    assert (await _register(client, "kid3", invite_token=created["token"])).status_code == 403


async def test_expired_invite_is_rejected(client, invite_mode, db_session):
    headers = await _admin(client)
    created = await _invite(client, headers)
    invite = (await db_session.execute(select(Invite))).scalar_one()
    invite.expires_at = _utcnow() - timedelta(minutes=1)
    await db_session.commit()

    resp = await _register(client, "late", invite_token=created["token"])
    assert resp.status_code == 403
    listed = (await client.get("/api/admin/invites", headers=headers)).json()
    assert listed[0]["status"] == "expired"


async def test_revoked_invite_is_rejected(client, invite_mode):
    headers = await _admin(client)
    created = await _invite(client, headers)
    revoke = await client.delete(f"/api/admin/invites/{created['id']}", headers=headers)
    assert revoke.status_code == 204
    # 重複撤銷不報錯
    assert (
        await client.delete(f"/api/admin/invites/{created['id']}", headers=headers)
    ).status_code == 204

    resp = await _register(client, "bob", invite_token=created["token"])
    assert resp.status_code == 403
    listed = (await client.get("/api/admin/invites", headers=headers)).json()
    assert listed[0]["status"] == "revoked"
    assert listed[0]["revoked_at"] is not None


async def test_failed_registration_does_not_consume_the_invite(client, invite_mode):
    headers = await _admin(client)
    created = await _invite(client, headers)
    taken = await client.post(
        "/api/auth/register",
        json={**_body("someone"), "email": "owner@example.com", "invite_token": created["token"]},
    )
    assert taken.status_code == 409
    listed = (await client.get("/api/admin/invites", headers=headers)).json()
    assert listed[0]["use_count"] == 0
    assert (await _register(client, "someone", invite_token=created["token"])).status_code == 201


async def test_invite_in_open_mode_is_optional_but_validated(client):
    owner = await _register(client, "owner")
    headers = {"Authorization": f"Bearer {owner.json()['access_token']}"}
    assert (await client.post("/api/auth/bootstrap-admin", headers=headers)).status_code == 200
    created = await _invite(client, headers)

    assert (await _register(client, "free")).status_code == 201
    assert (await _register(client, "bad", invite_token="B" * 43)).status_code == 403
    assert (await _register(client, "good", invite_token=created["token"])).status_code == 201


# --- 管理端 ----------------------------------------------------------------


async def test_invite_management_requires_admin(client, invite_mode):
    headers = await _admin(client)
    created = await _invite(client, headers)
    member = await _register(client, "member", invite_token=created["token"])
    member_headers = {"Authorization": f"Bearer {member.json()['access_token']}"}

    assert (await client.get("/api/admin/invites")).status_code == 401
    assert (await client.get("/api/admin/invites", headers=member_headers)).status_code == 403
    assert (
        await client.post("/api/admin/invites", json={}, headers=member_headers)
    ).status_code == 403
    assert (
        await client.delete(f"/api/admin/invites/{created['id']}", headers=member_headers)
    ).status_code == 403


async def test_invite_create_validates_limits(client, invite_mode):
    headers = await _admin(client)
    for body in ({"max_uses": 0}, {"max_uses": 51}, {"expires_in_days": 0}, {"expires_in_days": 31},
                 {"note": "x" * 101}, {"unknown": 1}):
        resp = await client.post("/api/admin/invites", json=body, headers=headers)
        assert resp.status_code == 422, body


async def test_token_is_shown_once_and_only_its_hash_is_stored(
    client, invite_mode, db_session, caplog
):
    headers = await _admin(client)
    with caplog.at_level(logging.DEBUG):
        created = await _invite(client, headers, note="阿嬤")
        token = created["token"]
        await _register(client, "grandma", invite_token=token)
        listed = (await client.get("/api/admin/invites", headers=headers)).json()

    assert len(token) == 43
    assert all("token" not in row or row.get("token") is None for row in listed)
    assert listed[0]["token_prefix"] == token[:6]
    assert listed[0]["note"] == "阿嬤"
    assert listed[0]["created_by_username"] == "owner"

    invite = (await db_session.execute(select(Invite))).scalar_one()
    assert invite.token_hash == invite_service.hash_token(token)
    assert token not in str({c.name: getattr(invite, c.name) for c in Invite.__table__.columns})

    # 稽核與 log 都不含 token
    logs = (await db_session.execute(select(AuditLog))).scalars().all()
    actions = {row.action for row in logs}
    assert {"invite.created", "invite.used", "auth.bootstrap_admin"} <= actions
    assert all(token not in str(row.meta) for row in logs)
    assert token not in caplog.text


async def test_revocation_is_audited(client, invite_mode, db_session):
    headers = await _admin(client)
    created = await _invite(client, headers)
    await client.delete(f"/api/admin/invites/{created['id']}", headers=headers)
    rows = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "invite.revoked"))
    ).scalars().all()
    assert len(rows) == 1
    assert rows[0].resource_id == created["id"]
    assert rows[0].meta == {"prefix": created["token"][:6]}


async def test_revoke_unknown_invite_is_404(client, invite_mode):
    headers = await _admin(client)
    resp = await client.delete(
        "/api/admin/invites/00000000-0000-0000-0000-000000000000", headers=headers
    )
    assert resp.status_code == 404


# --- 群組 ------------------------------------------------------------------


async def test_invite_adds_new_account_to_the_target_group(client, invite_mode, db_session):
    headers = await _admin(client)
    group = (await client.post("/api/groups", json={"name": "我們家"}, headers=headers)).json()
    created = await _invite(client, headers, group_id=group["id"], group_role="viewer")
    assert created["group_name"] == "我們家"
    assert created["group_role"] == "viewer"

    resp = await _register(client, "kid", invite_token=created["token"])
    assert resp.status_code == 201
    kid_id = resp.json()["user"]["id"]
    roles = {
        str(row.user_id): row.role
        for row in (await db_session.execute(select(GroupMember))).scalars().all()
    }
    assert roles[kid_id] == "viewer"

    used = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "invite.used"))
    ).scalar_one()
    assert used.meta["group_id"] == group["id"]
    assert used.meta["method"] == "password"


async def test_invite_cannot_target_a_group_the_admin_does_not_manage(client, invite_mode):
    headers = await _admin(client)
    first = await _invite(client, headers)
    other = await _register(client, "other", invite_token=first["token"])
    other_headers = {"Authorization": f"Bearer {other.json()['access_token']}"}
    group = (
        await client.post("/api/groups", json={"name": "別人家"}, headers=other_headers)
    ).json()

    resp = await client.post(
        "/api/admin/invites", json={"group_id": group["id"]}, headers=headers
    )
    assert resp.status_code == 404


async def test_invite_survives_target_group_deletion(client, invite_mode, db_session):
    headers = await _admin(client)
    group = (await client.post("/api/groups", json={"name": "暫時"}, headers=headers)).json()
    created = await _invite(client, headers, group_id=group["id"])
    assert (await client.delete(f"/api/groups/{group['id']}", headers=headers)).status_code == 204

    resp = await _register(client, "guest", invite_token=created["token"])
    assert resp.status_code == 201


# --- 公開檢查 --------------------------------------------------------------


async def test_check_reports_validity_without_consuming(client, invite_mode):
    headers = await _admin(client)
    created = await _invite(client, headers)
    good = await client.post("/api/auth/invites/check", json={"token": created["token"]})
    assert good.status_code == 200
    assert good.json()["valid"] is True
    assert good.json()["expires_at"] is not None

    bad = await client.post("/api/auth/invites/check", json={"token": "C" * 43})
    assert bad.json() == {"valid": False, "group_name": None, "expires_at": None}

    listed = (await client.get("/api/admin/invites", headers=headers)).json()
    assert listed[0]["use_count"] == 0


async def test_repeated_invalid_invites_are_throttled(client, invite_mode):
    await _admin(client)
    for _ in range(5):
        resp = await client.post("/api/auth/invites/check", json={"token": "D" * 43})
        assert resp.status_code == 200
    blocked = await client.post("/api/auth/invites/check", json={"token": "D" * 43})
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    # 註冊端點共用同一個計數
    assert (await _register(client, "bob", invite_token="D" * 43)).status_code == 429
