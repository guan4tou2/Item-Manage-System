"""RO-12：物品 CSV 在 Excel 裡不亂碼、匯出的檔案可以原樣匯回、匯入錯誤有列／欄位／代碼。"""
import csv
import io
from datetime import timedelta

from app.clock import today_taipei
from app.services import csv_service
from tests.test_household_access import _user
from tests.csv_helpers import as_new
from tests.test_items_bulk import auth  # noqa: F401 — fixture

EXPORT = "/api/items/export.csv"
IMPORT = "/api/items/bulk-import"


def _rows(response):
    return list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"))))


async def _import(client, headers, payload, content_type="text/csv"):
    data = payload if isinstance(payload, bytes) else payload.encode("utf-8")
    response = await client.post(IMPORT, headers=headers, files={"file": ("items.csv", data, content_type)})
    assert response.status_code == 200, response.text
    return response.json()


def _created(count):
    return {
        "created_count": count, "total_rows": count, "errors": [],
        "would_create": count, "skipped_existing": 0, "skipped_rows": [],
    }


async def test_export_starts_with_bom_and_matches_the_template(client, auth):  # noqa: F811
    await client.post("/api/items", headers=auth, json={"name": "鮮奶", "quantity": 2})
    exported = await client.get(EXPORT, headers=auth)
    assert exported.content.startswith(b"\xef\xbb\xbf")
    assert exported.headers["content-type"] == "text/csv; charset=utf-8"
    header = exported.content.decode("utf-8-sig").splitlines()[0].split(",")
    assert header == csv_service.EXPORT_COLUMNS

    template = await client.get("/api/items/import-template.csv", headers=auth)
    assert template.status_code == 200
    assert template.content.startswith(b"\xef\xbb\xbf")
    columns = template.content.decode("utf-8-sig").strip().split(",")
    # 範本的每一欄匯出檔都有；匯出多出來的只有唯讀欄位。
    assert set(header) - set(columns) == {"id", "owner", "created_at", "updated_at"}
    assert [column for column in header if column in columns] == columns
    assert (await client.get("/api/items/import-template.csv")).status_code == 401


async def test_chinese_headers_round_trip(client, auth):  # noqa: F811
    await client.post("/api/items", headers=auth, json={"name": "衛生紙", "quantity": 0, "min_quantity": 2})
    exported = await client.get(EXPORT, headers=auth, params={"lang": "zh-TW"})
    header = exported.content.decode("utf-8-sig").splitlines()[0].split(",")
    assert header[:2] == ["編號", "名稱"] and "低庫存提醒門檻" in header and header[-1] == "到期日"
    template = await client.get("/api/items/import-template.csv", headers=auth, params={"lang": "zh-TW"})
    assert template.content.decode("utf-8-sig").strip().split(",")[0] == "名稱"

    summary = await _import(client, auth, as_new(exported.content))
    assert summary == _created(1)
    listed = (await client.get("/api/items", headers=auth, params={"q": "衛生紙"})).json()["items"]
    # 數量 0 匯回來還是 0（不是預設的 1）。
    assert sorted((row["quantity"], row["min_quantity"]) for row in listed) == [(0, 2), (0, 2)]


