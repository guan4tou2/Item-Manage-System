"""Phase 55 測試共用：假的 LINE 設定、簽章與出站呼叫紀錄（不打真實 LINE API）。"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
from itertools import count

import pytest

SECRET = "test-channel-secret-not-real"
TOKEN = "test-channel-access-token-not-real"
_seq = count(1)


def sign(body: bytes, secret: str = SECRET) -> str:
    return base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest()).decode()


def event(kind: str, source: dict, **extra) -> dict:
    number = next(_seq)
    base = {
        "type": kind,
        "mode": "active",
        "timestamp": 1_800_000_000_000 + number,
        "source": source,
        "webhookEventId": f"01TESTEVENT{number:015d}",
        "deliveryContext": {"isRedelivery": False},
    }
    if kind in ("message", "join", "follow", "memberJoined"):
        base["replyToken"] = f"reply-{number}"
    base.update(extra)
    return base


def text_event(source: dict, text: str, **message_extra) -> dict:
    return event("message", source, message={"type": "text", "id": "1", "text": text, **message_extra})


def dm(line_user_id: str) -> dict:
    return {"type": "user", "userId": line_user_id}


def grp(line_group_id: str, line_user_id: str | None = None) -> dict:
    source = {"type": "group", "groupId": line_group_id}
    if line_user_id:
        source["userId"] = line_user_id
    return source


async def post_events(client, events: list[dict]):
    body = json.dumps({"destination": "Ubot", "events": events}, ensure_ascii=False).encode()
    return await client.post(
        "/api/line/webhook", content=body,
        headers={"X-Line-Signature": sign(body), "Content-Type": "application/json"},
    )


class LineCalls:
    """記錄出站呼叫；可調整假回應。"""

    def __init__(self) -> None:
        self.replies: list[tuple[str, str]] = []
        self.pushes: list[tuple[str, str]] = []
        self.push_ok = True
        self.remaining: int | None = None
        self.members: int | None = 4
        self.name: str | None = "我們這一家"

    def last_reply(self) -> str:
        return self.replies[-1][1]


@pytest.fixture(name="line_env")
def line_env_fixture(monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("LINE_CHANNEL_SECRET", SECRET)
    monkeypatch.setenv("LINE_CHANNEL_ACCESS_TOKEN", TOKEN)
    get_settings.cache_clear()
    yield
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.fixture(name="line_calls")
def line_calls_fixture(monkeypatch, line_env) -> LineCalls:
    from app.services import line_api

    calls = LineCalls()

    async def reply_text(token, text):
        calls.replies.append((token, text))
        return True

    async def push_text(to, text):
        calls.pushes.append((to, text))
        return calls.push_ok

    async def group_name(line_group_id, **_kwargs):
        return calls.name

    async def group_member_count(line_group_id):
        return calls.members

    async def quota_remaining():
        return calls.remaining

    monkeypatch.setattr(line_api, "reply_text", reply_text)
    monkeypatch.setattr(line_api, "push_text", push_text)
    monkeypatch.setattr(line_api, "group_name", group_name)
    monkeypatch.setattr(line_api, "group_member_count", group_member_count)
    monkeypatch.setattr(line_api, "quota_remaining", quota_remaining)
    return calls


async def register(client, name: str) -> tuple[dict, str]:
    response = await client.post("/api/auth/register", json={
        "email": f"{name}@test.io", "username": name, "password": "secret1234",
    })
    assert response.status_code == 201, response.text
    body = response.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body["user"]["id"]


async def make_group(client, owner: dict, name: str = "陳家") -> str:
    response = await client.post("/api/groups", headers=owner, json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def add_member(client, owner: dict, group_id: str, username: str, role: str = "editor") -> None:
    response = await client.post(
        f"/api/groups/{group_id}/members", headers=owner, json={"username": username, "role": role},
    )
    assert response.status_code == 201, response.text


async def link_via_code(client, headers: dict, line_user_id: str) -> None:
    """走完整個人綁定流程：網頁產生綁定碼 → LINE 一對一傳送。"""
    code = (await client.post("/api/channels/line/binding-code", headers=headers)).json()["code"]
    response = await post_events(client, [text_event(dm(line_user_id), code)])
    assert response.status_code == 200


async def bind_group_via_code(client, admin: dict, group_id: str, line_group_id: str, sender: str) -> None:
    code = (await client.post(f"/api/groups/{group_id}/line/binding-code", headers=admin)).json()["code"]
    response = await post_events(client, [text_event(grp(line_group_id, sender), f"/綁定 {code}")])
    assert response.status_code == 200
