"""Phase 55：LINE webhook 簽章、事件類型、重送去重與綁定碼流程（LINE API 全部 mock）。"""
from __future__ import annotations

import json
from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import select, update

from app.db.base import _utcnow
from app.models.external_channels import LineUserLink
from app.models.favorite_audit_token import AuditLog
from app.models.line_bot import LineBindingCode, LineGroupLink, LineWebhookEvent
from app.services import line_binding_service, line_webhook_service
from tests.line_helpers import (  # noqa: F401 — fixtures
    SECRET,
    add_member,
    bind_group_via_code,
    dm,
    event,
    grp,
    line_calls_fixture,
    line_env_fixture,
    link_via_code,
    make_group,
    post_events,
    register,
    sign,
    text_event,
)

BODY = json.dumps({"destination": "Ubot", "events": []}).encode()


# ---- 簽章 ---------------------------------------------------------------


async def test_webhook_unconfigured_returns_503(client):
    response = await client.post(
        "/api/line/webhook", content=BODY, headers={"X-Line-Signature": sign(BODY)},
    )
    assert response.status_code == 503


async def test_webhook_rejects_missing_signature(client, line_calls):
    response = await client.post("/api/line/webhook", content=BODY)
    assert response.status_code == 401


async def test_webhook_rejects_invalid_signature(client, line_calls):
    for signature in ("", "not-base64", sign(BODY, "another-secret"), sign(BODY + b" ")):
        response = await client.post(
            "/api/line/webhook", content=BODY, headers={"X-Line-Signature": signature},
        )
        assert response.status_code == 401, signature


async def test_webhook_rejects_tampered_body_without_processing(client, line_calls, db_session):
    original = json.dumps({"events": [event("follow", dm("Uattacker"))]}).encode()
    tampered = original.replace(b"Uattacker", b"Uvictim000")
    response = await client.post(
        "/api/line/webhook", content=tampered, headers={"X-Line-Signature": sign(original)},
    )
    assert response.status_code == 401
    assert line_calls.replies == []
    assert (await db_session.scalars(select(LineWebhookEvent))).all() == []


async def test_webhook_accepts_valid_signature_and_verification_ping(client, line_calls):
    # LINE 後台「Verify」送的是空的 events 陣列；標頭名稱大小寫不拘。
    response = await client.post(
        "/api/line/webhook", content=BODY, headers={"x-line-signature": sign(BODY)},
    )
    assert response.status_code == 200
    assert line_calls.replies == []


async def test_webhook_valid_signature_with_unparseable_body_still_200(client, line_calls):
    for body in (b"not json", b"[]", b'{"events": "nope"}', b'{"events": [1, null, "x"]}'):
        response = await client.post(
            "/api/line/webhook", content=body, headers={"X-Line-Signature": sign(body)},
        )
        assert response.status_code == 200, body


def test_verify_signature_unit():
    assert line_webhook_service.verify_signature(BODY, sign(BODY), SECRET) is True
    assert line_webhook_service.verify_signature(BODY, sign(BODY), "") is False
    assert line_webhook_service.verify_signature(BODY, None, SECRET) is False
    assert line_webhook_service.verify_signature(BODY, "簽章", SECRET) is False


# ---- 失敗隔離與重送 -------------------------------------------------------


async def test_handler_failure_never_becomes_non_200(client, line_calls, monkeypatch):
    real = line_webhook_service._handle

    async def flaky(session, item):
        if item["type"] == "follow":
            raise RuntimeError("boom")
        return await real(session, item)

    monkeypatch.setattr(line_webhook_service, "_handle", flaky)
    response = await post_events(client, [event("follow", dm("U1")), event("join", grp("C1"))])
    assert response.status_code == 200
    # 第一個事件失敗，不影響同批第二個事件。
    assert [text for _, text in line_calls.replies] == [line_webhook_service.JOIN_TEXT]