async def test_full_export_reimports_with_every_field(client, auth):  # noqa: F811
    today = today_taipei()
    category = (await client.post("/api/categories", headers=auth, json={"name": "食品"})).json()
    kitchen = (await client.post("/api/locations", headers=auth, json={"name": "廚房"})).json()
    fridge = (await client.post(
        "/api/locations", headers=auth, json={"name": "冰箱", "parent_id": kitchen["id"]},
    )).json()
    created = await client.post("/api/items", headers=auth, json={
        "name": "=SUM(優格)", "description": "原味", "quantity": 3, "min_quantity": 1, "unit": "瓶",
        "cost": "45.50", "notes": "-放上層", "category_id": category["id"], "location_id": fridge["id"],
        "tag_names": ["冷藏", "早餐"], "barcode": "4710088412348", "track_batches": True,
        "expiry_date": (today + timedelta(days=60)).isoformat(),
    })
    assert created.status_code == 201, created.text
    await client.post(f"/api/items/{created.json()['id']}/favorite", headers=auth)

    exported = await client.get(EXPORT, headers=auth)
    (row,) = _rows(exported)
    # 以 = + - @ 開頭的文字加上單引號，Excel 不會當成公式執行。
    assert row["name"] == "'=SUM(優格)" and row["notes"] == "'-放上層"
    assert row["location_path"] == "廚房 / 冰箱" and row["tag_names"] == "冷藏|早餐"
    assert row["unit"] == "瓶" and row["owner"] == "bulk_user"

    other, _ = await _user(client, "csv_other")
    summary = await _import(client, other, as_new(exported.content))
    assert summary == _created(1)
    (copy,) = (await client.get("/api/items", headers=other)).json()["items"]
    assert copy["id"] != created.json()["id"]
    assert (copy["name"], copy["description"], copy["notes"]) == ("=SUM(優格)", "原味", "-放上層")
    assert (copy["quantity"], copy["min_quantity"], copy["unit"], copy["cost"]) == (3, 1, "瓶", "45.50")
    assert copy["barcode"] == "4710088412348"
    assert copy["category"]["name"] == "食品" and copy["location"]["path"] == "廚房 / 冰箱"
    assert sorted(tag["name"] for tag in copy["tags"]) == ["冷藏", "早餐"]
    assert copy["track_batches"] is True
    assert copy["soonest_expiry"] == (today + timedelta(days=60)).isoformat()
    batches = (await client.get(f"/api/items/{copy['id']}/batches", headers=other)).json()
    assert [batch["quantity"] for batch in batches] == [3]


async def test_import_errors_name_the_row_field_and_code(client, auth):  # noqa: F811
    lines = [
        "name,quantity,min_quantity,cost,currency,expiry_date,is_favorite,tag_names",
        "好的,2,,,,,,",
        ",5,,,,,,",
        "數量錯,abc,,,,,,",
        "數量太大,99999999999,,,,,,",
        "負數,-5,,,,,,",
        "門檻錯,1,1.5,,,,,",
        "成本錯,1,,12.345,,,,",
        "幣別錯,1,,10,USD,,,",
        "日期錯,1,,,,31/12/2027,,",
        "到期但沒數量,0,,,,2027-12-31,,",
        "最愛錯,1,,,,,maybe,",
        f"標籤太長,1,,,,,,{'長' * 51}",
        f"{'名' * 201},1,,,,,,",
        ",,,,,,,",
    ]
    summary = await _import(client, auth, "\r\n".join(lines))
    assert summary["created_count"] == 1
    assert summary["total_rows"] == 13  # 只有逗號的空白列不算
    found = [(e["row"], e["field"], e["code"]) for e in summary["errors"]]
    assert found == [
        (3, "name", "required"),
        (4, "quantity", "invalid_integer"),
        (5, "quantity", "too_large"),
        (6, "quantity", "negative"),
        (7, "min_quantity", "invalid_integer"),
        (8, "cost", "invalid_cost"),
        (9, "currency", "currency_mismatch"),
        (10, "expiry_date", "invalid_date"),
        (11, "expiry_date", "expiry_needs_quantity"),
        (12, "is_favorite", "invalid_boolean"),
        (13, "tag_names", "too_long"),
        (14, "name", "too_long"),
    ]
    by_row = {e["row"]: e for e in summary["errors"]}
    assert by_row[4]["value"] == "abc"
    # 不再把 Python 的例外訊息原樣丟給使用者。
    assert all("invalid literal" not in e["reason"] for e in summary["errors"])
    assert by_row[4]["reason"] == "quantity must be a whole number"
    assert (await client.get("/api/items", headers=auth)).json()["total"] == 1


async def test_file_level_errors_have_codes(client, auth):  # noqa: F811
    summary = await _import(client, auth, "title,quantity\nx,1\n")
    assert summary["errors"] == [{
        "row": 1, "reason": "required column 'name' missing", "field": "name",
        "code": "missing_column", "value": None,
    }]
    summary = await _import(client, auth, b"name\n\xff\xfe\x00\x81\n")
    assert [(e["row"], e["code"]) for e in summary["errors"]] == [(0, "invalid_encoding")]


