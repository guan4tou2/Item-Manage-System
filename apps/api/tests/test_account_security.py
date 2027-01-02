"""拿到已登入的裝置、一把權杖或一條舊連結的人，不能把帳號或家庭留在手上。"""
import logging

import pytest
from PIL import Image as PilImage
from sqlalchemy import func, select

from app.logging_config import configure_logging
from app.models.external_channels import WebPushSubscription
from app.models.favorite_audit_token import AuditLog
from app.models.job_run import JobRun
from app.models.login_attempt import LoginAttempt
from app.models.oauth import Invite
from app.models.user import User
from app.services import ai_provider, password_recovery_service

PASSWORD = "secret1234"


async def _user(client, name: str) -> dict[str, str]:
    await client.post("/api/auth/register", json={
        "email": f"{name}@example.com", "username": name, "password": PASSWORD,
    })
    return await _login(client, name)


async def _login(client, name: str, password: str = PASSWORD) -> dict[str, str]:
    done = await client.post("/api/auth/login", json={"username": name, "password": password})
    assert done.status_code == 200, done.text
    return {"Authorization": f"Bearer {done.json()['access_token']}"}


async def _pat(client, headers) -> dict[str, str]:
    made = await client.post(
        "/api/users/me/tokens", headers=headers, json={"name": "ci", "current_password": PASSWORD},
    )
    assert made.status_code == 201, made.text
    return {"Authorization": f"Bearer {made.json()['token']}"}


async def _push(client, headers, endpoint: str) -> None:
    done = await client.post("/api/channels/web-push/subscriptions", headers=headers, json={
        "endpoint": f"https://push.example.com/{endpoint}", "p256dh": "p", "auth": "a",
    })
    assert done.status_code == 201, done.text


async def _pushes(db_session) -> int:
    return await db_session.scalar(select(func.count(WebPushSubscription.id)))


# --- 目前的密碼 ------------------------------------------------------------


@pytest.mark.parametrize("extra, detail", [
    ({}, "current_password required"), ({"current_password": "wrong-guess"}, "current_password incorrect"),
])
async def test_an_unlocked_device_cannot_change_email_or_create_a_token(client, extra, detail):
    headers = await _user(client, "unlocked")
    email = await client.patch("/api/users/me", headers=headers, json={"email": "thief@example.com", **extra})
    token = await client.post("/api/users/me/tokens", headers=headers, json={"name": "x", **extra})
    assert [(r.status_code, r.json()["detail"]) for r in (email, token)] == [(422, detail)] * 2
    assert (await client.get("/api/users/me", headers=headers)).json()["email"] == "unlocked@example.com"
    assert (await client.get("/api/users/me/tokens", headers=headers)).json() == []


async def test_profile_changes_that_keep_the_email_need_no_password(client):
    headers = await _user(client, "renamer")
    done = await client.patch(
        "/api/users/me", headers=headers, json={"email": "renamer@example.com", "username": "renamed"},
    )
    assert done.status_code == 200 and done.json()["username"] == "renamed"


async def test_changing_the_email_tells_the_old_address_and_is_audited(client, db_session, monkeypatch):
    sent = []

    async def deliver(to, subject, body, **_):
        sent.append(to)

    monkeypatch.setattr(password_recovery_service, "deliver_email", deliver)
    headers = await _user(client, "mover")
    done = await client.patch(
        "/api/users/me", headers=headers, json={"email": "moved@example.com", "current_password": PASSWORD},
    )
    assert done.status_code == 200
    assert sent == ["mover@example.com"]
    rows = (await db_session.scalars(select(AuditLog).where(AuditLog.action == "user.email_changed"))).all()
    assert len(rows) == 1 and "example.com" not in str(rows[0].meta)


async def test_guessing_the_current_password_is_throttled_like_sign_in(client):
    headers = await _user(client, "guessed")
    body = {"current_password": "wrong-guess", "new_password": "another5678"}
    codes = [
        (await client.post("/api/users/me/change-password", headers=headers, json=body)).status_code
        for _ in range(6)
    ]
    assert codes == [422] * 5 + [429]
    right = await client.post("/api/users/me/change-password", headers=headers, json={**body, "current_password": PASSWORD})
    assert right.status_code == 429


# --- 存取權杖 ----------------------------------------------------------------


async def test_a_token_cannot_create_tokens_or_change_the_password(client):
    headers = await _user(client, "pat_owner")
    pat = await _pat(client, headers)
    again = await client.post(
        "/api/users/me/tokens", headers=pat, json={"name": "backup", "current_password": PASSWORD},
    )
    change = await client.post("/api/users/me/change-password", headers=pat, json={
        "current_password": PASSWORD, "new_password": "another5678",
    })
    assert (again.status_code, change.status_code) == (403, 403)
    assert (await client.get("/api/items", headers=pat)).status_code == 200