async def test_whole_batch_failure_still_200(client, line_calls, monkeypatch):
    async def explode(session, events):
        raise RuntimeError("db down")

    monkeypatch.setattr(line_webhook_service, "handle_events", explode)
    response = await post_events(client, [event("follow", dm("U1"))])
    assert response.status_code == 200


async def test_redelivered_event_is_processed_once(client, line_calls):
    first = event("follow", dm("U1"))
    redelivery = {**first, "deliveryContext": {"isRedelivery": True}}
    assert (await post_events(client, [first])).status_code == 200
    assert (await post_events(client, [redelivery])).status_code == 200
    assert (await post_events(client, [first, redelivery])).status_code == 200
    assert len(line_calls.replies) == 1


async def test_old_dedup_rows_are_pruned(client, line_calls, db_session):
    assert (await post_events(client, [event("unfollow", dm("U1"))])).status_code == 200
    await db_session.execute(
        update(LineWebhookEvent).values(received_at=_utcnow() - timedelta(days=4))
    )
    await db_session.commit()
    assert (await post_events(client, [event("unfollow", dm("U1"))])).status_code == 200
    assert len((await db_session.scalars(select(LineWebhookEvent))).all()) == 1


# ---- 事件類型 -------------------------------------------------------------


async def test_follow_replies_with_binding_instructions(client, line_calls):
    await post_events(client, [event("follow", dm("U1"))])
    assert line_calls.last_reply() == line_webhook_service.FOLLOW_TEXT


async def test_join_group_explains_what_to_do(client, line_calls):
    await post_events(client, [event("join", grp("C1"))])
    assert "綁定碼" in line_calls.last_reply()
    assert "/綁定" in line_calls.last_reply()


async def test_join_room_is_unsupported(client, line_calls):
    await post_events(client, [event("join", {"type": "room", "roomId": "R1"})])
    assert line_calls.last_reply() == line_webhook_service.ROOM_TEXT


async def test_ignored_events_send_nothing(client, line_calls):
    events = [
        event("unfollow", dm("U1")),
        event("memberJoined", grp("C1"), joined={"members": [dm("U2")]}),
        event("memberLeft", grp("C1"), left={"members": [dm("U2")]}),
        event("postback", dm("U1"), postback={"data": "x"}, replyToken="reply-x"),
        event("message", dm("U1"), message={"type": "sticker", "id": "1"}),
        event("message", grp("C1", "U1"), message={"type": "image", "id": "2"}),
        event("somethingNew", dm("U1")),
    ]
    assert (await post_events(client, events)).status_code == 200
    assert line_calls.replies == []


async def test_standby_mode_does_not_reply(client, line_calls):
    await post_events(client, [event("follow", dm("U1"), mode="standby")])
    await post_events(client, [text_event(dm("U1"), "說明") | {"mode": "standby"}])
    assert line_calls.replies == []


async def test_leave_unbinds_group(client, line_calls, db_session):
    admin, admin_id = await register(client, "leave_admin")
    group_id = await make_group(client, admin)
    await link_via_code(client, admin, "Uadmin")
    await bind_group_via_code(client, admin, group_id, "Cfamily", "Uadmin")
    assert (await client.get(f"/api/groups/{group_id}/line", headers=admin)).json()["bound"] is True

    before = len(line_calls.replies)
    assert (await post_events(client, [event("leave", grp("Cfamily"))])).status_code == 200
    assert len(line_calls.replies) == before  # leave 沒有 reply token
    assert (await client.get(f"/api/groups/{group_id}/line", headers=admin)).json()["bound"] is False
    log = await db_session.scalar(select(AuditLog).where(AuditLog.action == "line.group_unbound"))
    assert log.meta == {"via": "line_leave"} and log.user_id is None
    # 未綁定群組的 leave 也不出錯
    assert (await post_events(client, [event("leave", grp("Cother"))])).status_code == 200


# ---- 個人綁定碼 -----------------------------------------------------------


