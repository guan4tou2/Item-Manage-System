"""家人的權限：編輯者可以換照片、管批次但不能刪除；管理員可以把共用物品移到垃圾桶與還原。"""
from io import BytesIO

import pytest

from app.config import get_settings
from tests.test_household_access import _user

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


async def _family(client):
    people = {name: (await _user(client, f"perm_{name}"))[0] for name in ("owner", "admin", "editor", "viewer", "outsider")}
    group = (await client.post("/api/groups", headers=people["owner"], json={"name": "我們家"})).json()["id"]
    for name in ("admin", "editor", "viewer"):
        added = await client.post(
            f"/api/groups/{group}/members", headers=people["owner"], json={"username": f"perm_{name}", "role": name},
        )
        assert added.status_code == 201, added.text
    return people, group


async def _item(client, headers, group, **extra):
    created = await client.post(
        "/api/items", headers=headers, json={"name": "白米", "quantity": 3, "household_id": group, **extra},
    )
    assert created.status_code == 201, created.text
    return created.json()


async def _upload(client, headers):
    sent = await client.post("/api/images", headers=headers, files={"file": ("a.png", BytesIO(PNG), "image/png")})
    assert sent.status_code == 201, sent.text
    return sent.json()["id"]


async def test_editor_replaces_the_photo_and_everyone_sees_it(client):
    people, group = await _family(client)
    item = await _item(client, people["owner"], group)
    url = f"/api/items/{item['id']}"
    photo = await _upload(client, people["editor"])

    saved = await client.patch(url, headers=people["editor"], json={"image_id": photo})
    assert saved.status_code == 200 and saved.json()["image_id"] == photo
    for name in ("owner", "admin", "editor", "viewer"):
        assert (await client.get(f"/api/images/{photo}", headers=people[name])).status_code == 200, name
    assert (await client.get(f"/api/images/{photo}", headers=people["outsider"])).status_code == 404
    # 照片歸物品擁有者：上傳的人不能再把檔案刪掉；同一張重送不會失敗。
    assert (await client.delete(f"/api/images/{photo}", headers=people["editor"])).status_code == 404
    assert (await client.patch(url, headers=people["editor"], json={"image_id": photo})).status_code == 200
    # 改回私人後，家人就看不到。
    assert (await client.patch(url, headers=people["owner"], json={"household_id": None})).status_code == 200
    assert (await client.get(f"/api/images/{photo}", headers=people["editor"])).status_code == 404


async def test_photo_must_be_the_persons_own_and_not_used_elsewhere(client):
    people, group = await _family(client)
    url = f"/api/items/{(await _item(client, people['owner'], group))['id']}"
    used = await _upload(client, people["editor"])
    await _item(client, people["editor"], None, image_id=used)
    others = await _upload(client, people["admin"])
    private = await _upload(client, people["owner"])  # 物品擁有者沒有共用的照片，編輯者不能掛上來給全家看
    for photo in (used, others, private):
        assert (await client.patch(url, headers=people["editor"], json={"image_id": photo})).status_code == 404
    assert (await client.get(f"/api/images/{used}", headers=people["owner"])).status_code == 404

    photo = await _upload(client, people["editor"])
    assert (await client.patch(url, headers=people["viewer"], json={"image_id": photo})).status_code == 403
    assert (await client.patch(url, headers=people["outsider"], json={"image_id": photo})).status_code == 404
    # 儲存失敗時照片沒有轉手。
    stale = await client.patch(
        url, headers={**people["editor"], "If-Match": "2020-01-01T00:00:00Z"}, json={"image_id": photo},
    )
    assert stale.status_code == 412
    assert (await client.delete(f"/api/images/{photo}", headers=people["editor"])).status_code == 204


