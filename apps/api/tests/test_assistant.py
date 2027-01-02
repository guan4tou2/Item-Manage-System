"""AI 助理連接：專用權杖的權限範圍、兩代 MCP 連線方式、每個動作，以及不該送出去的資料。"""
import json
from datetime import timedelta
from uuid import uuid4

import httpx2
import pytest
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from sqlalchemy import func, select, update

from app.assistant.tools import TOOLS
from app.clock import today_taipei
from app.models.favorite_audit_token import AuditLog
from app.models.item import Item
from app.models.user import User
from app.routes import assistant
from tests.test_family_permissions import _family
from tests.test_household_access import _user

URL = "/api/assistant/mcp"
READS = {name for name, tool in TOOLS.items() if not tool.writes}


@pytest.fixture(autouse=True)
def _fresh_limits():
    assistant._recent.clear()


async def _connect(client, headers, access="assistant_write"):
    made = await client.post("/api/users/me/tokens", headers=headers, json={
        "name": "Muse", "access": access, "current_password": "secret1234",
    })
    assert made.status_code == 201, made.text
    return made.json()


def _bearer(made):
    return {"Authorization": f"Bearer {made['token']}"}


async def _rpc(client, headers, method, params=None):
    return await client.post(URL, headers={**headers, "Accept": "application/json, text/event-stream"}, json={
        "jsonrpc": "2.0", "id": 1, "method": method, "params": params or {},
    })


async def _call(client, headers, tool, /, **arguments):
    sent = await _rpc(client, headers, "tools/call", {"name": tool, "arguments": arguments})
    assert sent.status_code == 200, sent.text
    result = sent.json()["result"]
    text = result["content"][0]["text"]
    return (None, text) if result.get("isError") else (json.loads(text), None)


async def _ok(client, headers, tool, /, **arguments):
    result, error = await _call(client, headers, tool, **arguments)
    assert error is None, error
    return result


async def _item(client, headers, **body):
    made = await client.post("/api/items", headers=headers, json={"name": "牛奶", "quantity": 3, "unit": "瓶", **body})
    assert made.status_code == 201, made.text
    return made.json()


async def test_the_assistant_token_opens_nothing_else_and_nothing_else_opens_the_connector(client):
    headers, _ = await _user(client, "ai_scope")
    made = await _connect(client, headers)
    assert made["token"].startswith("ims_ai_") and made["access"] == "assistant_write"
    for path in ("/api/users/me", "/api/items", "/api/users/me/tokens", "/api/vouchers"):
        assert (await client.get(path, headers=_bearer(made))).status_code == 401, path
    assert (await client.post("/api/users/me/tokens", headers=_bearer(made), json={"name": "x"})).status_code == 401

    full = await _connect(client, headers, "full")
    assert full["token"].startswith("ims_pat_")
    for wrong in (headers, _bearer(full), {}, {"Authorization": "Bearer ims_ai_wrong"}):
        refused = await _rpc(client, wrong, "tools/list")
        assert refused.status_code == 401 and refused.headers["www-authenticate"] == "Bearer"
    assert (await client.post(
        "/api/users/me/tokens", headers=headers, json={"name": "x", "access": "admin", "current_password": "secret1234"},
    )).status_code == 422


async def test_disconnecting_or_disabling_the_account_stops_the_assistant_at_once(client, db_session):
    headers, user_id = await _user(client, "ai_revoke")
    first, second = await _connect(client, headers), await _connect(client, headers)
    assert (await _rpc(client, _bearer(first), "tools/list")).status_code == 200
    assert (await client.delete(f"/api/users/me/tokens/{first['id']}", headers=headers)).status_code == 204
    assert (await _rpc(client, _bearer(first), "tools/list")).status_code == 401

    assert (await _rpc(client, _bearer(second), "tools/list")).status_code == 200
    user = (await db_session.scalars(select(User).where(User.username == "ai_revoke"))).one()
    await db_session.execute(update(User).where(User.id == user.id).values(is_active=False))
    await db_session.commit()
    assert (await _rpc(client, _bearer(second), "tools/list")).status_code == 401


