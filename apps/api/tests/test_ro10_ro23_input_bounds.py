"""RO-10／RO-23：超出範圍的數字與全空白名稱回 422（帶欄位位置），不是 500。"""
import asyncpg.exceptions
import pytest
from sqlalchemy.exc import DBAPIError, IntegrityError

from app.services import items_service
from tests import test_items_routes

auth_headers = test_items_routes.auth_headers

TOO_BIG = 99_999_999_999


def _locs(response):
    assert response.status_code == 422, response.text
    return [tuple(error["loc"]) for error in response.json()["detail"]]


@pytest.mark.parametrize("field", ["quantity", "min_quantity", "category_id", "location_id", "warehouse_id"])
async def test_item_create_rejects_oversized_integers(client, auth_headers, field):
    response = await client.post("/api/items", headers=auth_headers, json={"name": "衛生紙", field: TOO_BIG})
    assert ("body", field) in _locs(response)


@pytest.mark.parametrize("field", ["quantity", "min_quantity", "category_id", "location_id"])
async def test_item_update_rejects_oversized_integers(client, auth_headers, field):
    item = (await client.post("/api/items", headers=auth_headers, json={"name": "衛生紙"})).json()
    response = await client.patch(f"/api/items/{item['id']}", headers=auth_headers, json={field: TOO_BIG})
    assert ("body", field) in _locs(response)


@pytest.mark.parametrize("param", ["min_quantity", "max_quantity", "category_id", "location_id", "page"])
async def test_item_list_rejects_oversized_query(client, auth_headers, param):
    response = await client.get(f"/api/items?{param}={TOO_BIG}", headers=auth_headers)
    assert ("query", param) in _locs(response)


async def test_batch_and_stocktake_quantities_are_bounded(client, auth_headers):
    item = (await client.post("/api/items", headers=auth_headers, json={"name": "優格"})).json()
    response = await client.post(
        f"/api/items/{item['id']}/batches", headers=auth_headers, json={"quantity": TOO_BIG},
    )
    assert ("body", "quantity") in _locs(response)
    response = await client.post(
        f"/api/items/{item['id']}/consume", headers=auth_headers, json={"quantity": TOO_BIG},
    )
    assert ("body", "quantity") in _locs(response)
    stocktake = await client.post("/api/stocktakes", headers=auth_headers, json={"name": "一月盤點"})
    assert stocktake.status_code == 201, stocktake.text
    response = await client.post(
        f"/api/stocktakes/{stocktake.json()['id']}/scan", headers=auth_headers,
        json={"item_id": item["id"], "actual_quantity": TOO_BIG},
    )
    assert ("body", "actual_quantity") in _locs(response)


async def test_list_entry_quantity_is_bounded(client, auth_headers):
    created = await client.post("/api/lists", headers=auth_headers, json={"kind": "shopping", "title": "週末"})
    assert created.status_code == 201, created.text
    response = await client.post(
        f"/api/lists/{created.json()['id']}/entries", headers=auth_headers,
        json={"name": "牛奶", "quantity": TOO_BIG},
    )
    assert ("body", "quantity") in _locs(response)


@pytest.mark.parametrize("blank", ["     ", "\u3000\u3000", "\t\n"])
async def test_blank_item_name_is_rejected(client, auth_headers, blank):
    response = await client.post("/api/items", headers=auth_headers, json={"name": blank})
    assert ("body", "name") in _locs(response)
    item = (await client.post("/api/items", headers=auth_headers, json={"name": "原名"})).json()
    response = await client.patch(f"/api/items/{item['id']}", headers=auth_headers, json={"name": blank})
    assert ("body", "name") in _locs(response)


async def test_names_are_trimmed_everywhere(client, auth_headers):
    item = await client.post("/api/items", headers=auth_headers, json={"name": "   空白測試   "})
    assert item.json()["name"] == "空白測試"
    renamed = await client.patch(
        f"/api/items/{item.json()['id']}", headers=auth_headers, json={"name": "  新名  "},
    )
    assert renamed.json()["name"] == "新名"
    location = await client.post("/api/locations", headers=auth_headers, json={"name": "  廚房 "})
    assert location.status_code == 201 and location.json()["name"] == "廚房"
    category = await client.post("/api/categories", headers=auth_headers, json={"name": " 食品  "})
    assert category.status_code == 201 and category.json()["name"] == "食品"
    listing = await client.post("/api/lists", headers=auth_headers, json={"kind": "generic", "title": "  清單 "})
    assert listing.status_code == 201 and listing.json()["title"] == "清單"
    group = await client.post("/api/groups", headers=auth_headers, json={"name": "  我們家 "})
    assert group.status_code == 201 and group.json()["name"] == "我們家"


