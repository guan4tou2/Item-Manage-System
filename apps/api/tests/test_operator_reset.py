from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from scripts import reset_password


async def test_operator_reset_recovers_without_smtp_and_revokes_sessions(client, test_engine, monkeypatch):
    maker = async_sessionmaker(test_engine, expire_on_commit=False, class_=AsyncSession)
    monkeypatch.setattr(reset_password, "SessionLocal", maker)
    registered = await client.post("/api/auth/register", json={
        "email": "operator@example.com", "username": "operator", "password": "old-password-1",
    })
    old_token = registered.json()["access_token"]
    assert not await reset_password.reset_user("nonexistent", "new-password-2")
    assert await reset_password.reset_user("operator", "new-password-2")
    assert (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"})).status_code == 401
    assert (await client.post("/api/auth/login", json={
        "username": "operator", "password": "old-password-1",
    })).status_code == 401
    assert (await client.post("/api/auth/login", json={
        "username": "operator", "password": "new-password-2",
    })).status_code == 200