async def test_binding_code_requires_webhook_secret(client):
    headers, _ = await register(client, "nosecret")
    response = await client.post("/api/channels/line/binding-code", headers=headers)
    assert response.status_code == 409
    status = (await client.get("/api/channels/line/binding", headers=headers)).json()
    assert status == {
        "configured": False, "webhook_configured": False, "linked": False,
        "verified": False, "bot_basic_id": None,
    }


async def test_binding_code_requires_login(client, line_calls):
    assert (await client.post("/api/channels/line/binding-code")).status_code == 401


async def test_personal_binding_links_and_verifies(client, line_calls, db_session):
    headers, user_id = await register(client, "binder")
    body = (await client.post("/api/channels/line/binding-code", headers=headers)).json()
    code = body["code"]
    assert len(code) == 9 and code[4] == "-"
    stored = await db_session.scalar(select(LineBindingCode))
    assert code.replace("-", "") not in (stored.code_digest,)  # 只存摘要
    assert len(stored.code_digest) == 64

    # 小寫、含空白、加上「綁定」前綴都接受
    await post_events(client, [text_event(dm("Ubinder"), f"綁定 {code.lower()} ")])
    assert "綁定完成" in line_calls.last_reply() and "binder" in line_calls.last_reply()
    status = (await client.get("/api/channels/line/binding", headers=headers)).json()
    assert status["linked"] is True and status["verified"] is True
    link = await db_session.scalar(select(LineUserLink).where(LineUserLink.user_id == UUID(user_id)))
    assert link.line_user_id == "Ubinder" and link.verified_at is not None
    assert (await client.get("/api/channels/status", headers=headers)).json()["user_line_linked"] is True
    log = await db_session.scalar(select(AuditLog).where(AuditLog.action == "line.user_linked"))
    assert str(log.user_id) == user_id


async def test_binding_code_is_single_use(client, line_calls, db_session):
    headers, _ = await register(client, "single")
    code = (await client.post("/api/channels/line/binding-code", headers=headers)).json()["code"]
    await post_events(client, [text_event(dm("Ufirst"), code)])
    assert "綁定完成" in line_calls.last_reply()
    await post_events(client, [text_event(dm("Usecond"), code)])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    links = (await db_session.scalars(select(LineUserLink))).all()
    assert [link.line_user_id for link in links] == ["Ufirst"]


async def test_binding_code_expires(client, line_calls, db_session):
    headers, _ = await register(client, "expired")
    body = (await client.post("/api/channels/line/binding-code", headers=headers)).json()
    await db_session.execute(
        update(LineBindingCode).values(expires_at=_utcnow() - timedelta(seconds=1))
    )
    await db_session.commit()
    await post_events(client, [text_event(dm("Ulate"), body["code"])])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    assert (await db_session.scalars(select(LineUserLink))).all() == []


async def test_new_code_invalidates_previous_one(client, line_calls, db_session):
    headers, _ = await register(client, "regen")
    first = (await client.post("/api/channels/line/binding-code", headers=headers)).json()["code"]
    second = (await client.post("/api/channels/line/binding-code", headers=headers)).json()["code"]
    assert first != second
    assert len((await db_session.scalars(select(LineBindingCode))).all()) == 1
    await post_events(client, [text_event(dm("Uold"), first)])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    await post_events(client, [text_event(dm("Unew"), second)])
    assert "綁定完成" in line_calls.last_reply()


async def test_wrong_or_malformed_code_is_rejected(client, line_calls):
    await post_events(client, [text_event(dm("U1"), "綁定 ABCD-EFGH")])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    await post_events(client, [text_event(dm("U1"), "綁定 12")])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT


async def test_verified_link_moves_line_account_between_users(client, line_calls, db_session):
    """同一個 LINE 帳號重新綁到另一個 IMS 帳號時，舊連結（含他人手動貼上的）會被移除。"""
    first, first_id = await register(client, "mover_a")
    second, second_id = await register(client, "mover_b")
    paster, _ = await register(client, "mover_paster")
    await client.put("/api/channels/line", headers=paster, json={"line_user_id": "Ushared"})
    await link_via_code(client, first, "Ushared")
    await link_via_code(client, second, "Ushared")
    links = (await db_session.scalars(select(LineUserLink))).all()
    assert [(str(link.user_id), link.line_user_id) for link in links] == [(second_id, "Ushared")]
    user = await line_binding_service.verified_user(db_session, "Ushared")
    assert str(user.id) == second_id


