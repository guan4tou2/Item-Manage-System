"""Phase 58：財產清冊匯出（PDF／CSV）。

涵蓋權限（他人與未共享物品不得出現、擁有者限定欄位不外洩）、篩選、合計口徑、
CSV 內容、PDF 實際含中文文字與縮圖、列數上限與稽核。
"""
from __future__ import annotations

import csv
import io
from decimal import Decimal
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
import pytest
from PIL import Image as PILImage
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import get_settings
from app.models.favorite_audit_token import AuditLog
from app.models.image import Image
from app.services import asset_inventory_pdf
from app.services import asset_inventory_service as svc

BASE = "/api/asset-inventory"


@pytest.fixture(autouse=True)
def _isolated_media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_DIR", str(tmp_path))
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


async def _user(client, name: str) -> dict[str, str]:
    r = await client.post(
        "/api/auth/register",
        json={"email": f"{name}@t.io", "username": name, "password": "secret1234"},
    )
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def _item(client, auth, **body) -> str:
    r = await client.post("/api/items", headers=auth, json=body)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _location(client, auth, name: str, parent_id: int | None = None) -> int:
    r = await client.post("/api/locations", headers=auth, json={"name": name, "parent_id": parent_id})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _category(client, auth, name: str) -> int:
    r = await client.post("/api/categories", headers=auth, json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _asset(client, auth, item_id: str, **data) -> None:
    r = await client.put(
        f"/api/living/assets/{item_id}", headers=auth, json={"version": 0, "data": data}
    )
    assert r.status_code == 204, r.text


async def _warranty(client, auth, item_id: str, due_on: str) -> None:
    r = await client.post(
        f"/api/home/items/{item_id}", headers=auth, json={"kind": "warranty", "due_on": due_on}
    )
    assert r.status_code == 201, r.text


async def _household(client, owner, name: str, *members: str) -> str:
    group = (await client.post("/api/groups", headers=owner, json={"name": name})).json()["id"]
    for member in members:
        r = await client.post(
            f"/api/groups/{group}/members", headers=owner, json={"username": member, "role": "editor"}
        )
        assert r.status_code == 201, r.text
    return group


async def _rows(client, auth, **params) -> list[dict[str, str]]:
    r = await client.get(f"{BASE}/export.csv", headers=auth, params=params)
    assert r.status_code == 200, r.text
    text = r.content.decode("utf-8")
    assert text.startswith("\ufeff")
    return list(csv.DictReader(io.StringIO(text[1:])))


async def _summary(client, auth, **params) -> dict:
    r = await client.get(f"{BASE}/summary", headers=auth, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _doc(pdf: bytes) -> pdfium.PdfDocument:
    return pdfium.PdfDocument(io.BytesIO(pdf))


def _page_text(pdf: bytes, page: int = 0) -> str:
    return _doc(pdf)[page].get_textpage().get_text_range()


def _image_count(pdf: bytes, page: int) -> int:
    return len(list(_doc(pdf)[page].get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE])))


def _png(width: int = 640, height: int = 480) -> bytes:
    out = io.BytesIO()
    PILImage.new("RGB", (width, height), (40, 120, 200)).save(out, format="PNG")
    return out.getvalue()


async def _upload(client, auth, data: bytes, name: str = "photo.png") -> str:
    r = await client.post("/api/images", headers=auth, files={"file": (name, data, "image/png")})
    assert r.status_code == 201, r.text
    return r.json()["id"]


# ------------------------------------------------------------------ 權限


async def test_endpoints_require_login(client):
    for path in ("summary", "export.pdf", "export.csv"):
        assert (await client.get(f"{BASE}/{path}")).status_code == 401


async def test_default_scope_lists_only_own_items(client):
    alice = await _user(client, "inv_alice")
    bob = await _user(client, "inv_bob")
    carol = await _user(client, "inv_carol")
    group = await _household(client, carol, "三樓住戶", "inv_alice")
    await _item(client, alice, name="客廳冰箱", cost="24000")
    deleted = await _item(client, alice, name="已丟棄的舊電視", cost="3000")
    assert (await client.delete(f"/api/items/{deleted}", headers=alice)).status_code == 204
    await _item(client, bob, name="鄰居的腳踏車", cost="8000")
    await _item(client, carol, name="共用洗衣機", cost="18000", household_id=group)

    rows = await _rows(client, alice)

    assert [row["名稱"] for row in rows] == ["客廳冰箱"]
    assert (await _summary(client, alice))["item_count"] == 1
    assert Decimal((await _summary(client, alice))["total_value"]) == Decimal("24000")