async def test_excel_big5_resave_is_accepted(client, auth):  # noqa: F811
    """台灣版 Excel「另存 CSV」是 Big5：開啟匯出檔、修改、存檔後要能匯回。"""
    payload = "名稱,數量,位置,到期日\r\n醬油,2,廚房/調味料櫃,2027/1/31\r\n".encode("cp950")
    summary = await _import(client, auth, payload, content_type="application/vnd.ms-excel")
    assert summary == _created(1)
    (item,) = (await client.get("/api/items", headers=auth)).json()["items"]
    assert (item["name"], item["quantity"]) == ("醬油", 2)
    assert item["location"]["path"] == "廚房 / 調味料櫃"
    assert item["soonest_expiry"] == "2027-01-31"


async def test_export_scope_visible_includes_family_items_without_hidden_fields(client):
    owner, _ = await _user(client, "csv_owner")
    member, _ = await _user(client, "csv_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "csv_member", "role": "viewer"},
    )
    await client.post("/api/items", headers=owner, json={
        "name": "電視", "household_id": group, "cost": "19900.00", "notes": "發票在抽屜",
        "hide_cost": True, "hide_notes": True,
    })
    await client.post("/api/items", headers=owner, json={"name": "私人日記", "household_id": None})

    assert _rows(await client.get(EXPORT, headers=member)) == []
    (row,) = _rows(await client.get(EXPORT, headers=member, params={"scope": "visible"}))
    assert (row["name"], row["owner"], row["cost"], row["notes"]) == ("電視", "csv_owner", "", "")
    mine = _rows(await client.get(EXPORT, headers=owner, params={"scope": "visible"}))
    assert sorted(r["name"] for r in mine) == ["私人日記", "電視"]
    assert {r["name"]: r["cost"] for r in mine}["電視"] == "19900.00"
    assert (await client.get(EXPORT, headers=owner, params={"scope": "everything"})).status_code == 422


async def test_import_reuses_the_family_location_tree(client):
    owner, owner_id = await _user(client, "csv_tree_owner")
    editor, _ = await _user(client, "csv_tree_editor")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "csv_tree_editor", "role": "editor"},
    )
    kitchen = (await client.post(
        "/api/locations", headers=owner, json={"name": "廚房", "household_id": group},
    )).json()
    summary = await _import(client, editor, "name,location_path\n鍋子,廚房 / 下櫃\n")
    assert summary["created_count"] == 1
    rows = (await client.get("/api/locations", headers=owner)).json()
    assert [row["path"] for row in rows] == ["廚房", "廚房 / 下櫃"]
    assert {row["owner_id"] for row in rows} == {owner_id} and rows[1]["parent_id"] == kitchen["id"]
    assert [row["path"] for row in (await client.get("/api/locations", headers=editor)).json()] == [
        "廚房", "廚房 / 下櫃",
    ]


FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