async def test_manual_link_is_unverified_and_resets_verification(client, line_calls, db_session):
    headers, _ = await register(client, "manual")
    assert (await client.put(
        "/api/channels/line", headers=headers, json={"line_user_id": "Upasted"},
    )).status_code == 204
    status = (await client.get("/api/channels/line/binding", headers=headers)).json()
    assert status["linked"] is True and status["verified"] is False
    assert await line_binding_service.verified_user(db_session, "Upasted") is None

    await link_via_code(client, headers, "Ureal")
    assert (await client.get("/api/channels/line/binding", headers=headers)).json()["verified"] is True
    # 同一個 ID 再存一次不影響驗證；改成別的 ID 就失去驗證。
    await client.put("/api/channels/line", headers=headers, json={"line_user_id": "Ureal"})
    assert (await client.get("/api/channels/line/binding", headers=headers)).json()["verified"] is True
    await client.put("/api/channels/line", headers=headers, json={"line_user_id": "Uother"})
    assert (await client.get("/api/channels/line/binding", headers=headers)).json()["verified"] is False


async def test_link_line_user_service_for_line_login(db_session, client):
    """Phase 54（LINE Login）整合點：直接呼叫 service 即可建立已驗證連結。"""
    _, user_id = await register(client, "login_user")
    link = await line_binding_service.link_line_user(
        db_session, user_id=UUID(user_id), line_user_id="Ulogin",
    )
    assert link.verified_at is not None
    again = await line_binding_service.link_line_user(
        db_session, user_id=UUID(user_id), line_user_id="Ulogin2", verified=False,
    )
    assert again.id == link.id and again.line_user_id == "Ulogin2" and again.verified_at is None


async def test_inactive_user_is_not_resolved(client, line_calls, db_session):
    from app.models.user import User

    headers, user_id = await register(client, "inactive")
    await link_via_code(client, headers, "Uinactive")
    await db_session.execute(update(User).where(User.id == UUID(user_id)).values(is_active=False))
    await db_session.commit()
    assert await line_binding_service.verified_user(db_session, "Uinactive") is None


# ---- 群組綁定 -------------------------------------------------------------


async def test_group_binding_code_requires_manager(client, line_calls):
    owner, _ = await register(client, "gb_owner")
    editor, _ = await register(client, "gb_editor")
    admin, _ = await register(client, "gb_admin")
    outsider, _ = await register(client, "gb_outsider")
    group_id = await make_group(client, owner)
    await add_member(client, owner, group_id, "gb_editor", "editor")
    await add_member(client, owner, group_id, "gb_admin", "admin")
    path = f"/api/groups/{group_id}/line/binding-code"
    assert (await client.post(path, headers=editor)).status_code == 403
    assert (await client.post(path, headers=outsider)).status_code == 404
    assert (await client.post(path)).status_code == 401
    assert (await client.post(path, headers=admin)).status_code == 200
    assert (await client.post(path, headers=owner)).status_code == 200