async def test_visible_scope_adds_shared_items_without_owner_only_fields(client):
    alice = await _user(client, "vis_alice")
    bob = await _user(client, "vis_bob")
    carol = await _user(client, "vis_carol")
    group = await _household(client, carol, "三樓住戶", "vis_alice")

    await _item(client, alice, name="客廳冰箱", cost="24000")
    await _item(client, bob, name="鄰居的腳踏車", cost="8000")
    shared = await _item(client, carol, name="共用洗衣機", cost="18000", household_id=group)
    await _asset(client, carol, shared, model="WM-9", serial="CAROL-SN-001", store="卡蘿的店",
                 bought="2024-05-01", purchase_total=1800000)
    await _warranty(client, carol, shared, "2099-01-01")
    await _item(client, carol, name="共用除濕機", cost="9000", household_id=group, hide_cost=True)
    await _item(client, carol, name="卡蘿的私人相機", cost="50000")

    r = await client.get(f"{BASE}/export.csv", headers=alice, params={"scope": "visible"})
    text = r.content.decode("utf-8")
    rows = {row["名稱"]: row for row in csv.DictReader(io.StringIO(text[1:]))}

    assert set(rows) == {"客廳冰箱", "共用洗衣機", "共用除濕機"}
    assert "卡蘿的私人相機" not in text and "鄰居的腳踏車" not in text
    # 資產檔案為擁有者限定：他人物品不得帶出型號／序號／購買資訊
    for leaked in ("CAROL-SN-001", "WM-9", "卡蘿的店", "2024-05-01", "18000.00\r\n"):
        assert leaked not in text
    washer = rows["共用洗衣機"]
    assert washer["擁有者"] == "vis_carol"
    assert washer["估計價值"] == "18000.00"
    assert washer["序號"] == washer["型號"] == washer["購買金額"] == washer["購買商店"] == ""
    # 保固紀錄對可見物品本來就可讀（/api/home/records）
    assert washer["保固狀態"] == "保固中" and washer["保固到期日"] == "2099-01-01"
    # hide_cost：金額不輸出、不計入合計
    assert rows["共用除濕機"]["估計價值"] == "不公開"
    assert "9000" not in text

    summary = await _summary(client, alice, scope="visible")
    assert summary["item_count"] == 3
    assert Decimal(summary["total_value"]) == Decimal("42000")
    assert summary["hidden_value_items"] == 1

    # 最低估值篩選不得用來反推未公開的成本
    names = [row["名稱"] for row in await _rows(client, alice, scope="visible", min_value="8000")]
    assert set(names) == {"共用洗衣機", "客廳冰箱"}

    pdf = await client.get(f"{BASE}/export.pdf", headers=alice, params={"scope": "visible"})
    assert pdf.status_code == 200
    body = _page_text(pdf.content, 0) + _page_text(pdf.content, 1)
    assert "共用洗衣機" in body and "三樓住戶" in body
    assert "CAROL-SN-001" not in body and "卡蘿的私人相機" not in body and "9,000" not in body

    # 擁有者本人仍看得到自己的資產欄位
    own = {row["名稱"]: row for row in await _rows(client, carol)}
    assert own["共用洗衣機"]["序號"] == "CAROL-SN-001"
    assert own["共用洗衣機"]["購買金額"] == "18000.00"
    assert own["共用除濕機"]["估計價值"] == "9000.00"


async def test_leaving_household_removes_shared_items(client):
    alice = await _user(client, "leave_alice")
    carol = await _user(client, "leave_carol")
    group = await _household(client, carol, "Family", "leave_alice")
    await _item(client, carol, name="共用吸塵器", household_id=group)
    assert (await _summary(client, alice, scope="visible"))["item_count"] == 1

    members = (await client.get(f"/api/groups/{group}", headers=carol)).json()["members"]
    alice_id = next(m["user_id"] for m in members if m["username"] == "leave_alice")
    r = await client.delete(f"/api/groups/{group}/members/{alice_id}", headers=alice)
    assert r.status_code == 204, r.text

    assert (await _summary(client, alice, scope="visible"))["item_count"] == 0
    assert await _rows(client, alice, scope="visible") == []


