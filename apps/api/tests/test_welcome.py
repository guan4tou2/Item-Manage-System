import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models.user import User
from app.models.welcome import WelcomeState
from app.services import welcome_service
from tests.test_items_idempotency import login


async def test_choose_preview_and_explicitly_apply_localized_household_templates(client):
    user = await login(client, "setup_owner")
    other = await login(client, "setup_other")
    payload = {"template": "compact", "language": "zh-TW", "household_name": "測試家庭"}
    preview = await client.post("/api/welcome/setup/preview", headers=user, json=payload)
    assert preview.status_code == 200, preview.text
    lines = preview.json()["lines"]
    assert {row["kind"] for row in lines} == {"household", "location", "category"}
    assert any(row["path"] == "廚房 / 冰箱" for row in lines)
    assert all(not row["exists"] for row in lines)
    assert (await client.get("/api/groups", headers=user)).json() == []
    assert (await client.get("/api/locations", headers=user)).json() == []
    assert (await client.post("/api/welcome/setup", headers=user, json={**payload, "confirm": False})).status_code == 422
    result = await client.post("/api/welcome/setup", headers=user, json={**payload, "confirm": True})
    assert result.status_code == 200, result.text
    assert result.json()["created"] == len(lines)
    groups = (await client.get("/api/groups", headers=user)).json()
    assert groups[0]["name"] == "測試家庭" and groups[0]["my_role"] == "owner"
    assert (await client.get("/api/groups", headers=other)).json() == []
    assert (await client.get("/api/locations", headers=other)).json() == []
    assert (await client.get("/api/items", headers=user)).json()["items"] == []

    retry = {**payload, "language": "en", "confirm": True}
    preview = await client.post("/api/welcome/setup/preview", headers=user, json=retry)
    assert all(row["exists"] for row in preview.json()["lines"])
    result = await client.post("/api/welcome/setup", headers=user, json=retry)
    assert result.json() == {"created": 0, "reused": len(lines), "household_id": groups[0]["id"]}


@pytest.mark.parametrize("test_engine", ["welcome-concurrent.db"], indirect=True)
async def test_concurrent_setup_creates_one_tree_and_uses_owner_scope(client):
    owner = await login(client, "setup_parallel")
    data = {"template": "apartment", "language": "en", "confirm": True}
    result = await asyncio.gather(*[
        client.post("/api/welcome/setup", headers=owner, json=data) for _ in range(2)
    ])
    assert all(r.status_code == 200 for r in result), [r.text for r in result]
    assert sorted(r.json()["created"] == 0 for r in result) == [False, True]
    locations = (await client.get("/api/locations", headers=owner)).json()
    assert len([row for row in locations if row["name"] == "Kitchen"]) == 1


async def test_return_summary_does_not_disappear_on_me_sync_or_leak_private_items(client, db_session, monkeypatch):
    owner = await login(client, "return_owner")
    editor = await login(client, "return_editor")
    outsider = await login(client, "return_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "回訪家庭"})).json()
    assert (await client.post(f"/api/groups/{group['id']}/members", headers=owner, json={
        "username": "return_editor", "role": "editor",
    })).status_code == 201

    now = datetime.now(UTC)
    old = now - timedelta(days=12)
    monkeypatch.setattr(welcome_service, "_utcnow", lambda: old)
    assert (await client.get("/api/users/me", headers=editor)).status_code == 200
    first = await client.post("/api/welcome/visit", headers=editor)
    assert first.status_code == 200, first.text
    assert first.json() == {"status": "first", "summary": None}
    assert (await client.post("/api/welcome/visit", headers=editor)).json()["status"] == "recent"

    shared = await client.post("/api/items", headers=owner, json={
        "name": "共同物品", "household_id": group["id"], "quantity": 0, "min_quantity": 2,
    })
    assert shared.status_code == 201, shared.text
    assert (await client.post("/api/items", headers=owner, json={
        "name": "私人不可見", "household_id": None, "quantity": 0, "min_quantity": 2,
    })).status_code == 201

    future = now + timedelta(seconds=5)
    monkeypatch.setattr(welcome_service, "_utcnow", lambda: future)
    assert (await client.get("/api/users/me", headers=editor)).status_code == 200
    response = await client.post("/api/welcome/visit", headers=editor)
    assert response.status_code == 200, response.text
    summary = response.json()["summary"]
    assert response.json()["status"] == "returning"
    assert [(row["name"], row["type"]) for row in summary["activity"]] == [("共同物品", "item_created")]
    assert summary["todos"]["low_stock"] == 1
    assert (await client.post("/api/welcome/visit", headers=outsider)).json()["summary"] is None
    assert (await client.post("/api/welcome/dismiss", headers=outsider, json={"until": summary["until"]})).status_code == 204
    assert (await client.post("/api/welcome/visit", headers=editor)).json()["status"] == "returning"
    assert (await client.post("/api/welcome/dismiss", headers=editor, json={"until": summary["until"]})).status_code == 204
    assert (await client.post("/api/welcome/visit", headers=editor)).json()["status"] == "recent"
    user_id = await db_session.scalar(select(User.id).where(User.username == "return_editor"))
    state = await db_session.get(WelcomeState, user_id)
    assert state.pending_since is None and state.pending_until is None


async def test_profile_is_available_when_visit_recording_fails(client, monkeypatch):
    from sqlalchemy.exc import SQLAlchemyError

    headers = await login(client, "welcome_me_failure")

    async def unavailable(*_args, **_kwargs):
        raise SQLAlchemyError("test visit storage failure")

    monkeypatch.setattr(welcome_service, "touch", unavailable)
    me = await client.get("/api/users/me", headers=headers)
    assert me.status_code == 200 and me.json()["username"] == "welcome_me_failure"
