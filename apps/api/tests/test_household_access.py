import uuid

from app.config import get_settings
from tests.test_images import _tiny_png


async def _user(client, name):
    response = await client.post("/api/auth/register", json={
        "email": f"{name}@test.io", "username": name, "password": "secret1234",
    })
    assert response.status_code == 201, response.text
    body = response.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body["user"]["id"]


async def test_share_scope_revokes_search_barcode_image_and_history(client, monkeypatch, tmp_path):
    monkeypatch.setenv("MEDIA_DIR", str(tmp_path))
    get_settings.cache_clear()
    owner, _ = await _user(client, "household_owner")
    editor, editor_id = await _user(client, "household_editor")
    outsider, _ = await _user(client, "household_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    assert (await client.post(f"/api/groups/{group}/members", headers=owner, json={
        "username": "household_editor", "role": "editor",
    })).status_code == 201

    image_id = (await client.post("/api/images", headers=editor, files={
        "file": ("sample.png", _tiny_png(), "image/png"),
    })).json()["id"]
    item = (await client.post("/api/items", headers=editor, json={
        "name": "Pantry flour", "barcode": "1234", "image_id": image_id, "household_id": None,
    })).json()
    assert item["household_id"] is None
    base = f"/api/items/{item['id']}"
    image = f"/api/images/{image_id}"
    for path in (base, image, f"{base}/quantity-logs", f"{base}/batches"):
        assert (await client.get(path, headers=owner)).status_code == 404
    barcode = "/api/barcodes/1234"
    assert (await client.get("/api/items", headers=owner, params={"q": "flour"})).json()["total"] == 0
    hidden = await client.get(barcode, headers=owner)
    assert hidden.json()["local_matches"] == []
    assert (await client.patch(base, headers=editor, json={"household_id": str(uuid.uuid4())})).status_code == 404
    assert (await client.patch(base, headers=editor, json={"household_id": group})).status_code == 200

    for path in (base, image, f"{base}/quantity-logs", f"{base}/batches"):
        assert (await client.get(path, headers=owner)).status_code == 200
        assert (await client.get(path, headers=outsider)).status_code == 404
    response = await client.get("/api/items", headers=owner, params={
        "q": "flour", "owner_scope": "household", "household_id": group,
    })
    assert response.json()["total"] == 1
    assert (await client.get(barcode, headers=owner)).json()["local_matches"][0]["id"] == item["id"]
    assert (await client.get("/api/items", headers=editor, params={"owner_scope": "private"})).json()["total"] == 0
    # RO-07：家庭的擁有者／管理員／編輯者可以修改共享物品的內容，但不能改分享設定；
    # 家庭以外的人仍然看不到。
    assert (await client.patch(base, headers=owner, json={"name": "Changed"})).status_code == 200
    assert (await client.patch(base, headers=owner, json={"household_id": None})).status_code == 403
    assert (await client.patch(base, headers=outsider, json={"name": "Nope"})).status_code == 404
    assert (await client.delete(base, headers=outsider)).status_code == 404
    assert (await client.delete(f"/api/groups/{group}/members/{editor_id}", headers=editor)).status_code == 204
    assert (await client.get(base, headers=owner)).status_code == 404
    assert (await client.get(image, headers=owner)).status_code == 404
    assert (await client.get(barcode, headers=owner)).json()["local_matches"] == []
    assert (await client.get(base, headers=editor)).json()["household_id"] is None