async def test_asset_file_of_previous_owner_is_not_read(client, db_session):
    """資產檔案以（物品, 擁有者）為鍵；非擁有者的列不得被讀出。"""
    from uuid import UUID

    from app.models.asset import AssetFile
    from app.models.user import User

    alice = await _user(client, "stale_alice")
    await _user(client, "stale_bob")
    item = await _item(client, alice, name="二手筆電", cost="20000")
    bob_id = await db_session.scalar(select(User.id).where(User.username == "stale_bob"))
    db_session.add(AssetFile(item_id=UUID(item), owner_id=bob_id, data={"serial": "BOB-OLD-SN"}))
    await db_session.commit()

    r = await client.get(f"{BASE}/export.csv", headers=alice)
    assert "BOB-OLD-SN" not in r.content.decode("utf-8")
    assert (await _summary(client, alice, with_asset_file="true"))["item_count"] == 0


# ------------------------------------------------------------------ 篩選


async def test_filters(client):
    auth = await _user(client, "filter_user")
    other = await _user(client, "filter_other")
    living = await _location(client, auth, "客廳")
    cabinet = await _location(client, auth, "電視櫃", living)
    kitchen = await _location(client, auth, "廚房")
    foreign = await _location(client, other, "別人的房間")
    appliance = await _category(client, auth, "家電")
    furniture = await _category(client, auth, "家具")

    tv = await _item(client, auth, name="電視", cost="30000", location_id=living, category_id=appliance)
    await _item(client, auth, name="遊戲主機", cost="15000", location_id=cabinet, category_id=appliance)
    await _item(client, auth, name="餐桌", cost="6000", location_id=kitchen, category_id=furniture)
    await _item(client, auth, name="延長線", cost="300", quantity=2)
    await _asset(client, auth, tv, serial="TV-1")

    async def names(**params) -> set[str]:
        return {row["名稱"] for row in await _rows(client, auth, **params)}

    assert await names() == {"電視", "遊戲主機", "餐桌", "延長線"}
    # 位置含子孫
    assert await names(location_id=living) == {"電視", "遊戲主機"}
    assert await names(location_id=cabinet) == {"遊戲主機"}
    # 他人的位置節點 → 明確無結果
    assert await names(location_id=foreign) == set()
    assert await names(category_id=furniture) == {"餐桌"}
    # 延長線 300 × 2 = 600
    assert await names(min_value="600") == {"電視", "遊戲主機", "餐桌", "延長線"}
    assert await names(min_value="6000.01") == {"電視", "遊戲主機"}
    assert await names(with_asset_file="true") == {"電視"}
    assert await names(location_id=living, category_id=appliance, min_value="20000") == {"電視"}

    summary = await _summary(client, auth, location_id=living)
    assert summary["item_count"] == 2 and Decimal(summary["total_value"]) == Decimal("45000")

    pdf = await client.get(
        f"{BASE}/export.pdf", headers=auth,
        params={"location_id": cabinet, "category_id": appliance, "min_value": "1000", "with_asset_file": "false"},
    )
    cover = _page_text(pdf.content, 0)
    assert "客廳 / 電視櫃" in cover or "電視櫃" in cover
    assert "家電" in cover and "NT$1,000" in cover


async def test_invalid_filter_values_are_rejected(client):
    auth = await _user(client, "invalid_filter")
    for params in ({"scope": "everyone"}, {"min_value": "-1"}, {"location_id": "0"}, {"lang": "fr"}):
        r = await client.get(f"{BASE}/export.csv", headers=auth, params=params)
        assert r.status_code == 422, params


# ------------------------------------------------------------------ 合計


async def test_totals_follow_existing_valuation(client):
    auth = await _user(client, "total_user")
    await _item(client, auth, name="冷氣", cost="32000", quantity=2)
    await _item(client, auth, name="沒填價格的椅子")
    batch_item = await _item(client, auth, name="濾心", cost="50", quantity=0)
    for body in ({"quantity": 2, "unit_cost": "100"}, {"quantity": 3}):
        r = await client.post(f"/api/items/{batch_item}/batches", headers=auth, json=body)
        assert r.status_code == 201, r.text

    summary = await _summary(client, auth)
    stats = (await client.get("/api/stats/value", headers=auth)).json()

    # 32000×2 ＋（2×100 ＋ 3×50）＝ 64350；與統計頁同一口徑
    assert Decimal(summary["total_value"]) == Decimal("64350")
    assert Decimal(summary["total_value"]) == Decimal(stats["total_value"])
    assert summary["unpriced_items"] == stats["unpriced_items"] == 1
    assert summary["currency"] == "TWD"

    rows = {row["名稱"]: row for row in await _rows(client, auth)}
    assert rows["冷氣"]["估計價值"] == "64000.00"
    assert rows["濾心"]["估計價值"] == "350.00"
    assert rows["沒填價格的椅子"]["估計價值"] == ""
    assert sum(Decimal(row["估計價值"] or "0") for row in rows.values()) == Decimal("64350")

    pdf = await client.get(f"{BASE}/export.pdf", headers=auth)
    cover = _page_text(pdf.content, 0)
    assert "NT$64,350" in cover and "3 件" in cover
    assert "另有 1 件未定價" in cover


