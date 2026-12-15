from types import SimpleNamespace

from app.services import operations_service


async def test_admin_overview(client, tmp_path, monkeypatch):
    monkeypatch.setattr(operations_service, "get_settings", lambda: SimpleNamespace(media_dir=tmp_path))
    account = {"username": "opsadmin", "password": "secret1234"}
    await client.post("/api/auth/register", json={**account, "email": "opsadmin@example.org"})
    login = await client.post("/api/auth/login", json=account)
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    url = "/api/admin/operations"
    assert (await client.get(url, headers=headers)).status_code == 403
    assert (await client.post("/api/auth/bootstrap-admin", headers=headers)).status_code == 200
    initial = (await client.get(url, headers=headers)).json()
    assert initial["backup"] == {"verified": None, "failed_at": None, "unreadable": False}
    assert initial["tested_at"] is None
    assert initial["total_bytes"] >= initial["free_bytes"] > 0
    assert initial["files"] == initial["media_bytes"] == 0
    delivery = await client.post("/api/notifications/test-delivery", headers=headers)
    assert delivery.status_code == 200
    assert (await client.post("/api/jobs/notification-digest/run", headers=headers)).status_code == 200
    result = await client.get(url, headers=headers)
    assert "opsadmin" not in result.text and str(tmp_path) not in result.text
    current = result.json()
    assert current["tested_at"] and current["tested_channels"] == delivery.json()["channels"]
    digest = next(row for row in current["runs"] if row["name"] == "notification-digest")
    assert digest["status"] == "succeeded" and not digest["stale"]


def test_backup_history(tmp_path):
    folder = tmp_path / ".ims-status"
    folder.mkdir()
    success = folder / "verified.json"
    success.write_text("corrupt")
    assert operations_service.read_backups(tmp_path).unreadable
    failure = folder / "failed.json"
    failure.write_text('{"at":"2026-01-02T00:00:00Z","created_at":null}')
    success.write_text('{"at":"2026-01-01T00:00:00Z","created_at":"2025-12-31T00:00:00Z"}')
    state = operations_service.read_backups(tmp_path)
    assert state.failed_at and state.verified and not state.verified.restored
    success.write_text('{"at":"2026-01-03T00:00:00Z","created_at":"2025-12-31T00:00:00Z","restored":true}')
    state = operations_service.read_backups(tmp_path)
    assert not state.unreadable and state.failed_at is None and state.verified.restored