@pytest.mark.parametrize("path,body", [
    ("/api/locations", {"name": "   "}),
    ("/api/categories", {"name": "   "}),
    ("/api/lists", {"kind": "generic", "title": "   "}),
    ("/api/groups", {"name": "   "}),
    ("/api/warehouses", {"name": "   "}),
])
async def test_blank_names_are_rejected(client, auth_headers, path, body):
    response = await client.post(path, headers=auth_headers, json=body)
    field = "title" if "title" in body else "name"
    assert ("body", field) in _locs(response)


async def test_blank_tag_rename_is_rejected(client, auth_headers):
    await client.post("/api/items", headers=auth_headers, json={"name": "a", "tag_names": ["冷藏"]})
    tag = (await client.get("/api/tags", headers=auth_headers)).json()[0]
    response = await client.patch(f"/api/tags/{tag['id']}", headers=auth_headers, json={"name": "   "})
    assert ("body", "name") in _locs(response)


@pytest.mark.parametrize("cause", [
    asyncpg.exceptions._base.DataError("invalid input for query argument $1: 99999999999 (value out of int32 range)"),
    asyncpg.exceptions.NumericValueOutOfRangeError("integer out of range"),
    asyncpg.exceptions.StringDataRightTruncationError("value too long for type character varying(200)"),
])
async def test_database_data_errors_become_422(client, auth_headers, monkeypatch, cause):
    """沒有逐欄位列舉到的輸入（路徑參數、過長字串）由資料庫拒絕時也不是 500。"""
    async def boom(*args, **kwargs):
        try:
            raise cause
        except Exception as inner:
            wrapped = Exception(str(inner))
            wrapped.__cause__ = inner
            raise DBAPIError("SELECT 1", {}, wrapped) from inner

    monkeypatch.setattr(items_service, "get_item", boom)
    response = await client.get("/api/items/00000000-0000-0000-0000-000000000001", headers=auth_headers)
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "value_out_of_range"}}


async def test_saving_a_reference_that_just_vanished_is_a_conflict(client, auth_headers, monkeypatch):
    """家人剛好還原備份或刪掉位置：存檔時位置已不在，要請使用者重新整理，不是 500。"""
    async def boom(*args, **kwargs):
        inner = asyncpg.exceptions.ForeignKeyViolationError("violates foreign key constraint")
        wrapped = Exception(str(inner))
        wrapped.__cause__ = inner
        raise IntegrityError("INSERT", {}, wrapped)

    monkeypatch.setattr(items_service, "create_item", boom)
    response = await client.post("/api/items", headers=auth_headers, json={"name": "牛奶"})
    assert response.status_code == 409
    assert response.json() == {"detail": {"code": "data_changed"}}


async def test_item_list_returns_only_the_requested_ids_the_user_can_see(client, auth_headers):
    made = [(await client.post("/api/items", headers=auth_headers, json={"name": n})).json()["id"] for n in "甲乙丙"]
    await client.delete(f"/api/items/{made[1]}", headers=auth_headers)
    unknown = "00000000-0000-0000-0000-000000000001"
    response = await client.get("/api/items", headers=auth_headers, params={"ids": [made[0], made[1], unknown]})
    assert [row["id"] for row in response.json()["items"]] == [made[0]]
    too_many = await client.get("/api/items", headers=auth_headers, params={"ids": [unknown] * 101})
    assert ("query", "ids") in _locs(too_many)


async def test_other_database_errors_are_not_masked(client, auth_headers, monkeypatch):
    async def boom(*args, **kwargs):
        raise DBAPIError("SELECT 1", {}, Exception("connection is closed"))

    monkeypatch.setattr(items_service, "get_item", boom)
    with pytest.raises(DBAPIError):
        await client.get("/api/items/00000000-0000-0000-0000-000000000001", headers=auth_headers)


async def test_overlong_tag_name_is_rejected(client, auth_headers):
    response = await client.post(
        "/api/items", headers=auth_headers, json={"name": "a", "tag_names": ["x" * 51]},
    )
    assert ("body", "tag_names", 0) in _locs(response)