# ------------------------------------------------------------------ CSV


async def test_csv_content(client):
    auth = await _user(client, "csv_user")
    room = await _location(client, auth, "主臥")
    closet = await _location(client, auth, "衣櫃", room)
    category = await _category(client, auth, "3C")
    camera = await _item(client, auth, name="相機", cost="42000", quantity=1, unit="台",
                         location_id=closet, category_id=category)
    await _asset(client, auth, camera, brand="Fuji", model="X-T5", serial="SN-12345",
                 store="光華商場", bought="2024-03-01", purchase_total=4550000)
    await _warranty(client, auth, camera, "2020-03-01")
    await _item(client, auth, name="=SUM(A1:A9)", cost="10")

    r = await client.get(f"{BASE}/export.csv", headers=auth)

    assert r.headers["content-type"].startswith("text/csv")
    assert r.headers["cache-control"] == "private, no-store"
    assert r.headers["content-disposition"].startswith('attachment; filename="asset-inventory-')
    assert r.headers["x-asset-inventory-items"] == "2"
    reader = csv.reader(io.StringIO(r.content.decode("utf-8")[1:]))
    header, *body = list(reader)
    assert tuple(header) == svc.CSV_HEADERS["zh-TW"]
    by_name = {row[0]: dict(zip(header, row, strict=True)) for row in body}
    row = by_name["相機"]
    assert row["分類"] == "3C"
    assert row["位置"].endswith("衣櫃") and "主臥" in row["位置"]
    assert (row["數量"], row["單位"]) == ("1", "台")
    assert (row["品牌"], row["型號"], row["序號"]) == ("Fuji", "X-T5", "SN-12345")
    assert (row["購買日期"], row["購買金額"], row["購買商店"]) == ("2024-03-01", "45500.00", "光華商場")
    assert (row["保固狀態"], row["保固到期日"]) == ("已過保", "2020-03-01")
    assert (row["估計價值"], row["幣別"], row["擁有者"]) == ("42000.00", "TWD", "csv_user")
    assert row["物品編號"] == camera
    # 試算表公式以單引號中和
    assert "'=SUM(A1:A9)" in by_name
    assert by_name["'=SUM(A1:A9)"]["保固狀態"] == "無保固紀錄"

    english = await client.get(f"{BASE}/export.csv", headers=auth, params={"lang": "en"})
    first_line = english.content.decode("utf-8")[1:].splitlines()[0]
    assert first_line.startswith("Name,Category,Location")
    assert "Warranty expired" in english.text


async def test_csv_uses_language_preference(client):
    auth = await _user(client, "csv_lang")
    await _item(client, auth, name="Desk lamp")
    r = await client.put("/api/users/me/preferences", headers=auth, json={"language": "en"})
    assert r.status_code == 200, r.text
    text = (await client.get(f"{BASE}/export.csv", headers=auth)).content.decode("utf-8")
    assert text[1:].startswith("Name,")


# ------------------------------------------------------------------ PDF