@pytest.mark.parametrize("how", ["logout_all", "password"])
async def test_changing_the_password_or_signing_out_everywhere_disconnects_it(client, how):
    headers, _ = await _user(client, "ai_signout")
    ai, full = _bearer(await _connect(client, headers)), _bearer(await _connect(client, headers, "full"))
    assert (await _rpc(client, ai, "tools/list")).status_code == 200
    if how == "logout_all":
        done = await client.post("/api/auth/logout-all", headers=headers)
    else:
        done = await client.post("/api/users/me/change-password", headers=headers, json={
            "current_password": "secret1234", "new_password": "another5678",
        })
    assert done.status_code < 300, done.text
    assert (await _rpc(client, ai, "tools/list")).status_code == 401
    # 個人存取權杖維持原本的行為；失效的連接不再顯示為已連接
    left = (await client.get("/api/users/me/tokens", headers=full)).json()
    assert [row["access"] for row in left] == ["full"]


async def test_searching_cannot_be_used_to_guess_notes_or_barcodes(client):
    headers, _ = await _user(client, "ai_oracle")
    await _item(
        client, headers, name="保險箱 100%", notes="密碼 4821", description="說明文字", barcode="4710088412345",
        tag_names=["秘密標籤"],
    )
    ai = _bearer(await _connect(client, headers))
    for guess in ("密碼", "4821", "%密碼 4%", "4710088412345", "4710%", "說明", "秘密標籤", "保_箱", "%%"):
        assert (await _ok(client, ai, "search_items", keyword=guess))["total"] == 0, guess
    for name in ("保險", "100%", ""):
        assert (await _ok(client, ai, "search_items", keyword=name))["total"] == 1, name


@pytest.mark.parametrize("mode", ["legacy", "2026-07-28", "auto"])
async def test_the_official_client_connects_with_old_and_new_protocol(client, mode):
    headers, _ = await _user(client, "ai_client")
    made = await _connect(client, headers)
    await _item(client, headers)
    transport = httpx2.ASGITransport(app=client._transport.app)
    async with httpx2.AsyncClient(transport=transport, headers=_bearer(made)) as http:
        async with Client(streamable_http_client(f"http://test{URL}", http_client=http), mode=mode) as ai:
            listed = (await ai.list_tools()).tools
            found = await ai.call_tool("search_items", {"keyword": "牛"})
    assert {tool.name for tool in listed} == set(TOOLS)
    assert all(tool.annotations.read_only_hint == (tool.name in READS) for tool in listed)
    assert found.structured_content["items"][0]["name"] == "牛奶"


async def test_a_read_only_connection_and_a_viewer_can_only_look(client):
    people, _ = await _family(client)
    await _item(client, people["owner"])
    cases = (
        _bearer(await _connect(client, people["owner"], "assistant_read")),
        _bearer(await _connect(client, people["viewer"], "assistant_write")),
    )
    for ai in cases:
        tools = (await _rpc(client, ai, "tools/list")).json()["result"]["tools"]
        assert {tool["name"] for tool in tools} == READS
        found = await _ok(client, ai, "search_items", keyword="牛奶")
        assert found["total"] == 1
        _, error = await _call(client, ai, "record_use", item_id=found["items"][0]["id"])
        assert "只能查詢" in error
    after = (await client.get("/api/items", headers=people["owner"])).json()["items"][0]
    assert after["quantity"] == 3