async def test_editor_manages_batches_without_seeing_hidden_cost(client):
    people, group = await _family(client)
    item = await _item(client, people["owner"], group, hide_cost=True, hide_notes=True, cost="99.00")
    base = f"/api/items/{item['id']}/batches"
    opened = await client.post(f"{base}/enable", headers=people["editor"])
    assert opened.status_code == 200, opened.text
    assert opened.json()["track_batches"] is True and opened.json()["cost"] is None
    mine = await client.post(base, headers=people["owner"], json={
        "quantity": 2, "expiry_date": "2099-01-01", "unit_cost": "50.00", "note": "特價",
    })
    batch = f"{base}/{mine.json()['id']}"

    changed = await client.patch(batch, headers=people["editor"], json={
        "quantity": 4, "expiry_date": "2099-02-01", "unit_cost": None, "note": None,
    })
    assert changed.status_code == 200
    assert (changed.json()["unit_cost"], changed.json()["note"]) == (None, None)
    kept = next(row for row in (await client.get(base, headers=people["owner"])).json() if row["id"] == mine.json()["id"])
    assert (kept["quantity"], kept["expiry_date"], kept["unit_cost"], kept["note"]) == (4, "2099-02-01", "50.00", "特價")

    assert (await client.post(f"{batch}/consume", headers=people["editor"], json={"quantity": 1})).status_code == 200
    assert (await client.get(f"/api/items/{item['id']}", headers=people["owner"])).json()["quantity"] == 6
    for name, status in (("viewer", 403), ("outsider", 404)):
        for call in (
            client.post(base, headers=people[name], json={"quantity": 1}),
            client.patch(batch, headers=people[name], json={"quantity": 1}),
            client.delete(batch, headers=people[name]),
            client.post(f"{base}/disable", headers=people[name]),
        ):
            assert (await call).status_code == status, name
    assert (await client.delete(batch, headers=people["editor"])).status_code == 204
    closed = await client.post(f"{base}/disable", headers=people["editor"])
    assert closed.status_code == 200 and closed.json()["quantity"] == 3


async def test_only_admins_can_trash_and_restore_shared_items(client):
    people, group = await _family(client)
    item = await _item(client, people["editor"], group, hide_cost=True, cost="99.00", hide_notes=True, notes="私下的")
    url = f"/api/items/{item['id']}"
    can = {name: (await client.get(url, headers=people[name])).json()["can_delete"] for name in ("owner", "admin", "editor", "viewer")}
    assert can == {"owner": True, "admin": True, "editor": True, "viewer": False}
    listed = (await client.get("/api/items", headers=people["admin"])).json()["items"][0]
    assert listed["can_delete"] is True

    theirs = await _item(client, people["owner"], group, name="電鍋")
    denied = f"/api/items/{theirs['id']}"
    assert (await client.get(denied, headers=people["editor"])).json()["can_delete"] is False
    assert (await client.delete(denied, headers=people["editor"])).status_code == 404
    assert (await client.delete(denied, headers=people["viewer"])).status_code == 403

    assert (await client.delete(url, headers=people["admin"])).status_code == 204
    notice = (await client.get("/api/notifications", headers=people["editor"])).json()["items"]
    assert any(row["title"] == "perm_admin 把你的「白米」移到垃圾桶" for row in notice)
    # 管理員的垃圾桶看得到，隱藏的成本與備註仍然看不到；永久刪除只有建立它的人可以。
    trashed = (await client.get("/api/items/trash", headers=people["admin"])).json()["items"]
    assert [(row["name"], row["cost"], row["notes"]) for row in trashed] == [("白米", None, None)]
    assert (await client.get("/api/items/trash", headers=people["viewer"])).json()["total"] == 0
    assert (await client.delete(f"{url}/permanent", headers=people["admin"])).status_code == 404
    assert (await client.post(f"{url}/restore", headers=people["outsider"])).status_code == 404
    assert (await client.post(f"{url}/restore", headers=people["admin"])).status_code == 204
    assert (await client.get(url, headers=people["editor"])).status_code == 200


async def test_private_items_stay_out_of_reach_of_admins(client):
    people, group = await _family(client)
    private = await _item(client, people["editor"], None, name="日記")
    url = f"/api/items/{private['id']}"
    assert (await client.delete(url, headers=people["owner"])).status_code == 404
    assert (await client.delete(url, headers=people["editor"])).status_code == 204
    assert (await client.get("/api/items/trash", headers=people["owner"])).json()["total"] == 0
    assert (await client.post(f"{url}/restore", headers=people["owner"])).status_code == 404