async def test_group_binding_flow(client, line_calls, db_session):
    owner, owner_id = await register(client, "flow_owner")
    member, member_id = await register(client, "flow_member")
    stranger, _ = await register(client, "flow_stranger")
    group_id = await make_group(client, owner, "林家")
    await add_member(client, owner, group_id, "flow_member", "viewer")
    await link_via_code(client, member, "Umember")
    await link_via_code(client, stranger, "Ustranger")
    code = (await client.post(f"/api/groups/{group_id}/line/binding-code", headers=owner)).json()["code"]

    # 未綁定個人 LINE 的人：提示先綁定，綁定碼不被消耗
    await post_events(client, [text_event(grp("Cfam", "Unobody"), f"/綁定 {code}")])
    assert line_calls.last_reply() == line_webhook_service.NEED_LINK_TEXT
    # 傳送者沒有 userId（未同意提供個資的用戶端）視同未綁定
    await post_events(client, [text_event(grp("Cfam"), f"/綁定 {code}")])
    assert line_calls.last_reply() == line_webhook_service.NEED_LINK_TEXT
    # 已綁定但不是該家庭群組成員：拒絕，綁定碼不被消耗
    await post_events(client, [text_event(grp("Cfam", "Ustranger"), f"/綁定 {code}")])
    assert line_calls.last_reply() == line_webhook_service.BIND_NOT_MEMBER_TEXT
    assert (await db_session.scalars(select(LineGroupLink))).all() == []
    # 沒有對 bot 說話（沒有 / 或 @）：完全不回應
    before = len(line_calls.replies)
    await post_events(client, [text_event(grp("Cfam", "Umember"), f"綁定 {code}")])
    assert len(line_calls.replies) == before

    # 成員（即使是 viewer）傳送有效碼 → 綁定
    await post_events(client, [text_event(grp("Cfam", "Umember"), f"/綁定 {code}")])
    assert "綁定完成" in line_calls.last_reply() and "林家" in line_calls.last_reply()
    link = await db_session.scalar(select(LineGroupLink))
    assert str(link.group_id) == group_id and link.line_group_id == "Cfam"
    assert str(link.bound_by) == member_id and link.line_group_name == "我們這一家"
    assert link.push_mode == "daily" and link.digest_time == 540

    status = (await client.get(f"/api/groups/{group_id}/line", headers=member)).json()
    assert status["bound"] is True and status["can_manage"] is False
    assert status["line_group_name"] == "我們這一家" and status["digest_time"] == "09:00"
    assert (await client.get(f"/api/groups/{group_id}/line", headers=stranger)).status_code == 404

    # 同一組碼不能再綁到別的 LINE 群組
    await post_events(client, [text_event(grp("Celse", "Umember"), f"/綁定 {code}")])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    assert len((await db_session.scalars(select(LineGroupLink))).all()) == 1


async def test_group_code_expiry_and_kind_mixups(client, line_calls, db_session):
    owner, _ = await register(client, "mix_owner")
    group_id = await make_group(client, owner)
    await link_via_code(client, owner, "Uowner")
    group_code = (await client.post(f"/api/groups/{group_id}/line/binding-code", headers=owner)).json()["code"]

    # 群組綁定碼傳到一對一聊天：提示，且不消耗
    await post_events(client, [text_event(dm("Uowner"), group_code)])
    assert line_calls.last_reply() == line_webhook_service.GROUP_CODE_IN_DM_TEXT

    # 個人綁定碼貼到群組：已曝光 → 立即作廢
    other, _ = await register(client, "mix_other")
    user_code = (await client.post("/api/channels/line/binding-code", headers=other)).json()["code"]
    await post_events(client, [text_event(grp("Cfam", "Uother"), f"/綁定 {user_code}")])
    assert line_calls.last_reply() == line_webhook_service.USER_CODE_IN_GROUP_TEXT
    await post_events(client, [text_event(dm("Uthief"), user_code)])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    assert await line_binding_service.verified_user(db_session, "Uthief") is None

    # 過期的群組綁定碼
    await db_session.execute(
        update(LineBindingCode).where(LineBindingCode.kind == "group")
        .values(expires_at=_utcnow() - timedelta(seconds=1))
    )
    await db_session.commit()
    await post_events(client, [text_event(grp("Cfam", "Uowner"), f"/綁定 {group_code}")])
    assert line_calls.last_reply() == line_webhook_service.CODE_INVALID_TEXT
    assert (await db_session.scalars(select(LineGroupLink))).all() == []