async def test_pdf_contains_chinese_text_and_page_numbers(client):
    auth = await _user(client, "pdf_user")
    room = await _location(client, auth, "客廳")
    category = await _category(client, auth, "家電")
    fridge = await _item(client, auth, name="雙門變頻冰箱", cost="24000", unit="台",
                         location_id=room, category_id=category)
    await _asset(client, auth, fridge, brand="聲寶", model="SR-C25D", serial="SN-繁體-001",
                 store="全國電子", bought="2023-11-11", purchase_total=2600000)
    await _warranty(client, auth, fridge, "2099-11-11")
    for index in range(9):
        await _item(client, auth, name=f"餐椅{index}", cost="1200")

    r = await client.get(f"{BASE}/export.pdf", headers=auth)

    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/pdf"
    assert r.headers["cache-control"] == "private, no-store"
    assert r.headers["content-disposition"].startswith('attachment; filename="asset-inventory-')
    assert r.headers["content-disposition"].endswith('.pdf"')
    assert int(r.headers["content-length"]) == len(r.content)
    assert r.content.startswith(b"%PDF")
    # 封面 ＋ 10 件（每頁 8 件）＝ 3 頁
    assert len(_doc(r.content)) == 3

    cover = _page_text(r.content, 0)
    for expected in ("財產清冊", "製表人", "pdf_user", "Asia/Taipei", "僅本人擁有的物品",
                     "10 件", "NT$34,800", "第 1 頁／共 3 頁"):
        assert expected in cover, expected

    items = _page_text(r.content, 1) + _page_text(r.content, 2)
    for expected in ("雙門變頻冰箱", "家電", "客廳", "聲寶 SR-C25D", "SN-繁體-001", "2023-11-11",
                     "NT$26,000", "全國電子", "保固中", "2099-11-11", "NT$24,000", "尚未建立資產檔案"):
        assert expected in items, expected
    assert "第 2 頁／共 3 頁" in _page_text(r.content, 1)
    assert "第 3 頁／共 3 頁" in _page_text(r.content, 2)


async def test_pdf_in_english(client):
    auth = await _user(client, "pdf_en")
    await _item(client, auth, name="Bookshelf", cost="2500")
    r = await client.get(f"{BASE}/export.pdf", headers=auth, params={"lang": "en"})
    cover = _page_text(r.content, 0)
    assert "Property inventory" in cover and "Page 1 of 2" in cover and "NT$2,500" in cover


async def test_empty_pdf_is_a_single_cover_page(client):
    auth = await _user(client, "pdf_empty")
    r = await client.get(f"{BASE}/export.pdf", headers=auth)
    assert r.status_code == 200
    assert len(_doc(r.content)) == 1
    assert "沒有符合條件的物品" in _page_text(r.content, 0)


async def test_pdf_embeds_downscaled_photos_and_skips_unreadable_ones(client, db_session):
    auth = await _user(client, "photo_user")
    good = await _upload(client, auth, _png(1600, 1200))
    broken = await _upload(client, auth, _png(32, 32), "broken.png")
    missing = await _upload(client, auth, _png(32, 32), "missing.png")
    await _item(client, auth, name="有照片的音響", image_id=good)
    await _item(client, auth, name="照片損毀的檯燈", image_id=broken)
    await _item(client, auth, name="照片遺失的花瓶", image_id=missing)
    from uuid import UUID

    paths = dict((await db_session.execute(select(Image.id, Image.storage_path))).all())
    Path(paths[UUID(broken)]).write_bytes(b"\x89PNG\r\n\x1a\nnot really a png")
    Path(paths[UUID(missing)]).unlink()

    r = await client.get(f"{BASE}/export.pdf", headers=auth)

    assert r.status_code == 200, r.text
    assert _image_count(r.content, 1) == 1
    assert "2 張照片無法讀取" in _page_text(r.content, 0)
    page = _page_text(r.content, 1)
    assert "有照片的音響" in page and "照片損毀的檯燈" in page and "照片遺失的花瓶" in page
    # 1600×1200 的原圖不得整張嵌入
    assert len(r.content) < 200_000


def test_thumbnail_is_bounded_and_confined_to_media_dir(tmp_path):
    media = tmp_path / "media"
    media.mkdir()
    inside = media / "big.png"
    inside.write_bytes(_png(2400, 1800))
    outside = tmp_path / "outside.png"
    outside.write_bytes(_png(64, 64))
    text = media / "notes.png"
    text.write_text("plain text")

    def make(path: Path, max_bytes: int = 10_000_000):
        return asset_inventory_pdf.make_thumbnail(str(path), media_root=media.resolve(), max_bytes=max_bytes)

    thumb = make(inside)
    assert thumb is not None
    with PILImage.open(io.BytesIO(thumb)) as image:
        assert image.format == "JPEG"
        assert max(image.size) == asset_inventory_pdf.THUMB_PX
    assert make(outside) is None  # 路徑不在媒體目錄內
    assert make(text) is None  # 不是影像
    assert make(media / "absent.png") is None
    assert make(inside, max_bytes=100) is None  # 超過檔案大小上限


