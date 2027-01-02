import asyncio
import hashlib
from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app.config import get_settings
from app.db.base import _utcnow
from app.models.user import User
from app.services import password_recovery_service

ACCOUNT = {"email": "recovery@example.com", "username": "recovery", "password": "old-password-1"}


@pytest.fixture
def email_delivery(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_from", "ims@example.com")
    monkeypatch.setattr(settings, "public_web_url", "https://ims.example.com")
    delivery = AsyncMock(return_value=True)
    monkeypatch.setattr(password_recovery_service, "deliver_email", delivery)
    return delivery


async def test_recovery_only_sends_one_link_and_stores_digest(client, db_session, email_delivery):
    assert (await client.post("/api/auth/register", json=ACCOUNT)).status_code == 201
    unknown = await client.post("/api/auth/forgot-password", json={"email": "unknown@example.com"})
    known = await client.post(
        "/api/auth/forgot-password", json={"email": ACCOUNT["email"]},
        headers={"Host": "untrusted.example.com"},
    )
    repeated = await client.post("/api/auth/forgot-password", json={"email": ACCOUNT["email"]})

    assert unknown.status_code == known.status_code == repeated.status_code == 202
    assert unknown.content == known.content == repeated.content == b""
    email_delivery.assert_awaited_once()
    recipient, _subject, body = email_delivery.await_args.args
    assert recipient == ACCOUNT["email"]
    link = next(line for line in body.splitlines() if line.startswith("https://"))
    prefix, token = link.split("#token=")
    assert prefix == "https://ims.example.com/reset-password"
    assert len(token) == 43
    user = await db_session.scalar(select(User).where(User.email == ACCOUNT["email"]))
    assert user.password_reset_digest == hashlib.sha256(token.encode()).hexdigest()
    assert user.password_reset_expires_at is not None


@pytest.mark.parametrize("test_engine", ["password-recovery.db"], indirect=True)
async def test_reset_consumes_token_once_and_revokes_existing_sessions(client, email_delivery):
    registration = await client.post("/api/auth/register", json=ACCOUNT)
    old_access = registration.json()["access_token"]
    old_refresh = client.cookies["refresh_token"]
    await client.post("/api/auth/forgot-password", json={"email": ACCOUNT["email"]})
    token = email_delivery.await_args.args[2].split("#token=")[1].splitlines()[0]
    new_password = "new-password-2"
    results = await asyncio.gather(
        client.post("/api/auth/reset-password", json={"token": token, "password": new_password}),
        client.post("/api/auth/reset-password", json={"token": token, "password": new_password}),
    )
    assert sorted(result.status_code for result in results) == [204, 400]
    assert email_delivery.await_count == 2
    assert (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_access}"})).status_code == 401
    assert (await client.post(
        "/api/auth/refresh", headers={"Cookie": f"refresh_token={old_refresh}"},
    )).status_code == 401
    login = {"username": ACCOUNT["username"], "password": ACCOUNT["password"]}
    assert (await client.post("/api/auth/login", json=login)).status_code == 401
    assert (await client.post("/api/auth/login", json={**login, "password": new_password})).status_code == 200


@pytest.mark.parametrize("expires", [False, True])
async def test_expired_and_superseded_tokens_are_rejected(client, monkeypatch, email_delivery, expires):
    await client.post("/api/auth/register", json=ACCOUNT)
    await client.post("/api/auth/forgot-password", json={"email": ACCOUNT["email"]})
    old_token = email_delivery.await_args.args[2].split("#token=")[1].splitlines()[0]

    wait = password_recovery_service.TOKEN_LIFETIME if expires else password_recovery_service.REQUEST_COOLDOWN
    later = _utcnow() + wait + timedelta(seconds=1)
    monkeypatch.setattr(password_recovery_service, "_utcnow", lambda: later)
    if expires:
        assert (await client.post(
            "/api/auth/reset-password", json={"token": old_token, "password": "new-password-2"},
        )).status_code == 400

    await client.post("/api/auth/forgot-password", json={"email": ACCOUNT["email"]})
    new_token = email_delivery.await_args.args[2].split("#token=")[1].splitlines()[0]
    assert new_token != old_token
    assert (await client.post(
        "/api/auth/reset-password", json={"token": old_token, "password": "new-password-2"},
    )).status_code == 400
    assert (await client.post(
        "/api/auth/reset-password", json={"token": new_token, "password": "new-password-2"},
    )).status_code == 204


async def test_updating_account_email_invalidates_links_sent_to_previous_email(client, email_delivery):
    account = await client.post("/api/auth/register", json=ACCOUNT)
    headers = {"Authorization": f"Bearer {account.json()['access_token']}"}
    await client.post("/api/auth/forgot-password", json={"email": ACCOUNT["email"]})
    token = email_delivery.await_args.args[2].split("#token=")[1].splitlines()[0]
    changed = await client.patch("/api/users/me", headers=headers, json={"email": "updated@example.com", "current_password": ACCOUNT["password"]})
    assert changed.status_code == 200
    reset = await client.post("/api/auth/reset-password", json={"token": token, "password": "new-password-2"})
    assert reset.status_code == 400


async def test_recovery_unavailable_without_https_in_production(client, monkeypatch, email_delivery):
    settings = get_settings()
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "public_web_url", "http://ims.example.com")
    response = await client.post("/api/auth/forgot-password", json={"email": ACCOUNT["email"]})
    assert response.status_code == 503
    email_delivery.assert_not_awaited()