async def test_no_exported_text_cell_can_start_a_formula(client):
    """安全複查 1：共享物品的編輯者把條碼改成公式，擁有者匯出的檔案不得原樣帶出。"""
    owner, _ = await _user(client, "csv_formula_owner")
    editor, _ = await _user(client, "csv_formula_editor")
    group = (await client.post("/api/groups", headers=owner, json={"name": "=家"})).json()["id"]
    await client.post(
        f"/api/groups/{group}/members", headers=owner,
        json={"username": "csv_formula_editor", "role": "editor"},
    )
    category = (await client.post("/api/categories", headers=owner, json={"name": "=CAT()"})).json()
    location = (await client.post("/api/locations", headers=owner, json={"name": "+LOC"})).json()
    warehouse = await client.post("/api/warehouses", headers=owner, json={"name": "@WH"})
    assert warehouse.status_code == 201, warehouse.text
    item = await client.post("/api/items", headers=owner, json={
        "name": "=NAME()", "description": "-DESC", "unit": "+U", "notes": "@NOTES", "household_id": group,
        "category_id": category["id"], "location_id": location["id"], "warehouse_id": warehouse.json()["id"],
        "tag_names": ["=TAG"], "quantity": 1,
    })
    assert item.status_code == 201, item.text
    patched = await client.patch(
        f"/api/items/{item.json()['id']}", headers=editor,
        json={"barcode": '=HYPERLINK("http://x","y")'},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["barcode"].startswith("=")

    for params in ({}, {"scope": "visible"}, {"lang": "zh-TW"}):
        exported = await client.get(EXPORT, headers=owner, params=params)
        rows = list(csv.reader(io.StringIO(exported.content.decode("utf-8-sig"))))
        assert len(rows) == 2
        for header, cell in zip(rows[0], rows[1], strict=True):
            assert not cell.startswith(FORMULA_PREFIXES), (header, cell)
    (row,) = _rows(await client.get(EXPORT, headers=owner))
    assert row["barcode"].startswith("'=HYPERLINK")
    assert (row["category_name"], row["location_path"], row["warehouse_name"]) == ("'=CAT()", "'+LOC", "'@WH")
    # 匯回時還原。
    other, _ = await _user(client, "csv_formula_other")
    summary = await _import(client, other, as_new((await client.get(EXPORT, headers=owner)).content))
    assert summary["errors"] == [] and summary["created_count"] == 1
    (copy,) = (await client.get("/api/items", headers=other)).json()["items"]
    assert (copy["name"], copy["barcode"]) == ("=NAME()", '=HYPERLINK("http://x","y")')


async def test_visible_export_hides_other_members_warehouse_names(client):
    """安全複查 4：倉庫是個人的，`scope=visible` 不得帶出家人的倉庫名稱。"""
    owner, _ = await _user(client, "csv_wh_owner")
    member, _ = await _user(client, "csv_wh_member")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()["id"]
    await client.post(
        f"/api/groups/{group}/members", headers=owner, json={"username": "csv_wh_member", "role": "editor"},
    )
    secret = (await client.post("/api/warehouses", headers=owner, json={"name": "老家地下室"})).json()
    mine = (await client.post("/api/warehouses", headers=member, json={"name": "我的車庫"})).json()
    await client.post("/api/items", headers=owner, json={
        "name": "電視", "household_id": group, "warehouse_id": secret["id"],
    })
    await client.post("/api/items", headers=member, json={"name": "腳踏車", "warehouse_id": mine["id"]})

    rows = {row["name"]: row for row in _rows(await client.get(EXPORT, headers=member, params={"scope": "visible"}))}
    assert rows["電視"]["warehouse_name"] == ""
    assert rows["腳踏車"]["warehouse_name"] == "我的車庫"
    assert "老家地下室" not in (await client.get(EXPORT, headers=member, params={"scope": "visible"})).text
    own = {row["name"]: row for row in _rows(await client.get(EXPORT, headers=owner, params={"scope": "visible"}))}
    assert own["電視"]["warehouse_name"] == "老家地下室"


async def test_import_refuses_files_over_the_row_cap(client, auth, monkeypatch):  # noqa: F811
    """安全複查 7：列數有上限，超過時整個檔案拒收並回報代碼；上限內分批寫入。"""
    monkeypatch.setattr(csv_service, "MAX_IMPORT_ROWS", 7)
    monkeypatch.setattr(csv_service, "IMPORT_BATCH_ROWS", 3)
    too_many = "name\n" + "".join(f"物品{i}\n" for i in range(8))
    summary = await _import(client, auth, too_many)
    assert summary["created_count"] == 0
    assert [(e["row"], e["code"], e["value"]) for e in summary["errors"]] == [(0, "too_many_rows", "7")]
    assert (await client.get("/api/items", headers=auth)).json()["total"] == 0

    # 剛好在上限內（空白列不算），跨過多個批次都寫入。
    ok = "name,quantity\n" + "".join(f"物品{i},{i}\n,\n" for i in range(7))
    summary = await _import(client, auth, ok)
    assert (summary["created_count"], summary["total_rows"], summary["errors"]) == (7, 7, [])
    assert (await client.get("/api/items", headers=auth)).json()["total"] == 7


def test_default_row_cap_is_a_few_thousand():
    assert 1000 <= csv_service.MAX_IMPORT_ROWS <= 10000
    assert csv_service.IMPORT_BATCH_ROWS < csv_service.MAX_IMPORT_ROWS
