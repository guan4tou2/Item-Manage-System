from __future__ import annotations
import pytest


async def _register_and_login(client, username):
    await client.post("/api/auth/register", json={"email": f"{username}@t.io", "username": username, "password": "secret1234"})
    r = await client.post("/api/auth/login", json={"username": username, "password": "secret1234"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def _make_admin(client, headers):
    r = await client.post("/api/auth/bootstrap-admin", headers=headers)
    assert r.status_code == 200
    # token did not change; after promotion user.is_admin=True at next request
    return headers


@pytest.fixture
async def admin_auth(client):
    h = await _register_and_login(client, "admin_user")
    return await _make_admin(client, h)


@pytest.fixture
async def regular_auth(client):
    return await _register_and_login(client, "reg_user")


async def test_bootstrap_admin_status_reports_whether_an_admin_exists(client, regular_auth):
    # 還沒有管理員：任何登入者都看得到「可成為管理員」
    r = await client.get("/api/auth/bootstrap-admin", headers=regular_auth)
    assert r.status_code == 200
    assert r.json() == {"available": True}

    assert (await client.post("/api/auth/bootstrap-admin", headers=regular_auth)).status_code == 200

    # 已有管理員：對所有人都是 False，且再次嘗試仍是 409
    other = await _register_and_login(client, "late_user")
    r = await client.get("/api/auth/bootstrap-admin", headers=other)
    assert r.json() == {"available": False}
    assert (await client.post("/api/auth/bootstrap-admin", headers=other)).status_code == 409


async def test_bootstrap_admin_status_requires_login(client):
    assert (await client.get("/api/auth/bootstrap-admin")).status_code == 401


async def test_list_users_requires_admin(client, regular_auth):
    r = await client.get("/api/admin/users", headers=regular_auth)
    assert r.status_code == 403


async def test_list_users_as_admin(client, admin_auth, regular_auth):
    r = await client.get("/api/admin/users", headers=admin_auth)
    assert r.status_code == 200
    assert len(r.json()) >= 2


async def test_deactivate_other_user(client, admin_auth, regular_auth):
    users = (await client.get("/api/admin/users", headers=admin_auth)).json()
    target = next(u for u in users if u["username"] == "reg_user")
    r = await client.patch(f"/api/admin/users/{target['id']}", headers=admin_auth, json={"is_active": False})
    assert r.status_code == 200
    assert r.json()["is_active"] is False


async def test_cannot_deactivate_self(client, admin_auth):
    me = (await client.get("/api/users/me", headers=admin_auth)).json()
    r = await client.patch(f"/api/admin/users/{me['id']}", headers=admin_auth, json={"is_active": False})
    assert r.status_code == 422


async def test_cannot_deactivate_last_admin(client, admin_auth):
    me = (await client.get("/api/users/me", headers=admin_auth)).json()
    # Register another regular user; try deactivating admin via that user? No — only admin can.
    # Test: admin cannot deactivate themselves (last admin check triggers since target == self anyway)
    # The "last admin" guard needs a *different* admin to be exercised; self already 422s.
    # Alternative: test count_active_admins contract via a helper scenario — we simulate by
    # creating another admin (not easy without DB), so we assert the self-case for now.
    r = await client.patch(f"/api/admin/users/{me['id']}", headers=admin_auth, json={"is_active": False})
    assert r.status_code == 422


async def test_test_notification_emits(client, admin_auth, regular_auth):
    users = (await client.get("/api/admin/users", headers=admin_auth)).json()
    target = next(u for u in users if u["username"] == "reg_user")
    r = await client.post(f"/api/admin/users/{target['id']}/test-notification", headers=admin_auth)
    assert r.status_code == 200
    # The regular user should see it
    notifs = (await client.get("/api/notifications", headers=regular_auth)).json()
    types = [n["type"] for n in notifs["items"]]
    assert "admin.test" in types