async def test_role_change_takes_effect_at_once_and_is_announced(client):
    people, group = await _family(client)
    url = f"/api/items/{(await _item(client, people['owner'], group))['id']}"
    members = (await client.get(f"/api/groups/{group}", headers=people["owner"])).json()["members"]
    editor = next(row["user_id"] for row in members if row["username"] == "perm_editor")
    role = f"/api/groups/{group}/members/{editor}"
    assert (await client.patch(role, headers=people["editor"], json={"role": "admin"})).status_code == 403
    assert (await client.patch(role, headers=people["admin"], json={"role": "admin"})).status_code == 200
    assert (await client.get(url, headers=people["editor"])).json()["can_delete"] is True
    titles = [row["title"] for row in (await client.get("/api/notifications", headers=people["editor"])).json()["items"]]
    assert "你在「我們家」的角色改為管理員" in titles
    assert (await client.patch(role, headers=people["admin"], json={"role": "viewer"})).status_code == 200
    assert (await client.patch(url, headers=people["editor"], json={"name": "x"})).status_code == 403


@pytest.fixture
def invite_only(monkeypatch):
    monkeypatch.setattr(get_settings(), "registration_mode", "invite")


async def _register(client, name, token=None):
    body = {"email": f"{name}@example.com", "username": name, "password": "secret1234"}
    return await client.post("/api/auth/register", json={**body, **({"invite_token": token} if token else {})})


def _auth(response):
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def _site(client):
    admin = _auth(await _register(client, "site_admin"))  # 第一個帳號就是網站管理員
    group = (await client.post("/api/groups", headers=admin, json={"name": "我們家"})).json()["id"]
    return admin, group


async def _invite(client, headers, group, **body):
    made = await client.post(f"/api/groups/{group}/invitation", headers=headers, json={"role": "editor", **body})
    assert made.status_code == 200, made.text
    return made.json()


async def test_one_link_works_with_or_without_an_account(client, invite_only):
    admin, group = await _site(client)
    first, second = await _invite(client, admin, group), await _invite(client, admin, group, role="admin")
    assert first["can_sign_up"] is True
    seen = (await client.post("/api/groups/join/preview", json={"token": second["token"]})).json()
    assert (seen["group_name"], seen["role"], seen["can_sign_up"]) == ("我們家", "admin", True)

    # 沒有帳號：用連結建立帳號就直接加入。
    new = await _register(client, "newcomer", first["token"])
    assert new.status_code == 201
    assert (await client.get("/api/groups", headers=_auth(new))).json()[0]["my_role"] == "editor"
    assert (await client.post("/api/groups/join/preview", json={"token": first["token"]})).status_code == 404

    # 已經有帳號：同一種連結按一下加入。
    plain = await client.post("/api/admin/invites", headers=admin, json={})
    other = _auth(await _register(client, "has_account", plain.json()["token"]))
    joined = await client.post("/api/groups/join", headers=other, json={"token": second["token"]})
    assert joined.status_code == 200 and joined.json()["my_role"] == "admin"
    again = await client.post("/api/groups/join", headers=_auth(new), json={"token": second["token"]})
    assert again.status_code == 404


async def test_member_opening_the_link_does_not_use_it_up(client, invite_only):
    admin, group = await _site(client)
    link = await _invite(client, admin, group)
    assert (await client.post("/api/groups/join", headers=admin, json={"token": link["token"]})).status_code == 409
    assert (await _register(client, "newcomer", link["token"])).status_code == 201


async def test_plain_signup_invites_cannot_join_a_group(client, invite_only):
    admin, _group = await _site(client)
    plain = (await client.post("/api/admin/invites", headers=admin, json={})).json()["token"]
    assert (await client.post("/api/groups/join/preview", json={"token": plain})).status_code == 404
    assert (await client.post("/api/groups/join", headers=admin, json={"token": plain})).status_code == 404


async def test_household_admins_who_do_not_run_the_site_cannot_open_registration(client, invite_only):
    admin, group = await _site(client)
    member = _auth(await _register(client, "second_admin", (await _invite(client, admin, group, role="admin"))["token"]))
    link = await _invite(client, member, group)
    assert link["can_sign_up"] is False
    assert (await _register(client, "stranger", link["token"])).status_code == 403
    guest = await _invite(client, admin, group, role="viewer", viewer_hours=24)
    assert guest["can_sign_up"] is False


async def test_transferring_the_household_cancels_unused_links(client, invite_only):
    admin, group = await _site(client)
    heir = await _register(client, "heir", (await _invite(client, admin, group))["token"])
    unused = await _invite(client, admin, group)
    moved = await client.post(
        f"/api/groups/{group}/transfer-ownership", headers=admin, json={"user_id": heir.json()["user"]["id"]},
    )
    assert moved.status_code == 200
    assert (await _register(client, "late", unused["token"])).status_code == 403
