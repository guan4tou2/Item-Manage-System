"""RO-02：受邀家人的儀表板／統計必須與物品列表看到的範圍一致。"""
from decimal import Decimal

from tests.test_household_access import _user


async def _family(client):
    owner, _ = await _user(client, "stats_owner")
    editor, _ = await _user(client, "stats_editor")
    viewer, _ = await _user(client, "stats_viewer")
    outsider, _ = await _user(client, "stats_outsider")
    group = (await client.post("/api/groups", headers=owner, json={"name": "我們家"})).json()["id"]
    for name, role in (("stats_editor", "editor"), ("stats_viewer", "viewer")):
        added = await client.post(
            f"/api/groups/{group}/members", headers=owner, json={"username": name, "role": role},
        )
        assert added.status_code == 201, added.text
    return owner, editor, viewer, outsider, group


async def _seed(client, owner, group):
    location = (await client.post("/api/locations", headers=owner, json={"name": "廚房"})).json()
    category = (await client.post("/api/categories", headers=owner, json={"name": "食品"})).json()
    low = (await client.post("/api/items", headers=owner, json={
        "name": "雞蛋", "quantity": 1, "min_quantity": 6, "household_id": group,
        "location_id": location["id"], "category_id": category["id"], "tag_names": ["冷藏"],
        "cost": "10.00",
    })).json()
    hidden = (await client.post("/api/items", headers=owner, json={
        "name": "相機", "quantity": 1, "household_id": group, "cost": "30000.00",
        "hide_cost": True, "notes": "序號 123", "hide_notes": True,
    })).json()
    expired = (await client.post("/api/items", headers=owner, json={
        "name": "板豆腐", "household_id": group, "track_batches": True,
        "quantity": 2, "expiry_date": "2020-01-01",
    })).json()
    private = (await client.post("/api/items", headers=owner, json={
        "name": "私人日記", "household_id": None, "quantity": 1, "cost": "500.00",
    })).json()
    loan = await client.post(f"/api/items/{low['id']}/loans", headers=owner, json={
        "borrower_label": "隔壁王太太", "quantity": 1,
    })
    assert loan.status_code == 201, loan.text
    return low, hidden, expired, private


async def test_member_statistics_cover_family_visible_items(client):
    owner, editor, viewer, outsider, group = await _family(client)
    low, hidden, expired, private = await _seed(client, owner, group)

    for member in (editor, viewer):
        listed = (await client.get("/api/items", headers=member)).json()["total"]
        assert listed == 3

        overview = (await client.get("/api/stats/overview", headers=member)).json()
        assert overview["total_items"] == listed
        assert overview["total_quantity"] == 4
        assert overview["low_stock_items"] == 1
        assert overview["active_loans"] == 1

        low_stock = (await client.get("/api/stats/low-stock", headers=member)).json()
        assert [row["name"] for row in low_stock] == ["雞蛋"]

        expiry = (await client.get("/api/stats/expiry", headers=member)).json()
        assert expiry["expired_count"] == 1
        assert [row["name"] for row in expiry["items"]] == ["板豆腐"]

        recent = (await client.get("/api/stats/recent", headers=member)).json()
        assert {row["name"] for row in recent} == {"雞蛋", "相機", "板豆腐"}
        camera = next(row for row in recent if row["name"] == "相機")
        assert camera["cost"] is None and camera["notes"] is None
        egg = next(row for row in recent if row["name"] == "雞蛋")
        assert egg["location"]["path"] == "廚房"

        loans = (await client.get("/api/stats/active-loans", headers=member)).json()
        assert [row["item_name"] for row in loans] == ["雞蛋"]

        by_category = (await client.get("/api/stats/by-category", headers=member)).json()
        assert {"category_id": low["category"]["id"], "name": "食品", "count": 1} in by_category
        by_location = (await client.get("/api/stats/by-location", headers=member)).json()
        assert {"location_id": low["location"]["id"], "label": "廚房", "count": 1} in by_location
        by_tag = (await client.get("/api/stats/by-tag", headers=member)).json()
        assert [(row["name"], row["count"]) for row in by_tag] == [("冷藏", 1)]

        trend = (await client.get("/api/stats/trend?days=7", headers=member)).json()
        assert sum(point["count"] for point in trend) == 3

        activity = (await client.get("/api/stats/activity", headers=member)).json()
        assert any(row["item_name"] == "雞蛋" and row["kind"] == "loan_out" for row in activity)
        assert all(row["item_name"] != "私人日記" for row in activity)


async def test_member_value_excludes_hidden_costs(client):
    owner, editor, _viewer, _outsider, group = await _family(client)
    await _seed(client, owner, group)

    value = (await client.get("/api/stats/value", headers=editor)).json()
    # 雞蛋 1×10；板豆腐沒有成本；相機的成本對家人隱藏，不列入也不算「未定價」。
    assert Decimal(value["total_value"]) == Decimal("10.00")
    assert value["total_items"] == 2
    assert value["unpriced_items"] == 1

    mine = (await client.get("/api/stats/value", headers=owner)).json()
    assert Decimal(mine["total_value"]) == Decimal("30510.00")
    assert mine["total_items"] == 4


async def test_outsider_and_owner_statistics_are_unchanged(client):
    owner, _editor, _viewer, outsider, group = await _family(client)
    await _seed(client, owner, group)

    nothing = (await client.get("/api/stats/overview", headers=outsider)).json()
    assert nothing["total_items"] == 0 and nothing["low_stock_items"] == 0
    assert (await client.get("/api/stats/recent", headers=outsider)).json() == []
    assert (await client.get("/api/stats/expiry", headers=outsider)).json()["expired_count"] == 0

    own = (await client.get("/api/stats/overview", headers=owner)).json()
    assert own["total_items"] == 4


async def test_same_named_tags_of_two_members_are_one_bucket(client):
    owner, editor, _viewer, _outsider, group = await _family(client)
    await client.post("/api/items", headers=owner, json={
        "name": "鮮奶", "household_id": group, "tag_names": ["冷藏"],
    })
    await client.post("/api/items", headers=editor, json={
        "name": "優格", "household_id": group, "tag_names": ["冷藏"],
    })
    own_tag = (await client.get("/api/tags", headers=editor)).json()[0]
    by_tag = (await client.get("/api/stats/by-tag", headers=editor)).json()
    assert by_tag == [{"tag_id": own_tag["id"], "name": "冷藏", "count": 2}]


async def test_activity_entries_carry_structured_fields(client):
    """RO-13：動態不必解析帶批次 id 的 summary，就能顯示在地化文字。"""
    from tests.test_household_access import _user

    owner, _ = await _user(client, "activity_fields")
    item = (await client.post("/api/items", headers=owner, json={"name": "延長線", "quantity": 2})).json()
    batch = await client.post(f"/api/items/{item['id']}/batches", headers=owner, json={})
    assert batch.status_code == 201
    added = await client.post(f"/api/items/{item['id']}/batches", headers=owner, json={"quantity": 5})
    assert added.status_code == 201
    lent = await client.post(
        f"/api/items/{item['id']}/loans", headers=owner, json={"borrower_label": "隔壁王太太"},
    )
    assert lent.status_code == 201

    feed = (await client.get("/api/stats/activity", headers=owner)).json()
    quantity = next(row for row in feed if row["kind"] == "quantity")
    assert (quantity["delta"], quantity["reason"], quantity["detail"]) == (5, "batch:add", None)
    assert added.json()["id"] not in (quantity["reason"] or "")
    loan = next(row for row in feed if row["kind"] == "loan_out")
    assert loan["detail"] == "隔壁王太太" and loan["delta"] is None