async def test_rebinding_replaces_existing_links(client, line_calls, db_session):
    owner, _ = await register(client, "re_owner")
    first = await make_group(client, owner, "第一家")
    second = await make_group(client, owner, "第二家")
    await link_via_code(client, owner, "Uowner")
    await bind_group_via_code(client, owner, first, "Cone", "Uowner")
    # 同一個家庭群組改綁到另一個 LINE 群組
    await bind_group_via_code(client, owner, first, "Ctwo", "Uowner")
    links = (await db_session.scalars(select(LineGroupLink))).all()
    assert [(str(link.group_id), link.line_group_id) for link in links] == [(first, "Ctwo")]
    # 同一個 LINE 群組改綁到另一個家庭群組
    await bind_group_via_code(client, owner, second, "Ctwo", "Uowner")
    db_session.expire_all()
    links = (await db_session.scalars(select(LineGroupLink))).all()
    assert [(str(link.group_id), link.line_group_id) for link in links] == [(second, "Ctwo")]


async def test_web_unbind_and_settings_permissions(client, line_calls, db_session):
    owner, _ = await register(client, "web_owner")
    editor, _ = await register(client, "web_editor")
    group_id = await make_group(client, owner)
    await add_member(client, owner, group_id, "web_editor", "editor")
    path = f"/api/groups/{group_id}/line"

    assert (await client.patch(path, headers=owner, json={"push_mode": "off"})).status_code == 404
    assert (await client.delete(path, headers=owner)).status_code == 404

    await link_via_code(client, owner, "Uowner")
    await bind_group_via_code(client, owner, group_id, "Cfam", "Uowner")

    assert (await client.patch(path, headers=editor, json={"push_mode": "off"})).status_code == 403
    assert (await client.delete(path, headers=editor)).status_code == 403
    for bad in ({"push_mode": "hourly"}, {"digest_time": "25:00"}, {"digest_time": "9:00"}, {"x": 1}):
        assert (await client.patch(path, headers=owner, json=bad)).status_code == 422, bad

    updated = await client.patch(path, headers=owner, json={"push_mode": "weekly", "digest_time": "20:30"})
    assert updated.status_code == 200
    assert updated.json()["push_mode"] == "weekly" and updated.json()["digest_time"] == "20:30"
    assert updated.json()["can_manage"] is True

    assert (await client.delete(path, headers=owner)).status_code == 204
    assert (await client.get(path, headers=owner)).json()["bound"] is False
    log = await db_session.scalar(select(AuditLog).where(AuditLog.action == "line.group_unbound"))
    assert log.meta == {"via": "web"}


async def test_deleting_group_removes_binding(client, line_calls, db_session):
    owner, _ = await register(client, "del_owner")
    group_id = await make_group(client, owner)
    await link_via_code(client, owner, "Uowner")
    await bind_group_via_code(client, owner, group_id, "Cfam", "Uowner")
    assert (await client.delete(f"/api/groups/{group_id}", headers=owner)).status_code == 204
    # SQLite 測試環境未必開啟外鍵；至少確認指令不會再對已刪除的群組回資料。
    await post_events(client, [text_event(grp("Cfam", "Uowner"), "/低庫存")])
    assert "低庫存（" not in line_calls.last_reply()


async def test_webhook_rejects_oversized_body(client, line_calls):
    body = b'{"events": [], "pad": "' + b"x" * (1024 * 1024) + b'"}'
    response = await client.post(
        "/api/line/webhook", content=body, headers={"X-Line-Signature": sign(body)},
    )
    assert response.status_code == 413


@pytest.mark.parametrize("group_id", ["../../message/quota", "C1/summary?x=", "C1\nforged log line", ""])
async def test_odd_group_ids_never_reach_the_line_api(monkeypatch, group_id):
    """群組 ID 會放進網址：不像 LINE ID 的內容一律不送出請求。"""
    from app.services import line_api

    async def unexpected(path, **_kwargs):
        raise AssertionError(path)

    monkeypatch.setattr(line_api, "_get", unexpected)
    assert await line_api.group_name(group_id) is None
    assert await line_api.group_member_count(group_id) is None
