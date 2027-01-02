"""新物品給誰看：跟著位置走，而且每一種新增方式都用同一條規則。"""
from __future__ import annotations

from uuid import UUID, uuid4

import pytest

from app.models.ai_draft import AiDraftItem
from tests.test_household_access import _user


@pytest.fixture
async def home(client):
    tag = uuid4().hex[:6]
    owner, owner_id = await _user(client, f"own_{tag}")
    editor, editor_id = await _user(client, f"edi_{tag}")
    group = (await client.post("/api/groups", headers=owner, json={"name": "我們家"})).json()["id"]
    await client.post(f"/api/groups/{group}/members", headers=owner, json={"username": f"edi_{tag}", "role": "editor"})
    kitchen = await client.post("/api/locations", headers=owner, json={"name": "廚房", "household_id": group})
    fridge = await client.post("/api/locations", headers=owner, json={"name": "冰箱", "parent_id": kitchen.json()["id"]})
    room = await client.post("/api/locations", headers=editor, json={"name": "我的房間", "household_id": None})
    return {
        "owner": owner, "editor": editor, "editor_id": UUID(str(editor_id)), "group": group,
        "fridge": fridge.json()["id"], "room": room.json()["id"],
    }


async def _add(client, auth, **body):
    created = await client.post("/api/items", headers=auth, json={"name": "牛奶", **body})
    assert created.status_code == 201, created.text
    return created.json()["household_id"]


async def test_place_decides_who_sees_a_new_item(client, home):
    for who in ("owner", "editor"):
        assert await _add(client, home[who], location_id=home["fridge"]) == home["group"]
        assert await _add(client, home[who]) == home["group"]
    assert await _add(client, home["editor"], location_id=home["room"]) is None
    # 自己選的永遠算數
    assert await _add(client, home["editor"], location_id=home["fridge"], household_id=None) is None
    assert await _add(client, home["editor"], location_id=home["room"], household_id=home["group"]) == home["group"]


async def test_without_a_place_never_guesses_between_households(client, home):
    second = (await client.post("/api/groups", headers=home["owner"], json={"name": "阿嬤家"})).json()["id"]
    assert await _add(client, home["owner"]) is None
    await client.put("/api/users/me/preferences", headers=home["owner"], json={"default_household_id": second})
    assert await _add(client, home["owner"]) == second
    # 位置比偏好優先
    assert await _add(client, home["owner"], location_id=home["fridge"]) == home["group"]


async def test_someone_alone_or_only_viewing_elsewhere_stays_private(client, home):
    name = f"solo_{uuid4().hex[:6]}"
    solo, _ = await _user(client, name)
    assert await _add(client, solo) is None
    own = (await client.post("/api/groups", headers=solo, json={"name": "自己家"})).json()["id"]
    await client.post(f"/api/groups/{home['group']}/members", headers=home["owner"], json={"username": name, "role": "viewer"})
    assert await _add(client, solo) == own


async def test_photo_and_receipt_drafts_follow_the_same_rule(client, home, db_session):
    for source, place, expected in (
        ("batch_photo", "fridge", home["group"]), ("receipt", "room", None), ("receipt", None, home["group"]),
    ):
        draft = AiDraftItem(owner_id=home["editor_id"], source=source, status="ready", payload={"version": 1, "ai": None, "history": {"category": None, "location": None, "tags": []}})
        db_session.add(draft)
        await db_session.commit()
        accepted = await client.post(f"/api/ai/drafts/{draft.id}/accept", headers=home["editor"], json={
            "name": f"{source}-{place}", "location_id": home[place] if place else None,
        })
        assert accepted.status_code in (200, 201), accepted.text
        listed = await client.get("/api/items", headers=home["editor"], params={"q": f"{source}-{place}"})
        assert listed.json()["items"][0]["household_id"] == expected


async def test_csv_rows_follow_their_own_place(client, home):
    content = "name,location_path\n醬油,廚房/冰箱\n日記,我的房間\n膠帶,\n衛生紙,儲藏室/上層\n"
    done = await client.post(
        "/api/items/bulk-import", headers=home["editor"], files={"file": ("items.csv", content.encode(), "text/csv")},
    )
    assert done.status_code == 200 and done.json()["created_count"] == 4, done.text
    rows = (await client.get("/api/items", headers=home["editor"])).json()["items"]
    assert {row["name"]: row["household_id"] for row in rows} == {
        "醬油": home["group"], "日記": None, "膠帶": home["group"], "衛生紙": home["group"],
    }


async def test_family_can_find_and_fill_in_missing_places(client, home):
    await _add(client, home["owner"])
    await _add(client, home["owner"], location_id=home["fridge"])
    missing = (await client.get("/api/items", headers=home["editor"], params={"unplaced": True})).json()
    assert missing["total"] == 1
    item = missing["items"][0]["id"]
    placed = await client.patch(f"/api/items/{item}", headers=home["editor"], json={"location_id": home["fridge"]})
    assert placed.status_code == 200, placed.text
    assert (await client.get("/api/items", headers=home["editor"], params={"unplaced": True})).json()["total"] == 0
    assert (await client.get("/api/items", headers=home["editor"], params={"unplaced": False})).json()["total"] == 2