async def test_household_invitation_is_single_use_and_ownership_can_be_transferred(client):
    owner, owner_id = await _user(client, "invite_owner")
    invited, invited_id = await _user(client, "invite_member")
    outsider, _ = await _user(client, "invite_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    invitation = f"/api/groups/{group}/invitation"
    transfer = f"/api/groups/{group}/transfer-ownership"

    assert (await client.post(invitation, headers=outsider, json={"role": "viewer"})).status_code == 404
    old = (await client.post(invitation, headers=owner, json={"role": "viewer"})).json()["token"]
    invite = (await client.post(invitation, headers=owner, json={"role": "viewer"})).json()["token"]
    assert (await client.post("/api/groups/join", headers=invited, json={"token": old})).status_code == 404
    joined = await client.post("/api/groups/join", headers=invited, json={"token": invite})
    assert joined.status_code == 200
    assert joined.json()["my_role"] == "viewer"
    assert (await client.post("/api/groups/join", headers=outsider, json={"token": invite})).status_code == 404
    assert (await client.post(transfer, headers=invited, json={"user_id": owner_id})).status_code == 404
    result = await client.post(transfer, headers=owner, json={"user_id": invited_id})
    assert result.status_code == 200
    assert result.json()["owner_id"] == invited_id
    assert result.json()["my_role"] == "admin"
    assert (await client.delete(f"/api/groups/{group}/members/{owner_id}", headers=owner)).status_code == 204
    personal = await client.post("/api/items", headers=invited, json={"name": "Owner inventory"})
    assert personal.status_code == 201


async def test_shared_item_cost_and_notes_hidden_in_list_detail_and_version_history(client):
    owner, _ = await _user(client, "private_fields_owner")
    member, _ = await _user(client, "private_fields_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    assert (await client.post(f"/api/groups/{group}/members", headers=owner, json={
        "username": "private_fields_member", "role": "editor",
    })).status_code == 201

    default = await client.put("/api/users/me/preferences", headers=owner, json={"default_household_id": group})
    assert default.json()["default_household_id"] == group
    private = await client.post("/api/items", headers=owner, json={"name": "Private rule override", "household_id": None})
    assert private.json()["household_id"] is None
    created = await client.post("/api/items", headers=owner, json={
        "name": "Shared kettle", "cost": "50", "notes": "Secret note",
    })
    item = created.json()
    assert item["household_id"] == group
    path = f"/api/items/{item['id']}"
    assert (await client.patch(path, headers=owner, json={"hide_cost": True, "hide_notes": True})).status_code == 200
    assert (await client.get(path, headers=owner)).json()["notes"] == "Secret note"
    visible = (await client.get(path, headers=member)).json()
    assert visible["cost"] is None and visible["notes"] is None
    rows = (await client.get("/api/items", headers=member)).json()["items"]
    assert len(rows) == 1 and rows[0]["cost"] is None and rows[0]["notes"] is None
    snapshots = (await client.get(f"{path}/versions", headers=member)).json()
    assert snapshots and not ({"cost", "notes"} & snapshots[0]["snapshot"].keys())
    res = await client.patch("/api/items/bulk", headers=owner, json={
        "item_ids": [item["id"], private.json()["id"]], "household_id": group,
    })
    assert res.json()["updated"] == 2
    res = await client.patch("/api/items/bulk", headers=member, json={
        "item_ids": [item["id"]], "household_id": None,
    })
    assert res.status_code == 404


async def test_family_stocktake_partitions_and_concurrent_counts(client):
    owner, _ = await _user(client, "housecount_owner")
    member, member_id = await _user(client, "housecount_member")
    outsider, _ = await _user(client, "housecount_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    assert (await client.post(f"/api/groups/{group}/members", headers=owner, json={
        "username": "housecount_member", "role": "editor",
    })).status_code == 201
    home = (await client.post("/api/locations", headers=owner, json={"name": "Kitchen"})).json()["id"]
    item = (await client.post("/api/items", headers=owner, json={
        "name": "Kitchen salt", "quantity": 4, "household_id": group, "location_id": home,
    })).json()
    other = (await client.post("/api/items", headers=member, json={
        "name": "Spare salt", "quantity": 5, "household_id": group,
    })).json()
    private = (await client.post("/api/items", headers=owner, json={"name": "Personal item", "household_id": None})).json()
    created = await client.post("/api/stocktakes", headers=owner, json={"name": "Family count", "household_id": group})
    assert created.status_code == 201
    path = f"/api/stocktakes/{created.json()['id']}"
    assert (await client.get(path, headers=outsider)).status_code == 404
    assert (await client.get(path, headers=member)).json()["can_manage"] is False
    assert (await client.post(f"{path}/scan", headers=owner, json={
        "item_id": private["id"], "actual_quantity": 1,
    })).status_code == 404
    assert (await client.patch(f"{path}/assignments", headers=owner, json={
        "location_id": home, "assignee_id": member_id,
    })).status_code == 200
    assert (await client.post(f"{path}/scan", headers=owner, json={
        "item_id": item["id"], "actual_quantity": 2,
    })).status_code == 403
    counted = await client.post(f"{path}/scan", headers=member, json={"item_id": item["id"], "actual_quantity": 2})
    assert counted.status_code == 200
    assert counted.json()["counted_by_id"] == member_id
    assert (await client.post(f"{path}/scan", headers=member, json={
        "item_id": item["id"], "actual_quantity": 3,
    })).json()["detail"]["code"] == "stocktake_scan_changed"
    recounted = await client.post(f"{path}/scan", headers=member, json={
        "item_id": item["id"], "actual_quantity": 3, "base_scanned_at": counted.json()["scanned_at"],
    })
    assert recounted.status_code == 200
    assert (await client.post(f"{path}/scan", headers=owner, json={
        "item_id": other["id"], "actual_quantity": 6,
    })).status_code == 200
    detail = (await client.get(path, headers=member)).json()
    assert [(row["counted"], row["total"]) for row in detail["partitions"]] == [(1, 1), (1, 1)]
    assert (await client.post(f"{path}/complete", headers=member)).status_code == 404
    assert (await client.post(f"{path}/complete", headers=owner)).status_code == 200
    assert (await client.get(f"/api/items/{item['id']}", headers=owner)).json()["quantity"] == 3
    assert (await client.get(f"/api/items/{other['id']}", headers=member)).json()["quantity"] == 6