async def test_recovering_the_account_removes_every_token_and_push_device(client, db_session, monkeypatch):
    headers = await _user(client, "recovered")
    pat = await _pat(client, headers)
    await _push(client, headers, "r1")
    monkeypatch.setattr(password_recovery_service, "recovery_url", lambda: "https://ims.example.com/reset-password")
    token = await password_recovery_service.issue_token(db_session, "recovered@example.com")
    done = await client.post("/api/auth/reset-password", json={"token": token, "password": "another5678"})
    assert done.status_code == 204
    assert (await client.get("/api/items", headers=pat)).status_code == 401
    assert await _pushes(db_session) == 0


@pytest.mark.parametrize("how", ["logout_all", "password"])
async def test_signing_out_other_devices_stops_their_push(client, db_session, how):
    other = await _user(client, "bystander")
    headers = await _user(client, "lost_phone")
    await _push(client, other, "keep")
    await _push(client, headers, "lost")
    if how == "logout_all":
        done = await client.post("/api/auth/logout-all", headers=headers)
    else:
        done = await client.post("/api/users/me/change-password", headers=headers, json={
            "current_password": PASSWORD, "new_password": "another5678",
        })
    assert done.status_code < 300
    assert (await db_session.scalars(select(WebPushSubscription.endpoint))).all() == ["https://push.example.com/keep"]


# --- 使用者名稱 --------------------------------------------------------------


async def test_a_lookalike_username_cannot_reset_someone_elses_lockout(client, db_session):
    await _user(client, "dad")
    attacker = await _user(client, "teen")
    taken = await client.patch("/api/users/me", headers=attacker, json={"username": "dad "})
    register = await client.post("/api/auth/register", json={
        "email": "x@example.com", "username": " dad", "password": PASSWORD,
    })
    assert (taken.status_code, register.status_code) == (409, 409)
    assert (await db_session.scalar(select(func.count(User.id)).where(User.username == "dad"))) == 1
    assert (await client.post("/api/auth/login", json={"username": " dad ", "password": PASSWORD})).status_code == 200
    assert await db_session.scalar(select(func.count(LoginAttempt.id))) == 0


# --- 家庭 --------------------------------------------------------------------


async def _household(client, owner) -> str:
    return (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]


async def _add(client, owner, group: str, name: str, role: str) -> str:
    done = await client.post(f"/api/groups/{group}/members", headers=owner, json={"username": name, "role": role})
    assert done.status_code == 201, done.text
    return done.json()["user_id"]


@pytest.mark.parametrize("how", ["removed", "demoted", "left"])
async def test_a_former_admin_cannot_return_with_an_old_invitation(client, how):
    owner, admin = await _user(client, "fam_owner"), await _user(client, "fam_admin")
    group = await _household(client, owner)
    member = await _add(client, owner, group, "fam_admin", "admin")
    kept = (await client.post(f"/api/groups/{group}/invitation", headers=admin, json={"role": "admin"})).json()["token"]
    if how == "demoted":
        done = await client.patch(f"/api/groups/{group}/members/{member}", headers=owner, json={"role": "viewer"})
        assert done.status_code == 200, done.text
    await client.delete(f"/api/groups/{group}/members/{member}", headers=admin if how != "removed" else owner)
    again = await client.post("/api/groups/join", headers=admin, json={"token": kept})
    assert again.status_code == 404
    assert (await client.get(f"/api/groups/{group}", headers=admin)).status_code == 404


async def test_removing_an_ordinary_member_keeps_the_invitation(client):
    owner, _, guest = [await _user(client, name) for name in ("keep_owner", "keep_member", "keep_guest")]
    group = await _household(client, owner)
    member = await _add(client, owner, group, "keep_member", "editor")
    token = (await client.post(f"/api/groups/{group}/invitation", headers=owner, json={"role": "editor"})).json()["token"]
    await client.delete(f"/api/groups/{group}/members/{member}", headers=owner)
    assert (await client.post("/api/groups/join", headers=guest, json={"token": token})).status_code == 200


async def test_deactivating_a_user_voids_their_invitations(client, db_session):
    admin = await _user(client, "site_admin")
    await client.post("/api/auth/bootstrap-admin", headers=admin)
    await _user(client, "other_admin")
    other = await db_session.scalar(select(User).where(User.username == "other_admin"))
    other.is_admin = True
    await db_session.commit()
    other_headers = await _login(client, "other_admin")
    made = await client.post("/api/admin/invites", headers=other_headers, json={})
    assert made.status_code == 201, made.text
    done = await client.patch(f"/api/admin/users/{other.id}", headers=admin, json={"is_active": False})
    assert done.status_code == 200, done.text
    assert await db_session.scalar(select(Invite.revoked_at)) is not None


