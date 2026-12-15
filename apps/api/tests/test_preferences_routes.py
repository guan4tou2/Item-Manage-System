import pytest


@pytest.fixture
async def auth_headers(client):
    """Register + login, return Bearer auth headers."""
    await client.post(
        "/api/auth/register",
        json={
            "email": "prefs@example.com",
            "username": "prefs_user",
            "password": "secret1234",
        },
    )
    resp = await client.post(
        "/api/auth/login",
        json={"username": "prefs_user", "password": "secret1234"},
    )
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


class TestGetPreferences:
    async def test_unauthenticated_returns_401(self, client):
        resp = await client.get("/api/users/me/preferences")
        assert resp.status_code == 401

    async def test_returns_defaults(self, client, auth_headers):
        resp = await client.get(
            "/api/users/me/preferences", headers=auth_headers
        )
        assert resp.status_code == 200
        assert resp.json() == {
            "theme": "system",
            "language": "zh-TW",
            "currency": "TWD",
            "viewer_notice_dismissed": False,
            "report_monthly_enabled": True,
            "report_weekly_enabled": False,
            "ai_data_sharing_enabled": False,
            "default_household_id": None,
        }


class TestPutPreferences:
    async def test_unauthenticated_returns_401(self, client):
        resp = await client.put(
            "/api/users/me/preferences", json={"theme": "dark"}
        )
        assert resp.status_code == 401

    async def test_updates_theme(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"theme": "dark"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["theme"] == "dark"
        assert body["language"] == "zh-TW"

    async def test_updates_report_monthly_enabled(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"report_monthly_enabled": False},
        )
        assert resp.status_code == 200
        assert resp.json()["report_monthly_enabled"] is False
        assert resp.json()["language"] == "zh-TW"

    async def test_updates_report_weekly_enabled(self, client, auth_headers):
        """Phase 42：週報預設關閉，可獨立開啟／關閉。"""
        initial = await client.get(
            "/api/users/me/preferences", headers=auth_headers
        )
        assert initial.json()["report_weekly_enabled"] is False

        enabled = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"report_weekly_enabled": True},
        )
        assert enabled.status_code == 200
        assert enabled.json()["report_weekly_enabled"] is True
        # 不影響月報
        assert enabled.json()["report_monthly_enabled"] is True

        disabled = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"report_weekly_enabled": False},
        )
        assert disabled.json()["report_weekly_enabled"] is False

    async def test_updates_ai_data_sharing_enabled(self, client, auth_headers):
        """Phase 34：AI 資料分享開關（預設關）。"""
        initial = await client.get("/api/users/me/preferences", headers=auth_headers)
        assert initial.json()["ai_data_sharing_enabled"] is False

        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"ai_data_sharing_enabled": True},
        )
        assert resp.status_code == 200
        assert resp.json()["ai_data_sharing_enabled"] is True
        # 不影響其他偏好
        assert resp.json()["report_monthly_enabled"] is True

        off = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"ai_data_sharing_enabled": False},
        )
        assert off.json()["ai_data_sharing_enabled"] is False

    async def test_updates_language(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"language": "en"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["language"] == "en"
        assert body["theme"] == "system"

    async def test_updates_theme_and_language(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"theme": "dark", "language": "en"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["theme"] == "dark"
        assert body["language"] == "en"

    async def test_merge_preserves_other_keys(self, client, auth_headers):
        await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"theme": "dark", "language": "en"},
        )
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"theme": "light"},
        )
        body = resp.json()
        assert body["theme"] == "light"
        assert body["language"] == "en"

    async def test_invalid_theme_returns_422(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"theme": "neon"},
        )
        assert resp.status_code == 422

    async def test_invalid_language_returns_422(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"language": "fr"},
        )
        assert resp.status_code == 422

    async def test_updates_currency(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"currency": "JPY"},
        )
        assert resp.status_code == 200
        assert resp.json()["currency"] == "JPY"

    async def test_invalid_currency_422(self, client, auth_headers):
        resp = await client.put(
            "/api/users/me/preferences",
            headers=auth_headers,
            json={"currency": "BTC"},
        )
        assert resp.status_code == 422