async def test_it_sees_what_the_person_sees_without_prices_notes_or_voucher_codes(client):
    people, _ = await _family(client)
    await _item(client, people["owner"], name="共用的米", cost="250", notes="秘密備註", barcode="4710088412345")
    await _item(client, people["owner"], name="私人的禮物", household_id=None)
    await client.post("/api/vouchers", headers=people["owner"], json={
        "name": "咖啡券", "codes": [{"value": "GIFT-SECRET-1", "format": "code128"}], "note": "密碼 9999",
        "expires_on": (today_taipei() + timedelta(days=5)).isoformat(),
    })
    ai = _bearer(await _connect(client, people["editor"]))
    found = await _ok(client, ai, "search_items")
    assert [row["name"] for row in found["items"]] == ["共用的米"]
    vouchers = await _ok(client, ai, "list_vouchers")
    assert (vouchers["vouchers"][0]["name"], vouchers["vouchers"][0]["days_left"]) == ("咖啡券", 5)
    sent = json.dumps([found, vouchers], ensure_ascii=False)
    for secret in ("250", "秘密備註", "4710088412345", "GIFT-SECRET-1", "9999", "私人的禮物"):
        assert secret not in sent


async def test_use_restock_and_undo_follow_the_same_rules_as_the_website(client, db_session):
    headers, _ = await _user(client, "ai_stock")
    item = await _item(client, headers, min_quantity=2)
    made = await _connect(client, headers)
    ai, key = _bearer(made), str(uuid4())
    used = await _ok(client, ai, "record_use", item_id=item["id"], amount=2, request_id=key)
    again = await _ok(client, ai, "record_use", item_id=item["id"], amount=2, request_id=key)
    assert used == again and (used["quantity"], used["change"], used["unit"]) == (1, -2, "瓶")
    assert [row["name"] for row in (await _ok(client, ai, "list_low_stock"))["items"]] == ["牛奶"]
    notices = (await client.get("/api/notifications", headers=headers)).json()["items"]
    assert any("牛奶" in (row["title"] + (row["body"] or "")) for row in notices)

    _, error = await _call(client, ai, "record_use", item_id=item["id"], amount=5)
    assert "庫存不夠" in error
    assert (await _ok(client, ai, "undo_change", item_id=item["id"], change_id=used["change_id"]))["quantity"] == 3
    assert (await _ok(client, ai, "record_restock", item_id=item["id"], amount=4))["quantity"] == 7
    _, error = await _call(
        client, ai, "record_restock", item_id=item["id"], amount=1, expiry_date=today_taipei().isoformat(),
    )
    assert "不要填到期日" in error

    actions = (await db_session.execute(
        select(AuditLog.action, AuditLog.resource_id, AuditLog.meta).where(AuditLog.action.startswith("assistant."))
    )).all()
    assert all(meta == {"item_id": item["id"]} for _, _, meta in actions)
    connected = (await db_session.scalars(select(AuditLog).where(AuditLog.action == "token.created"))).one()
    assert connected.meta == {"name": "Muse", "access": "assistant_write"}
    assert {action for action, _, _ in actions} == {
        "assistant.record_use", "assistant.undo_change", "assistant.record_restock",
    }
    assert {token for _, token, _ in actions} == {made["id"]}