async def test_being_added_to_a_household_notifies_the_person(client):
    owner, added = await _user(client, "adder"), await _user(client, "added")
    await _add(client, owner, await _household(client, owner), "added", "editor")
    rows = (await client.get("/api/notifications", headers=added)).json()["items"]
    assert [row["title"] for row in rows if row["type"] == "group.added"] == ["adder 把你加入「家」"]


# --- 物品 --------------------------------------------------------------------


async def _transfer(client, sender, item: str) -> str:
    made = await client.post("/api/transfers", headers=sender, json={"item_id": item, "to_username": "receiver"})
    assert made.status_code == 201, made.text
    return made.json()["id"]


@pytest.mark.parametrize("action, renamer", [("accept", "receiver"), ("reject", "sender"), ("cancel", "sender")])
async def test_a_finished_transfer_does_not_follow_later_renames(client, action, renamer):
    people = {name: await _user(client, name) for name in ("sender", "receiver")}
    item = (await client.post("/api/items", headers=people["sender"], json={"name": "舊名稱"})).json()["id"]
    transfer = await _transfer(client, people["sender"], item)
    actor = people["sender" if action == "cancel" else "receiver"]
    done = await client.post(f"/api/transfers/{transfer}/{action}", headers=actor)
    assert done.status_code == 200 and done.json()["item_name"] == "舊名稱"
    renamed = await client.patch(f"/api/items/{item}", headers=people[renamer], json={"name": "私人的新名稱"})
    assert renamed.status_code == 200, renamed.text
    other = people["sender" if renamer == "receiver" else "receiver"]
    assert [row["item_name"] for row in (await client.get("/api/transfers", headers=other)).json()] == ["舊名稱"]


async def test_an_accepted_item_drops_the_senders_private_places_and_tags(client):
    sender, receiver = await _user(client, "sender"), await _user(client, "receiver")
    place = (await client.post("/api/locations", headers=sender, json={"name": "我的保險箱"})).json()["id"]
    category = (await client.post("/api/categories", headers=sender, json={"name": "私人分類"})).json()["id"]
    item = (await client.post("/api/items", headers=sender, json={
        "name": "相機", "location_id": place, "category_id": category, "tag_names": ["禮物"],
    })).json()
    assert item["location"] and item["category"] and len(item["tags"]) == 1
    transfer = await _transfer(client, sender, item["id"])
    assert (await client.post(f"/api/transfers/{transfer}/accept", headers=receiver)).status_code == 200
    got = (await client.get(f"/api/items/{item['id']}", headers=receiver)).json()
    assert (got["location"], got["category"]) == (None, None)
    assert [tag["name"] for tag in got["tags"]] == ["禮物"]
    assert got["tags"][0]["id"] != item["tags"][0]["id"]


async def test_deleting_a_shared_place_does_not_count_private_items(client):
    owner, editor = await _user(client, "loc_owner"), await _user(client, "loc_editor")
    group = await _household(client, owner)
    await _add(client, owner, group, "loc_editor", "editor")
    place = (await client.post(
        "/api/locations", headers=owner, json={"name": "客廳", "household_id": group},
    )).json()["id"]
    hidden = await client.post("/api/items", headers=owner, json={
        "name": "私人的東西", "location_id": place, "household_id": None,
    })
    assert hidden.status_code == 201, hidden.text
    for headers, count in ((editor, 0), (owner, 1)):
        refused = await client.delete(f"/api/locations/{place}", headers=headers)
        assert refused.status_code == 409
        assert refused.json()["detail"]["items"] == count


# --- 其他 --------------------------------------------------------------------


async def test_job_errors_are_only_shown_to_site_admins(client, db_session):
    member = await _user(client, "job_member")
    db_session.add(JobRun(
        job_name="expiry-scan", status="failed",
        result={"processed": 0, "emitted": 0, "errors": ["IntegrityError: 私人的禮物"]},
    ))
    await db_session.commit()
    url = "/api/jobs/expiry-scan/status"
    seen = (await client.get(url, headers=member)).json()["last_run"]
    assert (seen["status"], seen["result"]["errors"]) == ("failed", [])
    await client.post("/api/auth/bootstrap-admin", headers=member)
    assert (await client.get(url, headers=member)).json()["last_run"]["result"]["errors"] == ["IntegrityError: 私人的禮物"]


def test_outbound_urls_are_not_logged():
    configure_logging("text", "INFO")
    assert not logging.getLogger("httpx").isEnabledFor(logging.INFO)


def test_ai_photos_only_accept_the_upload_formats(tmp_path):
    path = tmp_path / "photo.bmp"
    PilImage.new("RGB", (4, 4)).save(path)
    with pytest.raises(ai_provider.AiUpstreamError):
        ai_provider.normalize_image(path.read_bytes())