async def test_temporary_viewer_expiry_revokes_shared_item_and_group_access(client, db_session):
    from datetime import UTC, datetime, timedelta
    from uuid import UUID
    from sqlalchemy import update
    from app.models.group import GroupMember

    owner, _ = await _user(client, "horizon_owner")
    viewer, viewer_id = await _user(client, "horizon_viewer")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Family"})).json()["id"]
    item = (await client.post("/api/items", headers=owner, json={
        "name": "Family inventory", "household_id": group,
    })).json()["id"]
    invite_url = f"/api/groups/{group}/invitation"
    assert (await client.post(invite_url, headers=owner, json={
        "role": "editor", "viewer_hours": 1,
    })).status_code == 422
    invitation = (await client.post(invite_url, headers=owner, json={"role": "viewer", "viewer_hours": 1})).json()
    joined = await client.post("/api/groups/join", headers=viewer, json={"token": invitation["token"]})
    assert joined.status_code == 200
    members = (await client.get(f"/api/groups/{group}", headers=owner)).json()["members"]
    assert next(row for row in members if row["user_id"] == viewer_id)["expires_at"]
    assert (await client.get(f"/api/items/{item}", headers=viewer)).status_code == 200
    assert (await client.patch(f"/api/groups/{group}/members/{viewer_id}", headers=owner, json={"role": "editor"})).status_code == 409

    await db_session.execute(update(GroupMember).where(
        GroupMember.group_id == UUID(group), GroupMember.user_id == UUID(viewer_id),
    ).values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
    await db_session.commit()

    assert (await client.get(f"/api/groups/{group}", headers=viewer)).status_code == 404
    assert (await client.get(f"/api/items/{item}", headers=viewer)).status_code == 404
    assert (await client.get("/api/items", headers=viewer)).json()["total"] == 0
    assert (await client.get("/api/users/me", headers=viewer)).json()["is_read_only"] is False
    invitation = (await client.post(invite_url, headers=owner, json={"role": "viewer", "viewer_hours": 1})).json()
    assert (await client.post("/api/groups/join", headers=viewer, json={"token": invitation["token"]})).status_code == 200
    assert (await client.get(f"/api/items/{item}", headers=viewer)).status_code == 200


async def test_invitation_preview_is_public_and_does_not_consume_the_invitation(client):
    owner, _ = await _user(client, "preview_owner")
    invited, _ = await _user(client, "preview_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "Preview family"})).json()["id"]
    invitation = (await client.post(
        f"/api/groups/{group}/invitation", headers=owner, json={"role": "viewer", "viewer_hours": 24},
    )).json()

    # 不需登入：受邀者在登入前就能看到是誰邀請加入哪個家庭群組。
    preview = await client.post("/api/groups/join/preview", json={"token": invitation["token"]})
    assert preview.status_code == 200
    body = preview.json()
    assert body["group_id"] == group
    assert body["group_name"] == "Preview family"
    assert body["owner_username"] == "preview_owner"
    assert body["member_count"] == 1
    assert body["role"] == "viewer"
    assert body["viewer_hours"] == 24
    assert body["expires_at"] == invitation["expires_at"]

    # 預覽不消耗邀請；接受後（單次使用）預覽與接受都回 404。
    again = await client.post("/api/groups/join/preview", json={"token": invitation["token"]})
    assert again.status_code == 200
    assert (await client.post("/api/groups/join", headers=invited, json={"token": invitation["token"]})).status_code == 200
    gone = await client.post("/api/groups/join/preview", json={"token": invitation["token"]})
    assert gone.status_code == 404
    assert gone.json()["detail"] == "invitation unavailable"


async def test_invitation_preview_rejects_unknown_and_malformed_tokens(client):
    unknown = await client.post("/api/groups/join/preview", json={"token": "x" * 43})
    assert unknown.status_code == 404
    assert unknown.json()["detail"] == "invitation unavailable"
    assert (await client.post("/api/groups/join/preview", json={"token": "short"})).status_code == 422
