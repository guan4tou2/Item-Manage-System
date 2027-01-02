"""RO-04：同一筆資料在兩個分頁／裝置編輯時，過期的儲存不得無聲覆蓋另一邊的變更。"""
from uuid import uuid4

from tests import test_items_routes

auth_headers = test_items_routes.auth_headers


async def test_two_tabs_second_save_is_refused_and_nothing_is_lost(client, auth_headers):
    item = (await client.post("/api/items", headers=auth_headers, json={
        "name": "延長線", "notes": "舊備註", "quantity": 2,
    })).json()
    base = f"/api/items/{item['id']}"
    token = item["updated_at"]  # 兩個分頁載入時看到的版本

    tab_a = await client.patch(base, headers={**auth_headers, "If-Match": token}, json={"name": "延長線 3m"})
    assert tab_a.status_code == 200

    tab_b = await client.patch(base, headers={**auth_headers, "If-Match": token}, json={
        "name": "延長線", "notes": "放電視櫃", "quantity": 2,
    })
    assert tab_b.status_code == 412
    detail = tab_b.json()["detail"]
    assert detail["code"] == "item_modified"
    assert detail["current"]["name"] == "延長線 3m"
    assert (await client.get(base, headers=auth_headers)).json()["name"] == "延長線 3m"

    # 分頁 B 依 current 決定後，用新的版本重送只改過的欄位：兩邊的變更都保留。
    retry = await client.patch(
        base, headers={**auth_headers, "If-Match": detail["current"]["updated_at"]},
        json={"notes": "放電視櫃"},
    )
    assert retry.status_code == 200
    assert (retry.json()["name"], retry.json()["notes"]) == ("延長線 3m", "放電視櫃")


async def test_patch_writes_only_the_fields_that_were_sent(client, auth_headers):
    """沒帶版本的舊用戶端：只送改過的欄位就不會把別人的變更蓋回去。"""
    item = (await client.post("/api/items", headers=auth_headers, json={
        "name": "延長線", "notes": "舊備註", "min_quantity": 1, "unit": "條",
    })).json()
    base = f"/api/items/{item['id']}"
    await client.patch(base, headers=auth_headers, json={"name": "延長線 3m"})
    saved = await client.patch(base, headers=auth_headers, json={"notes": "放電視櫃"})
    body = saved.json()
    assert (body["name"], body["notes"], body["min_quantity"], body["unit"]) == (
        "延長線 3m", "放電視櫃", 1, "條",
    )


async def test_stock_change_in_between_also_invalidates_the_edit_form(client, auth_headers):
    item = (await client.post("/api/items", headers=auth_headers, json={"name": "衛生紙", "quantity": 5})).json()
    base = f"/api/items/{item['id']}"
    taken = await client.post(f"/api/inventory/items/{item['id']}/adjust", headers=auth_headers, json={
        "request_id": str(uuid4()), "reason": "use", "amount": 2,
    })
    assert taken.status_code in (200, 201), taken.text
    # 表單仍以為數量是 5：若照舊存回去，剛才取用的 2 個會被「還原」。
    stale = await client.patch(
        base, headers={**auth_headers, "If-Match": item["updated_at"]}, json={"name": "衛生紙", "quantity": 5},
    )
    assert stale.status_code == 412
    assert stale.json()["detail"]["current"]["quantity"] == 3
    assert (await client.get(base, headers=auth_headers)).json()["quantity"] == 3


async def test_list_and_entry_updates_refuse_stale_versions(client, auth_headers):
    created = (await client.post(
        "/api/lists", headers=auth_headers, json={"kind": "travel", "title": "花蓮三天"},
    )).json()
    base = f"/api/lists/{created['id']}"
    first = await client.patch(
        base, headers={**auth_headers, "If-Match": created["updated_at"]}, json={"title": "花蓮四天"},
    )
    assert first.status_code == 200
    stale = await client.patch(
        base, headers={**auth_headers, "If-Match": created["updated_at"]}, json={"description": "帶外套"},
    )
    assert stale.status_code == 412 and stale.json()["detail"] == {"code": "list_modified"}
    assert (await client.get(base, headers=auth_headers)).json()["title"] == "花蓮四天"
    # 沒帶版本的用戶端行為不變。
    assert (await client.patch(base, headers=auth_headers, json={"description": "帶外套"})).status_code == 200

    entry = (await client.post(f"{base}/entries", headers=auth_headers, json={"name": "雨衣"})).json()
    path = f"{base}/entries/{entry['id']}"
    ok = await client.patch(
        path, headers={**auth_headers, "If-Match": entry["updated_at"]}, json={"quantity": 2},
    )
    assert ok.status_code == 200
    stale = await client.patch(
        path, headers={**auth_headers, "If-Match": entry["updated_at"]}, json={"name": "雨傘"},
    )
    assert stale.status_code == 412 and stale.json()["detail"] == {"code": "list_entry_modified"}
    bad = await client.patch(path, headers={**auth_headers, "If-Match": "yesterday"}, json={"name": "雨傘"})
    assert bad.status_code == 422