async def test_photo_limit_is_reported(client, monkeypatch):
    monkeypatch.setattr(asset_inventory_pdf, "MAX_PHOTOS", 1)
    auth = await _user(client, "photo_limit")
    for index in range(3):
        image = await _upload(client, auth, _png(64, 64), f"p{index}.png")
        await _item(client, auth, name=f"花器{index}", image_id=image)

    r = await client.get(f"{BASE}/export.pdf", headers=auth)

    assert _image_count(r.content, 1) == 1
    assert "照片上限 1 張，另有 2 件未附照片" in _page_text(r.content, 0)


# ------------------------------------------------------------------ 上限


async def test_row_limit_keeps_highest_value_and_says_so(client, monkeypatch):
    monkeypatch.setattr(svc, "MAX_CSV_ITEMS", 2)
    monkeypatch.setattr(svc, "MAX_PDF_ITEMS", 2)
    auth = await _user(client, "limit_user")
    await _item(client, auth, name="便宜的杯子", cost="100")
    await _item(client, auth, name="鋼琴", cost="180000")
    await _item(client, auth, name="沙發", cost="45000")

    r = await client.get(f"{BASE}/export.csv", headers=auth)
    rows = list(csv.DictReader(io.StringIO(r.content.decode("utf-8")[1:])))
    assert {row["名稱"] for row in rows} == {"鋼琴", "沙發"}
    assert r.headers["x-asset-inventory-items"] == "3"
    assert r.headers["x-asset-inventory-listed"] == "2"

    pdf = await client.get(f"{BASE}/export.pdf", headers=auth)
    cover = _page_text(pdf.content, 0).replace("\r\n", "").replace("\n", "")
    assert "符合條件共 3 件" in cover and "NT$225,000" in cover
    # 封面合計仍為全部符合條件的物品
    assert "NT$225,100" in cover
    assert "便宜的杯子" not in _page_text(pdf.content, 1)


async def test_busy_renderer_returns_503(client, monkeypatch):
    monkeypatch.setattr(asset_inventory_pdf, "RENDER_WAIT_SECONDS", 0.01)
    auth = await _user(client, "busy_user")
    slots = asset_inventory_pdf._render_slots
    for _ in range(asset_inventory_pdf.MAX_CONCURRENT_RENDERS):
        assert slots.acquire(timeout=1)
    try:
        r = await client.get(f"{BASE}/export.pdf", headers=auth)
    finally:
        for _ in range(asset_inventory_pdf.MAX_CONCURRENT_RENDERS):
            slots.release()
    assert r.status_code == 503
    assert r.headers["retry-after"] == "30"
    assert (await client.get(f"{BASE}/export.pdf", headers=auth)).status_code == 200


# ------------------------------------------------------------------ 稽核


async def test_exports_are_audited_without_item_content(client, test_engine):
    auth = await _user(client, "audit_user")
    item = await _item(client, auth, name="機密保險箱", cost="99000")
    await _asset(client, auth, item, serial="SAFE-SECRET-SN")

    await _summary(client, auth)
    assert (await client.get(f"{BASE}/export.pdf", headers=auth, params={"min_value": "500"})).status_code == 200
    assert (await client.get(f"{BASE}/export.csv", headers=auth, params={"scope": "visible"})).status_code == 200

    maker = async_sessionmaker(test_engine, expire_on_commit=False)
    async with maker() as session:
        logs = list(await session.scalars(
            select(AuditLog).where(AuditLog.action == "asset_inventory.export").order_by(AuditLog.created_at)
        ))

    # 摘要預覽不記稽核；PDF、CSV 各一筆
    assert sorted(log.meta["format"] for log in logs) == ["csv", "pdf"]
    by_format = {log.meta["format"]: log for log in logs}
    assert all(log.resource_type == "asset_inventory" and log.user_id is not None for log in logs)
    assert by_format["pdf"].meta["min_value"] == "500"
    assert by_format["pdf"].meta["scope"] == "mine"
    assert by_format["csv"].meta["scope"] == "visible"
    assert by_format["csv"].meta["item_count"] == 1 and by_format["csv"].meta["truncated"] is False
    serialized = " ".join(str(log.meta) for log in logs)
    assert "機密保險箱" not in serialized and "SAFE-SECRET-SN" not in serialized and "99000" not in serialized
