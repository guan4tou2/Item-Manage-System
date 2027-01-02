"""票券：共用、標示已使用、讀取截圖上的條碼、到期提醒與備份。"""
import json
from datetime import timedelta
from io import BytesIO
from pathlib import Path

import barcode
import pytest
import qrcode
from barcode.writer import ImageWriter
from PIL import Image as Picture
from sqlalchemy import select

from app.clock import today_taipei
from app.models.image import Image
from app.services import expiry_scan, vouchers_service
from tests.test_family_permissions import _family
from tests.test_household_access import _user

BASE = "/api/vouchers"


def _png(picture) -> bytes:
    out = BytesIO()
    picture.save(out, "PNG")
    return out.getvalue()


def _bars(kind: str, value: str, **options):
    return barcode.get_barcode_class(kind)(value, writer=ImageWriter(), **options).render(
        {"module_width": 0.3, "module_height": 12, "write_text": False}
    ).convert("RGB")


def _sheet(*pictures, size=(1080, 2200)):
    sheet = Picture.new("RGB", size, "white")
    top = 200
    for picture in pictures:
        sheet.paste(picture, ((size[0] - picture.width) // 2, top))
        top += picture.height + 120
    return sheet


async def _upload(client, headers, data, mime="image/png"):
    sent = await client.post("/api/images", headers=headers, files={"file": ("票券.png", BytesIO(data), mime)})
    assert sent.status_code == 201, sent.text
    return sent.json()["id"]


async def _make(client, headers, **body):
    made = await client.post(BASE, headers=headers, json={"name": "超商禮券", **body})
    assert made.status_code == 201, made.text
    return made.json()


async def _notices(client, headers):
    rows = (await client.get("/api/notifications", headers=headers)).json()["items"]
    return [row for row in rows if (row["link"] or "").startswith("/vouchers")]


async def test_reads_every_code_on_a_screenshot_from_top_to_bottom(client):
    headers, _ = await _user(client, "reader")
    sheet = _sheet(
        _bars("code39", "711A0012345", add_checksum=False), _bars("code128", "GIFT-2027-0001"),
        qrcode.make("https://example.com/gift?id=1").convert("RGB"),
    )
    image = await _upload(client, headers, _png(sheet))
    read = await client.post(f"{BASE}/read-image", headers=headers, json={"image_id": image})
    assert read.status_code == 200, read.text
    assert read.json()["codes"] == [
        {"value": "711A0012345", "format": "code39"},
        {"value": "GIFT-2027-0001", "format": "code128"},
        {"value": "https://example.com/gift?id=1", "format": "qrcode"},
    ]


async def test_mobile_barcode_carriers_keep_their_slash(client):
    """手機條碼載具是 `/` 開頭的 Code 39，用擴充格式讀會變成別的號碼。"""
    headers, _ = await _user(client, "reader")
    for value in ("/ABC1234", "/.+-123", "A%B 12"):
        image = await _upload(client, headers, _png(_sheet(_bars("code39", value, add_checksum=False))))
        codes = (await client.post(f"{BASE}/read-image", headers=headers, json={"image_id": image})).json()["codes"]
        assert codes == [{"value": value, "format": "code39"}]


async def test_reads_tilted_photos_and_shrunk_screenshots(client):
    headers, _ = await _user(client, "reader")
    photo = _sheet(_bars("ean13", "4710088412345")).rotate(7, expand=True, fillcolor="gray")
    small = _sheet(_bars("code128", "GIFT2027A"), size=(900, 700))
    small.thumbnail((330, 330))
    for picture, value in ((photo, "471008841234"), (small, "GIFT2027A")):
        image = await _upload(client, headers, _png(picture))
        codes = (await client.post(f"{BASE}/read-image", headers=headers, json={"image_id": image})).json()["codes"]
        assert len(codes) == 1 and codes[0]["value"].startswith(value)


async def test_pictures_without_a_code_are_not_an_error(client):
    headers, _ = await _user(client, "reader")
    other, _ = await _user(client, "someone")
    for data in (_png(Picture.new("RGB", (400, 400), "white")), b"\x89PNG\r\n\x1a\nbroken"):
        image = await _upload(client, headers, data)
        read = await client.post(f"{BASE}/read-image", headers=headers, json={"image_id": image})
        assert read.status_code == 200 and read.json()["codes"] == []
    assert (await client.post(f"{BASE}/read-image", headers=other, json={"image_id": image})).status_code == 404


@pytest.mark.parametrize(("kind", "found"), [
    ("PNG", 1), ("JPEG", 1), ("WEBP", 1), ("GIF", 1), ("TIFF", 0), ("BMP", 0), ("PPM", 0),
])
async def test_only_reads_the_picture_types_people_can_upload(client, kind, found):
    """檔案內容說了算：標成 PNG 的 TIFF 不會交給 TIFF 解碼器。"""
    headers, _ = await _user(client, "reader")
    out = BytesIO()
    _sheet(_bars("code128", "GIFT2027A"), size=(900, 700)).save(out, kind)
    image = await _upload(client, headers, out.getvalue())
    read = await client.post(f"{BASE}/read-image", headers=headers, json={"image_id": image})
    assert read.status_code == 200 and len(read.json()["codes"]) == found


async def test_family_sees_a_new_voucher_and_its_screenshot_right_away(client):
    people, group = await _family(client)
    image = await _upload(client, people["owner"], _png(Picture.new("RGB", (40, 40), "white")))
    made = await _make(client, people["owner"], store=" 超商 ", note="  ", image_id=image,
                       codes=[{"value": " 123 ", "format": "code128"}])
    assert (made["household_id"], made["store"], made["note"]) == (group, "超商", None)
    assert made["codes"] == [{"value": "123", "format": "code128"}]
    rights = {}
    for name in ("owner", "admin", "editor", "viewer"):
        row = (await client.get(f"{BASE}/{made['id']}", headers=people[name])).json()
        rights[name] = (row["can_edit"], row["can_delete"])
        assert (await client.get(f"/api/images/{image}", headers=people[name])).status_code == 200
    assert rights == {"owner": (True, True), "admin": (True, True), "editor": (True, False), "viewer": (False, False)}
    assert (await client.get(f"{BASE}/{made['id']}", headers=people["outsider"])).status_code == 404
    assert (await client.get(f"/api/images/{image}", headers=people["outsider"])).status_code == 404
    assert (await client.get(BASE, headers=people["outsider"])).json() == []

    private = await _make(client, people["owner"], name="手機條碼", household_id=None, uses_total=None)
    assert (await client.get(f"{BASE}/{private['id']}", headers=people["admin"])).status_code == 404


async def test_only_one_person_can_use_the_last_one(client):
    people, _group = await _family(client)
    url = f"{BASE}/{(await _make(client, people['owner']))['id']}"
    used = await client.post(f"{url}/use", headers=people["editor"], json={"uses_count": 0})
    assert used.status_code == 200
    assert (used.json()["status"], used.json()["last_used_by"]) == ("used", "perm_editor")

    late = await client.post(f"{url}/use", headers=people["admin"], json={"uses_count": 0})
    assert late.status_code == 409
    assert (late.json()["detail"]["code"], late.json()["detail"]["by"]) == ("voucher_changed", "perm_editor")
    assert late.json()["detail"]["at"]
    # 已經用完，就算畫面是最新的也不能再用
    assert (await client.post(f"{url}/use", headers=people["admin"], json={"uses_count": 1})).status_code == 409

    undone = await client.post(f"{url}/unuse", headers=people["editor"], json={"uses_count": 1})
    assert (undone.json()["status"], undone.json()["uses_count"], undone.json()["last_used_by"]) == ("active", 0, None)
    assert (await client.post(f"{url}/unuse", headers=people["editor"], json={"uses_count": 0})).status_code == 409
    assert (await client.post(f"{url}/use", headers=people["viewer"], json={"uses_count": 0})).status_code == 403
    assert (await client.post(f"{url}/use", headers=people["outsider"], json={"uses_count": 0})).status_code == 404


async def test_cards_have_no_use_count_and_multi_use_coupons_count_down(client):
    headers, _ = await _user(client, "counter")
    card = await _make(client, headers, name="會員卡", uses_total=None)
    refused = await client.post(f"{BASE}/{card['id']}/use", headers=headers, json={"uses_count": 0})
    assert refused.status_code == 409 and refused.json()["detail"]["code"] == "voucher_unlimited"
    coffee = await _make(client, headers, name="咖啡寄杯", uses_total=3)
    for seen in range(3):
        row = (await client.post(f"{BASE}/{coffee['id']}/use", headers=headers, json={"uses_count": seen})).json()
        assert (row["uses_count"], row["status"]) == (seen + 1, "used" if seen == 2 else "active")


async def test_editing_follows_the_family_roles(client):
    people, group = await _family(client)
    old = await _upload(client, people["owner"], _png(Picture.new("RGB", (40, 40), "white")))
    made = await _make(client, people["owner"], image_id=old)
    url = f"{BASE}/{made['id']}"
    photo = await _upload(client, people["editor"], _png(Picture.new("RGB", (41, 40), "white")))
    saved = await client.patch(url, headers=people["editor"], json={"name": "禮券", "image_id": photo})
    assert saved.status_code == 200 and saved.json()["image_id"] == photo
    assert (await client.get(f"/api/images/{photo}", headers=people["viewer"])).status_code == 200
    assert (await client.get(f"/api/images/{old}", headers=people["owner"])).status_code == 404  # 換掉的截圖不留著
    assert (await client.patch(url, headers=people["editor"], json={"household_id": None})).status_code == 403
    assert (await client.patch(url, headers=people["editor"], json={"household_id": group})).status_code == 200
    assert (await client.patch(url, headers=people["viewer"], json={"name": "x"})).status_code == 403
    assert (await client.patch(url, headers=people["outsider"], json={"name": "x"})).status_code == 404
    for bad in ({"name": None}, {"name": " "}, {"codes": None}, {"uses_total": 0}, {"remind_days": -1},
                {"codes": [{"value": "1", "format": "nope"}]}, {"codes": [{"value": str(n)} for n in range(7)]}):
        assert (await client.patch(url, headers=people["owner"], json=bad)).status_code == 422, bad
    assert (await client.patch(url, headers=people["owner"], json={"household_id": made["id"]})).status_code == 404

    assert (await client.delete(url, headers=people["editor"])).status_code == 404
    assert (await client.delete(url, headers=people["admin"])).status_code == 204
    assert (await client.get(url, headers=people["owner"])).status_code == 404
    assert (await client.get(f"/api/images/{photo}", headers=people["owner"])).status_code == 404


async def test_deleting_keeps_a_photo_that_an_item_also_uses(client, db_session):
    headers, _ = await _user(client, "both")
    image = await _upload(client, headers, _png(Picture.new("RGB", (40, 40), "white")))
    await client.post("/api/items", headers=headers, json={"name": "禮盒", "image_id": image})
    made = await _make(client, headers, image_id=image)
    assert (await client.delete(f"{BASE}/{made['id']}", headers=headers)).status_code == 204
    assert (await client.get(f"/api/images/{image}", headers=headers)).status_code == 200
    row = await db_session.scalar(select(Image))
    assert Path(row.storage_path).exists()


async def test_list_puts_the_next_to_expire_first_and_finished_ones_last(client):
    headers, _ = await _user(client, "sorter")
    today = today_taipei()
    for name, days in (("沒期限", None), ("下週", 7), ("明天", 1), ("過期", -1)):
        await _make(client, headers, name=name, expires_on=days and (today + timedelta(days=days)).isoformat())
    used = await _make(client, headers, name="用掉")
    await client.post(f"{BASE}/{used['id']}/use", headers=headers, json={"uses_count": 0})
    rows = (await client.get(BASE, headers=headers)).json()
    assert [(row["name"], row["status"], row["days_left"]) for row in rows] == [
        ("明天", "active", 1), ("下週", "active", 7), ("沒期限", "active", None),
        ("用掉", "used", None), ("過期", "expired", -1),
    ]


async def test_reminds_the_family_once_ahead_and_again_on_the_last_day(client, db_session):
    people, _group = await _family(client)
    today = today_taipei()
    made = await _make(client, people["owner"], expires_on=(today + timedelta(days=5)).isoformat(), remind_days=3)
    url = f"{BASE}/{made['id']}"

    async def scan(after):
        result = await expiry_scan.scan(db_session, today=today + timedelta(days=after))
        assert result.errors == []
        return {name: [row["title"] for row in await _notices(client, people[name])] for name in people}

    assert not any((await scan(1)).values())
    for after in (2, 3):  # 同一段時間只提醒一次
        seen = await scan(after)
        assert all("還有 3 天到期" in seen[name][0] and len(seen[name]) == 1 for name in ("owner", "admin", "editor", "viewer"))
        assert seen["outsider"] == []
    for _again in range(2):
        seen = await scan(5)
        assert len(seen["editor"]) == 2 and any("今天到期" in title for title in seen["editor"])
    assert len((await scan(6))["editor"]) == 2

    # 用掉之後，提醒也一起收走
    await client.post(f"{url}/use", headers=people["editor"], json={"uses_count": 0})
    assert await _notices(client, people["owner"]) == []


async def test_changing_the_date_reminds_again_and_reminders_can_be_off(client, db_session):
    headers, _ = await _user(client, "planner")
    today = today_taipei()
    soon = (today + timedelta(days=2)).isoformat()
    made = await _make(client, headers, expires_on=soon)
    await _make(client, headers, name="不用提醒", expires_on=soon, remind_days=None)
    await _make(client, headers, name="當天再說", expires_on=soon, remind_days=0)
    await vouchers_service.notify_expiring(db_session, today)
    assert len(await _notices(client, headers)) == 1
    later = (today + timedelta(days=4)).isoformat()
    assert (await client.patch(f"{BASE}/{made['id']}", headers=headers, json={"expires_on": later})).status_code == 200
    assert await _notices(client, headers) == []
    await vouchers_service.notify_expiring(db_session, today)
    assert ["還有 4 天到期" in row["title"] for row in await _notices(client, headers)] == [True]


async def test_several_due_vouchers_make_one_notice(client, db_session):
    headers, _ = await _user(client, "many")
    today = today_taipei()
    for name, days in (("甲", 3), ("乙", 1)):
        await _make(client, headers, name=name, expires_on=(today + timedelta(days=days)).isoformat())
    assert await vouchers_service.notify_expiring(db_session, today) == (2, 1)
    [notice] = await _notices(client, headers)
    assert notice["title"] == "2 張票券快到期" and "「乙」" in notice["body"] and notice["link"] == "/vouchers"


@pytest.mark.parametrize("way", ["leave", "disband"])
async def test_leaving_the_family_takes_the_vouchers_back(client, db_session, way):
    people, group = await _family(client)
    today = today_taipei()
    made = await _make(client, people["editor"], expires_on=today.isoformat())
    kept = await _make(client, people["owner"], name="媽媽的", expires_on=today.isoformat(), remind_days=None)
    await vouchers_service.notify_expiring(db_session, today)
    assert await _notices(client, people["owner"])
    if way == "leave":
        members = (await client.get(f"/api/groups/{group}", headers=people["owner"])).json()["members"]
        editor = next(row["user_id"] for row in members if row["username"] == "perm_editor")
        assert (await client.delete(f"/api/groups/{group}/members/{editor}", headers=people["editor"])).status_code == 204
    else:
        assert (await client.delete(f"/api/groups/{group}", headers=people["owner"])).status_code == 204
    assert (await client.get(f"{BASE}/{made['id']}", headers=people["editor"])).json()["household_id"] is None
    assert (await client.get(f"{BASE}/{made['id']}", headers=people["owner"])).status_code == 404
    assert (await client.get(f"{BASE}/{kept['id']}", headers=people["editor"])).status_code == 404
    assert await _notices(client, people["owner"]) == []
    assert len(await _notices(client, people["editor"])) == 1


async def test_personal_backup_round_trip(client):
    headers, _ = await _user(client, "keeper")
    made = await _make(client, headers, name="咖啡寄杯", store="超商", uses_total=5, remind_days=None,
                       expires_on="2099-01-01", codes=[{"value": "ABC", "format": "code39"}])
    await client.post(f"{BASE}/{made['id']}/use", headers=headers, json={"uses_count": 0})
    saved = (await client.get("/api/backup/export", headers=headers)).json()
    other, _ = await _user(client, "restored")

    async def restore(data, **query):
        sent = await client.post("/api/backup/import", headers=other, data=query, files={
            "file": ("backup.json", json.dumps(data).encode(), "application/json"),
        })
        assert sent.status_code == 200, sent.text
        return sent.json()

    assert (await restore(saved, mode="create_only", dry_run="false"))["errors"] == []
    [row] = (await client.get(BASE, headers=other)).json()
    assert (row["name"], row["uses_count"], row["uses_total"], row["expires_on"], row["remind_days"], row["codes"]) == (
        "咖啡寄杯", 1, 5, "2099-01-01", None, [{"value": "ABC", "format": "code39"}],
    )
    saved["vouchers"][0]["codes"] = [{"value": "", "format": "code39"}]
    broken = await restore(saved, mode="create_only", dry_run="true")
    assert [error["entity"] for error in broken["errors"]] == ["vouchers"]
