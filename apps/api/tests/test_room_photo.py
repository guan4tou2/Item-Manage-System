"""拍照建立房間：辨識只回建議；寫入一次完成，並遵守家庭共用規則。"""
from __future__ import annotations

import io
import json
import uuid

import pytest
from PIL import Image as PilImage

from app.config import get_settings
from app.services import room_photo_service
from app.services.ai_provider import AiImage, AiUpstreamError
from app.services.room_photo_service import parse_response

_REGION = {"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4}


@pytest.fixture(autouse=True)
def _env(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_DIR", str(tmp_path))
    monkeypatch.setenv("AI_MODE", "live")
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


async def _user(client, name):
    body = {"email": f"{name}@t.io", "username": name, "password": "secret1234"}
    assert (await client.post("/api/auth/register", json=body)).status_code in (200, 201)
    token = (await client.post("/api/auth/login", json=body)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


async def _image(client, headers):
    out = io.BytesIO()
    PilImage.new("RGB", (40, 30), "white").save(out, format="PNG")
    files = {"file": ("room.png", out.getvalue(), "image/png")}
    response = await client.post("/api/images", headers=headers, files=files)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _family(client, role="editor"):
    owner, member = await _user(client, "room_owner"), await _user(client, "room_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "我們家"})).json()["id"]
    added = await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "room_member", "role": role}
    )
    assert added.status_code == 201, added.text
    return owner, member, group


async def _tree(client, headers):
    return (await client.get("/api/locations/tree", headers=headers)).json()


def _answer(monkeypatch, value):
    calls = []

    async def fake(parts, **kwargs):
        calls.append(parts)
        if isinstance(value, Exception):
            raise value
        return value if isinstance(value, str) else json.dumps(value)

    monkeypatch.setattr(room_photo_service, "generate_json", fake)
    return calls


# --- 解析 --------------------------------------------------------------------


def test_parse_converts_boxes_and_keeps_names_unique():
    result = parse_response(json.dumps({
        "room": " 廚房 ",
        "places": [
            {"name": "吊櫃", "box_2d": [100, 200, 300, 600]},
            {"name": "吊櫃", "box_2d": [100, 600, 300, 900]},
            {"name": "x" * 80, "box_2d": None},
            {"name": "  "},
            "junk",
        ],
    }))
    assert result.room == "廚房"
    assert [p.name for p in result.places] == ["吊櫃", "吊櫃 2", "x" * 50]
    region = result.places[0].plan_region
    assert (region.x, region.y, region.w, region.h) == (0.2, 0.1, 0.4, 0.2)
    assert result.places[2].plan_region is None


@pytest.mark.parametrize(
    "box", [[1, 2, 3], [300, 0, 100, 50], ["a", 0, 1, 1], "box", [True, 0, 500, 500], [5, 5, 5, 5]]
)
def test_parse_drops_unusable_boxes_but_keeps_the_place(box):
    place = parse_response(json.dumps({"places": [{"name": "櫃子", "box_2d": box}]})).places[0]
    assert place.plan_region is None


@pytest.mark.parametrize("box", [[-50, -50, 1500, 1500], [999, 999, 1000, 1000], [0, 0, 1, 1]])
def test_parse_keeps_boxes_inside_the_photo(box):
    region = parse_response(json.dumps({"places": [{"name": "櫃子", "box_2d": box}]})).places[0].plan_region
    assert region.w >= 0.02 and region.h >= 0.02
    assert region.x + region.w <= 1.0001 and region.y + region.h <= 1.0001


@pytest.mark.parametrize("text", ["", "nope", "[]", '{"places": null}'])
def test_parse_rejects_other_shapes(text):
    with pytest.raises(AiUpstreamError):
        parse_response(text)


# --- 辨識 --------------------------------------------------------------------


async def test_detect_only_suggests(client, monkeypatch):
    me = await _user(client, "room_detect")
    calls = _answer(monkeypatch, {"room": "廚房", "places": [{"name": "冰箱", "box_2d": [0, 0, 500, 500]}]})
    image = await _image(client, me)
    response = await client.post("/api/ai/room-photo", headers=me, json={"image_id": image})
    assert response.status_code == 200, response.text
    assert response.json()["places"][0]["name"] == "冰箱"
    assert isinstance(calls[0][1], AiImage)
    assert await _tree(client, me) == []


async def test_detect_hides_other_peoples_photos(client, monkeypatch):
    calls = _answer(monkeypatch, {"places": []})
    owner, member, _ = await _family(client)
    image = await _image(client, owner)
    for image_id in (image, str(uuid.uuid4())):
        response = await client.post("/api/ai/room-photo", headers=member, json={"image_id": image_id})
        assert response.status_code == 404
    assert calls == []


async def test_detect_reports_upstream_failure_and_quota(client, monkeypatch):
    monkeypatch.setenv("AI_DAILY_QUOTA", "1")
    get_settings.cache_clear()
    me = await _user(client, "room_fail")
    image = await _image(client, me)
    _answer(monkeypatch, AiUpstreamError("upstream AI error: HTTP 429"))
    codes = [
        (await client.post("/api/ai/room-photo", headers=me, json={"image_id": image})).status_code
        for _ in range(2)
    ]
    assert codes == [502, 429]


async def test_detect_needs_a_provider(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    get_settings.cache_clear()
    me = await _user(client, "room_off")
    image = await _image(client, me)
    response = await client.post("/api/ai/room-photo", headers=me, json={"image_id": image})
    assert response.status_code == 503


# --- 寫入 --------------------------------------------------------------------


async def test_apply_creates_room_with_places_on_the_photo(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")  # 寫入不需要 AI
    get_settings.cache_clear()
    me = await _user(client, "room_new")
    image = await _image(client, me)
    response = await client.post("/api/locations/from-photo", headers=me, json={
        "image_id": image, "name": " 廚房 ",
        "places": [{"name": "冰箱", "plan_region": _REGION}, {"name": "抽屜"}],
    })
    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["name"], body["created"], body["updated"]) == ("廚房", 2, 0)
    (room,) = await _tree(client, me)
    assert room["id"] == body["location_id"] and room["floor_plan_image_id"] == image
    assert [(c["name"], c["plan_region"]) for c in room["children"]] == [("冰箱", _REGION), ("抽屜", None)]


async def test_apply_to_existing_room_reuses_places_and_clears_old_regions(client):
    me = await _user(client, "room_reuse")
    first, second = await _image(client, me), await _image(client, me)
    made = (await client.post("/api/locations/from-photo", headers=me, json={
        "image_id": first, "name": "廚房",
        "places": [{"name": "冰箱", "plan_region": _REGION}, {"name": "吊櫃", "plan_region": _REGION}],
    })).json()
    before = {c["name"]: c["id"] for c in (await _tree(client, me))[0]["children"]}
    moved = {"x": 0.5, "y": 0.5, "w": 0.2, "h": 0.2}
    response = await client.post("/api/locations/from-photo", headers=me, json={
        "image_id": second, "location_id": made["location_id"],
        "places": [{"name": "冰箱", "plan_region": moved}, {"name": "流理台", "plan_region": _REGION}],
    })
    assert (response.json()["created"], response.json()["updated"]) == (1, 1)
    (room,) = await _tree(client, me)
    children = {c["name"]: c for c in room["children"]}
    assert room["floor_plan_image_id"] == second
    assert children["冰箱"]["id"] == before["冰箱"] and children["冰箱"]["plan_region"] == moved
    assert children["吊櫃"]["plan_region"] is None  # 舊照片上的位置對不上新照片
    assert children["流理台"]["plan_region"] == _REGION


async def test_apply_duplicate_room_writes_nothing(client):
    me = await _user(client, "room_dup")
    image = await _image(client, me)
    await client.post("/api/locations", headers=me, json={"name": "廚房"})
    response = await client.post("/api/locations/from-photo", headers=me, json={
        "image_id": image, "name": "廚房", "places": [{"name": "冰箱"}],
    })
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "duplicate_name"
    (room,) = await _tree(client, me)
    assert room["children"] == [] and room["floor_plan_image_id"] is None


@pytest.mark.parametrize("change", [
    {"name": None}, {"location_id": 1}, {"places": [{"name": "A"}, {"name": "a"}]},
    {"places": [{"name": " "}]}, {"places": [{"name": str(i)} for i in range(41)]},
    {"places": [{"name": "A", "plan_region": {"x": 0.9, "y": 0, "w": 0.5, "h": 0.5}}]},
])
async def test_apply_rejects_bad_input(client, change):
    me = await _user(client, "room_bad")
    body = {"image_id": await _image(client, me), "name": "廚房", "places": [], **change}
    assert (await client.post("/api/locations/from-photo", headers=me, json=body)).status_code == 422


async def test_editor_photo_in_shared_room_is_visible_to_the_family(client):
    owner, member, group = await _family(client)
    room = (await client.post(
        "/api/locations", headers=owner, json={"name": "廚房", "household_id": group}
    )).json()
    image = await _image(client, member)
    response = await client.post("/api/locations/from-photo", headers=member, json={
        "image_id": image, "location_id": room["id"], "places": [{"name": "冰箱", "plan_region": _REGION}],
    })
    assert response.status_code == 201, response.text
    (seen,) = await _tree(client, owner)
    assert seen["children"][0]["owner_id"] == seen["owner_id"]
    assert (await client.get(f"/api/images/{image}", headers=owner)).status_code == 200
    stranger = await _user(client, "room_stranger")
    assert (await client.get(f"/api/images/{image}", headers=stranger)).status_code == 404


async def test_private_room_photo_stays_private(client):
    owner, member, _ = await _family(client)
    image = await _image(client, owner)
    response = await client.post("/api/locations/from-photo", headers=owner, json={
        "image_id": image, "name": "臥室", "household_id": None, "places": [{"name": "衣櫃"}],
    })
    assert response.status_code == 201, response.text
    assert await _tree(client, member) == []
    assert (await client.get(f"/api/images/{image}", headers=member)).status_code == 404


async def test_apply_refuses_rooms_the_user_cannot_change(client):
    owner, member, _ = await _family(client)
    private = (await client.post(
        "/api/locations", headers=owner, json={"name": "書房", "household_id": None}
    )).json()
    response = await client.post("/api/locations/from-photo", headers=member, json={
        "image_id": await _image(client, member), "location_id": private["id"], "places": [],
    })
    assert response.status_code == 404


async def test_viewer_cannot_apply(client):
    owner, member, group = await _family(client, role="viewer")
    shared = (await client.post(
        "/api/locations", headers=owner, json={"name": "廚房", "household_id": group}
    )).json()
    response = await client.post("/api/locations/from-photo", headers=member, json={
        "image_id": await _image(client, owner), "location_id": shared["id"], "places": [{"name": "冰箱"}],
    })
    assert response.status_code == 403