async def test_add_move_and_shopping(client, db_session):
    people, group = await _family(client)
    headers = people["editor"]
    ai = _bearer(await _connect(client, headers))
    shelf = (await client.post("/api/locations", headers=headers, json={"name": "廚房", "household_id": group})).json()
    drawer = (await client.post("/api/locations", headers=headers, json={"name": "抽屜", "household_id": None})).json()
    places = (await _ok(client, ai, "list_places"))["places"]
    assert {(row["path"], row["shared_with_family"]) for row in places} == {("廚房", True), ("抽屜", False)}

    soon, key = (today_taipei() + timedelta(days=3)).isoformat(), str(uuid4())
    body = {"name": "優格", "quantity": 2, "place_id": shelf["id"], "expiry_date": soon, "request_id": key}
    added = await _ok(client, ai, "add_item", **body)
    assert (await _ok(client, ai, "add_item", **body))["id"] == added["id"]
    assert (added["place"], added["expires_on"], added["shared_with_family"]) == ("廚房", soon, True)
    expiring = await _ok(client, ai, "list_expiring")
    assert [row["name"] for row in expiring["within_7_days"]["items"]] == ["優格"]
    assert expiring["expired"]["total"] == 0
    private = await _ok(client, ai, "add_item", name="日記", place_id=drawer["id"])
    assert private["shared_with_family"] is False

    moved = await _ok(client, ai, "move_item", item_id=added["id"], place_id=drawer["id"])
    assert (moved["place"], moved["shared_with_family"]) == ("抽屜", True)
    _, error = await _call(client, ai, "move_item", item_id=added["id"], place_id=999999)
    assert error

    await _ok(client, ai, "add_to_shopping", item_id=added["id"], quantity=3)
    await _ok(client, ai, "add_to_shopping", name="電池", unit="顆", quantity=4, store="全聯")
    entries = (await _ok(client, ai, "list_shopping"))["entries"]
    assert {(row["name"], row["quantity"], row["shared_with_family"]) for row in entries} == {
        ("優格", 3, True), ("電池", 4, True),
    }
    assert await db_session.scalar(select(func.count(Item.id))) == 2


async def test_running_out_does_not_say_who_takes_it_or_how_much(client):
    headers, _ = await _user(client, "ai_daily")
    item = await _item(client, headers, name="魚油", quantity=1)
    saved = await client.put(f"/api/items/{item['id']}/daily-use", headers=headers, json={
        "per_day": "2", "dose_unit": "顆", "unit_amount": 10, "remaining": "10",
    })
    assert saved.status_code == 200, saved.text
    rows = (await _ok(client, _bearer(await _connect(client, headers)), "list_running_out"))["items"]
    assert [set(row) for row in rows] == [{"id", "name", "days_left"}] and rows[0]["name"] == "魚油"


async def test_other_peoples_items_and_bad_input_are_refused_with_a_reason(client):
    headers, _ = await _user(client, "ai_bad")
    other, _ = await _user(client, "ai_other")
    theirs = await _item(client, other)
    ai = _bearer(await _connect(client, headers))
    for name, arguments, words in (
        ("record_use", {"item_id": theirs["id"]}, "找不到"),
        ("move_item", {"item_id": theirs["id"], "place_id": 1}, "找不到"),
        ("add_to_shopping", {"item_id": theirs["id"]}, "找不到"),
        ("record_use", {"item_id": "not-an-id"}, "item_id"),
        ("record_use", {"item_id": theirs["id"], "amount": 100000}, "amount"),
        ("add_to_shopping", {}, "擇一"),
        ("add_item", {"name": "x", "quantity": 0, "expiry_date": "2030-01-01"}, "數量"),
        ("add_item", {"name": "x", "household_id": str(uuid4())}, "household_id"),
        ("delete_item", {"item_id": theirs["id"]}, "沒有這個動作"),
    ):
        _, error = await _call(client, ai, name, **arguments)
        assert error and words in error, (name, error)
    assert (await client.get(f"/api/items/{theirs['id']}", headers=other)).json()["quantity"] == 3


async def test_a_runaway_assistant_is_slowed_down_and_cannot_send_huge_requests(client, monkeypatch):
    headers, _ = await _user(client, "ai_fast")
    ai, calm = [_bearer(await _connect(client, headers)) for _ in range(2)]
    large = await _rpc(client, ai, "tools/call", {"name": "search_items", "arguments": {"keyword": "x" * 70_000}})
    assert large.status_code == 413
    monkeypatch.setattr(assistant, "MAX_PER_MINUTE", 3)
    assert [(await _rpc(client, ai, "tools/list")).status_code for _ in range(3)] == [200, 200, 429]
    assert (await _rpc(client, calm, "tools/list")).status_code == 200
    assert (await client.get(URL, headers=calm)).status_code == 405
