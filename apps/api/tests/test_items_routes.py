import pytest


@pytest.fixture
async def auth_headers(client):
    await client.post("/api/auth/register", json={
        "email": "items@t.io", "username": "items_user", "password": "secret1234",
    })
    resp = await client.post("/api/auth/login", json={
        "username": "items_user", "password": "secret1234",
    })
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


class TestItemCreate:
    async def test_minimal(self, client, auth_headers):
        resp = await client.post("/api/items", headers=auth_headers, json={"name": "thing"})
        assert resp.status_code == 201
        body = resp.json()
        assert body["name"] == "thing"
        assert body["quantity"] == 1
        assert body["tags"] == []

    async def test_with_tags_autocreates(self, client, auth_headers):
        resp = await client.post(
            "/api/items", headers=auth_headers,
            json={"name": "x", "tag_names": ["a", "B", "a"]},
        )
        assert resp.status_code == 201
        assert sorted(t["name"] for t in resp.json()["tags"]) == ["a", "b"]
        tags = await client.get("/api/tags", headers=auth_headers)
        assert sorted(t["name"] for t in tags.json()) == ["a", "b"]

    async def test_missing_name_422(self, client, auth_headers):
        resp = await client.post("/api/items", headers=auth_headers, json={})
        assert resp.status_code == 422

    async def test_unauthenticated_401(self, client):
        resp = await client.post("/api/items", json={"name": "x"})
        assert resp.status_code == 401


class TestTrash:
    async def test_restores_deleted_items_with_original_details(self, client, auth_headers):
        deleted = (await client.post("/api/items", headers=auth_headers, json={
            "name": "Restore me", "quantity": 8, "tag_names": ["pantry"], "notes": "Shelf 2",
        })).json()
        item_url = f"/api/items/{deleted['id']}"
        assert (await client.delete(item_url, headers=auth_headers)).status_code == 204
        assert (await client.get(item_url, headers=auth_headers)).status_code == 404
        assert (await client.get("/api/items", headers=auth_headers)).json()["total"] == 0
        trash = (await client.get("/api/items/trash?per_page=1", headers=auth_headers)).json()
        assert trash["total"] == 1
        assert [item["id"] for item in trash["items"]] == [deleted["id"]]

        assert (await client.post(f"{item_url}/restore", headers=auth_headers)).status_code == 204
        assert (await client.post(f"{item_url}/restore", headers=auth_headers)).status_code == 404
        assert (await client.get("/api/items/trash", headers=auth_headers)).json()["total"] == 0
        restored = (await client.get(item_url, headers=auth_headers)).json()
        for key in ("id", "name", "quantity", "tags", "notes"):
            assert restored[key] == deleted[key]

    async def test_bulk_deleted_items_remain_private_to_owner(self, client, auth_headers):
        first = (await client.post("/api/items", headers=auth_headers, json={"name": "First"})).json()
        second = (await client.post("/api/items", headers=auth_headers, json={"name": "Second"})).json()
        bulk = await client.post("/api/items/bulk-delete", headers=auth_headers, json={
            "item_ids": [first["id"], second["id"]],
        })
        assert bulk.status_code == 200
        trash = (await client.get("/api/items/trash", headers=auth_headers)).json()
        assert {item["id"] for item in trash["items"]} == {first["id"], second["id"]}
        other = await client.post("/api/auth/register", json={
            "email": "trash-other@example.com", "username": "trash-other", "password": "secret1234",
        })
        other_headers = {"Authorization": f"Bearer {other.json()['access_token']}"}
        assert (await client.get("/api/items/trash", headers=other_headers)).json()["total"] == 0
        attempt = await client.post(f"/api/items/{first['id']}/restore", headers=other_headers)
        assert attempt.status_code == 404


class TestItemList:
    async def test_empty(self, client, auth_headers):
        resp = await client.get("/api/items", headers=auth_headers)
        assert resp.status_code == 200
        body = resp.json()
        assert body == {"items": [], "total": 0, "page": 1, "per_page": 20}

    async def test_search_q(self, client, auth_headers):
        await client.post("/api/items", headers=auth_headers, json={"name": "apple"})
        await client.post("/api/items", headers=auth_headers, json={"name": "banana"})
        resp = await client.get("/api/items?q=app", headers=auth_headers)
        assert [i["name"] for i in resp.json()["items"]] == ["apple"]

    async def test_filter_tags(self, client, auth_headers):
        await client.post("/api/items", headers=auth_headers, json={"name": "a", "tag_names": ["red"]})
        await client.post("/api/items", headers=auth_headers, json={"name": "b", "tag_names": ["blue"]})
        tags = (await client.get("/api/tags", headers=auth_headers)).json()
        red_id = next(t["id"] for t in tags if t["name"] == "red")
        resp = await client.get(f"/api/items?tag_ids={red_id}", headers=auth_headers)
        assert [i["name"] for i in resp.json()["items"]] == ["a"]

    async def test_pagination_metadata(self, client, auth_headers):
        for i in range(3):
            await client.post("/api/items", headers=auth_headers, json={"name": f"n{i}"})
        resp = await client.get("/api/items?per_page=2", headers=auth_headers)
        body = resp.json()
        assert body["total"] == 3
        assert body["page"] == 1
        assert body["per_page"] == 2
        assert len(body["items"]) == 2

    async def test_mine_scope_filters_shared_items_before_search_and_pagination(self, client, auth_headers):
        registered = await client.post("/api/auth/register", json={
            "email": "shared@t.io", "username": "shared_user", "password": "secret1234",
        })
        assert registered.status_code == 201
        shared_login = await client.post("/api/auth/login", json={
            "username": "shared_user", "password": "secret1234",
        })
        shared_headers = {"Authorization": f"Bearer {shared_login.json()['access_token']}"}
        group = await client.post("/api/groups", headers=auth_headers, json={"name": "Shared stock"})
        membership = await client.post(
            f"/api/groups/{group.json()['id']}/members",
            headers=auth_headers,
            json={"username": "shared_user"},
        )
        assert membership.status_code == 201

        for headers, name in [
            (shared_headers, "Cable A shared"),
            (auth_headers, "Cable B mine"),
            (shared_headers, "Cable C shared"),
            (auth_headers, "Cable D mine"),
            (auth_headers, "Unrelated item"),
        ]:
            data = {"name": name}
            if name.endswith("shared"):
                data["household_id"] = group.json()["id"]
            created = await client.post("/api/items", headers=headers, json=data)
            assert created.status_code == 201

        params = {"q": "Cable", "sort": "name_asc", "per_page": 1}
        visible = await client.get("/api/items", headers=auth_headers, params=params)
        assert visible.status_code == 200
        assert visible.json()["total"] == 4
        assert [item["name"] for item in visible.json()["items"]] == ["Cable A shared"]

        for page, name in [(1, "Cable B mine"), (2, "Cable D mine")]:
            response = await client.get("/api/items", headers=auth_headers, params={
                **params, "owner_scope": "mine", "page": page,
            })
            assert response.status_code == 200
            body = response.json()
            assert (body["total"], body["page"], body["per_page"]) == (2, page, 1)
            assert [item["name"] for item in body["items"]] == [name]

        other_user = await client.get("/api/items", headers=shared_headers, params={
            **params, "owner_scope": "mine", "per_page": 10,
        })
        assert other_user.status_code == 200
        assert [item["name"] for item in other_user.json()["items"]] == [
            "Cable A shared", "Cable C shared",
        ]

    async def test_per_page_upper_bound_422(self, client, auth_headers):
        resp = await client.get("/api/items?per_page=101", headers=auth_headers)
        assert resp.status_code == 422

    async def test_list_unauthenticated_401(self, client):
        resp = await client.get("/api/items")
        assert resp.status_code == 401


class TestItemGet:
    async def test_not_found_404(self, client, auth_headers):
        resp = await client.get(
            "/api/items/00000000-0000-0000-0000-000000000000",
            headers=auth_headers,
        )
        assert resp.status_code == 404

    async def test_other_user_404(self, client):
        await client.post("/api/auth/register", json={
            "email": "a@t.io", "username": "usr_a", "password": "secret1234"})
        tok_a = (await client.post("/api/auth/login", json={
            "username": "usr_a", "password": "secret1234"})).json()["access_token"]
        created = await client.post(
            "/api/items",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"name": "only a"},
        )
        item_id = created.json()["id"]
        await client.post("/api/auth/register", json={
            "email": "b@t.io", "username": "usr_b", "password": "secret1234"})
        tok_b = (await client.post("/api/auth/login", json={
            "username": "usr_b", "password": "secret1234"})).json()["access_token"]
        resp = await client.get(
            f"/api/items/{item_id}",
            headers={"Authorization": f"Bearer {tok_b}"},
        )
        assert resp.status_code == 404


class TestItemUpdate:
    async def test_patch_name(self, client, auth_headers):
        created = (await client.post(
            "/api/items", headers=auth_headers, json={"name": "old"}
        )).json()
        resp = await client.patch(
            f"/api/items/{created['id']}", headers=auth_headers,
            json={"name": "new"},
        )
        assert resp.status_code == 200
        assert resp.json()["name"] == "new"

    async def test_patch_returns_moved_and_cleared_category_and_location(self, client, auth_headers):
        async def create(resource, **body):
            response = await client.post(f"/api/{resource}", headers=auth_headers, json=body)
            assert response.status_code == 201
            return response.json()

        tools = await create("categories", name="Tools")
        office = await create("categories", name="Office")
        room = await create("locations", name="Office")
        drawer = await create("locations", name="Drawer", parent_id=room["id"])
        item = await create("items", name="Scissors", category_id=tools["id"], location_id=room["id"])
        url = f"/api/items/{item['id']}"

        moved = await client.patch(url, headers=auth_headers, json={
            "category_id": office["id"], "location_id": drawer["id"],
        })
        assert moved.status_code == 200
        assert moved.json()["category"]["id"] == office["id"]
        assert moved.json()["location"]["id"] == drawer["id"]
        assert moved.json()["location"]["path"] == drawer["path"]

        cleared = await client.patch(url, headers=auth_headers, json={
            "category_id": None, "location_id": None,
        })
        assert cleared.status_code == 200
        assert cleared.json()["category"] is None
        assert cleared.json()["location"] is None

    async def test_patch_replaces_tags(self, client, auth_headers):
        created = (await client.post(
            "/api/items", headers=auth_headers,
            json={"name": "x", "tag_names": ["a"]},
        )).json()
        resp = await client.patch(
            f"/api/items/{created['id']}", headers=auth_headers,
            json={"tag_names": ["b", "c"]},
        )
        assert sorted(t["name"] for t in resp.json()["tags"]) == ["b", "c"]

    async def test_other_user_cannot_patch_returns_404(self, client):
        await client.post("/api/auth/register", json={
            "email": "a@t.io", "username": "usr_a", "password": "secret1234"})
        tok_a = (await client.post("/api/auth/login", json={
            "username": "usr_a", "password": "secret1234"})).json()["access_token"]
        created = await client.post(
            "/api/items",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"name": "only a"},
        )
        item_id = created.json()["id"]
        await client.post("/api/auth/register", json={
            "email": "b@t.io", "username": "usr_b", "password": "secret1234"})
        tok_b = (await client.post("/api/auth/login", json={
            "username": "usr_b", "password": "secret1234"})).json()["access_token"]
        resp = await client.patch(
            f"/api/items/{item_id}",
            headers={"Authorization": f"Bearer {tok_b}"},
            json={"name": "hacked"},
        )
        assert resp.status_code == 404


class TestItemBulkUpdate:
    async def test_bulk_update_replaces_tags_and_moves_location(self, client, auth_headers):
        loc = (await client.post(
            "/api/locations",
            headers=auth_headers,
            json={"name": "2F", "kind": "floor"},
        )).json()
        a = (await client.post(
            "/api/items",
            headers=auth_headers,
            json={"name": "a", "tag_names": ["old"]},
        )).json()
        b = (await client.post(
            "/api/items",
            headers=auth_headers,
            json={"name": "b", "tag_names": ["old"]},
        )).json()

        resp = await client.patch(
            "/api/items/bulk",
            headers=auth_headers,
            json={
                "item_ids": [a["id"], b["id"]],
                "location_id": loc["id"],
                "tag_names": ["packed", "fragile"],
                "tag_mode": "replace",
            },
        )

        assert resp.status_code == 200
        assert resp.json() == {"updated": 2, "deleted": 0}
        updated_a = (await client.get(f"/api/items/{a['id']}", headers=auth_headers)).json()
        updated_b = (await client.get(f"/api/items/{b['id']}", headers=auth_headers)).json()
        assert updated_a["location"]["id"] == loc["id"]
        assert updated_b["location"]["id"] == loc["id"]
        assert sorted(tag["name"] for tag in updated_a["tags"]) == ["fragile", "packed"]
        assert sorted(tag["name"] for tag in updated_b["tags"]) == ["fragile", "packed"]

    async def test_bulk_update_appends_tags(self, client, auth_headers):
        item = (await client.post(
            "/api/items",
            headers=auth_headers,
            json={"name": "a", "tag_names": ["old"]},
        )).json()

        resp = await client.patch(
            "/api/items/bulk",
            headers=auth_headers,
            json={
                "item_ids": [item["id"]],
                "tag_names": ["old", "new"],
                "tag_mode": "append",
            },
        )

        assert resp.status_code == 200
        updated = (await client.get(f"/api/items/{item['id']}", headers=auth_headers)).json()
        assert sorted(tag["name"] for tag in updated["tags"]) == ["new", "old"]

    async def test_bulk_update_empty_selection_422(self, client, auth_headers):
        resp = await client.patch(
            "/api/items/bulk",
            headers=auth_headers,
            json={"item_ids": [], "tag_names": ["packed"]},
        )

        assert resp.status_code == 422

    async def test_bulk_update_cross_owner_fails_without_partial_changes(self, client, auth_headers):
        own = (await client.post(
            "/api/items",
            headers=auth_headers,
            json={"name": "own", "tag_names": ["keep"]},
        )).json()
        await client.post("/api/auth/register", json={
            "email": "bulk-other@t.io", "username": "bulk_other", "password": "secret1234"})
        other_token = (await client.post("/api/auth/login", json={
            "username": "bulk_other", "password": "secret1234"})).json()["access_token"]
        other = (await client.post(
            "/api/items",
            headers={"Authorization": f"Bearer {other_token}"},
            json={"name": "other"},
        )).json()

        resp = await client.patch(
            "/api/items/bulk",
            headers=auth_headers,
            json={
                "item_ids": [own["id"], other["id"]],
                "tag_names": ["changed"],
            },
        )

        assert resp.status_code == 404
        unchanged = (await client.get(f"/api/items/{own['id']}", headers=auth_headers)).json()
        assert [tag["name"] for tag in unchanged["tags"]] == ["keep"]


class TestItemDelete:
    async def test_soft_delete(self, client, auth_headers):
        created = (await client.post(
            "/api/items", headers=auth_headers, json={"name": "x"}
        )).json()
        resp = await client.delete(f"/api/items/{created['id']}", headers=auth_headers)
        assert resp.status_code == 204
        get_resp = await client.get(f"/api/items/{created['id']}", headers=auth_headers)
        assert get_resp.status_code == 404
        list_resp = await client.get("/api/items", headers=auth_headers)
        assert list_resp.json()["total"] == 0

    async def test_other_user_cannot_delete_returns_404(self, client):
        await client.post("/api/auth/register", json={
            "email": "a@t.io", "username": "usr_a", "password": "secret1234"})
        tok_a = (await client.post("/api/auth/login", json={
            "username": "usr_a", "password": "secret1234"})).json()["access_token"]
        created = await client.post(
            "/api/items",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"name": "only a"},
        )
        item_id = created.json()["id"]
        await client.post("/api/auth/register", json={
            "email": "b@t.io", "username": "usr_b", "password": "secret1234"})
        tok_b = (await client.post("/api/auth/login", json={
            "username": "usr_b", "password": "secret1234"})).json()["access_token"]
        resp = await client.delete(
            f"/api/items/{item_id}",
            headers={"Authorization": f"Bearer {tok_b}"},
        )
        assert resp.status_code == 404


class TestItemBulkDelete:
    async def test_bulk_delete_soft_deletes_items(self, client, auth_headers):
        a = (await client.post("/api/items", headers=auth_headers, json={"name": "a"})).json()
        b = (await client.post("/api/items", headers=auth_headers, json={"name": "b"})).json()

        resp = await client.post(
            "/api/items/bulk-delete",
            headers=auth_headers,
            json={"item_ids": [a["id"], b["id"]]},
        )

        assert resp.status_code == 200
        assert resp.json() == {"updated": 0, "deleted": 2}
        list_resp = await client.get("/api/items", headers=auth_headers)
        assert list_resp.json()["total"] == 0

    async def test_bulk_delete_cross_owner_fails_without_partial_changes(self, client, auth_headers):
        own = (await client.post("/api/items", headers=auth_headers, json={"name": "own"})).json()
        await client.post("/api/auth/register", json={
            "email": "bulk-delete-other@t.io",
            "username": "bulk_delete_other",
            "password": "secret1234",
        })
        other_token = (await client.post("/api/auth/login", json={
            "username": "bulk_delete_other", "password": "secret1234"})).json()["access_token"]
        other = (await client.post(
            "/api/items",
            headers={"Authorization": f"Bearer {other_token}"},
            json={"name": "other"},
        )).json()

        resp = await client.post(
            "/api/items/bulk-delete",
            headers=auth_headers,
            json={"item_ids": [own["id"], other["id"]]},
        )

        assert resp.status_code == 404
        still_there = await client.get(f"/api/items/{own['id']}", headers=auth_headers)
        assert still_there.status_code == 200


class TestItemCost:
    async def test_create_with_cost_returns_decimal_string(self, client, auth_headers):
        resp = await client.post(
            "/api/items", headers=auth_headers, json={"name": "x", "cost": "12.30"}
        )
        assert resp.status_code == 201
        assert resp.json()["cost"] == "12.30"

    async def test_create_default_cost_null(self, client, auth_headers):
        resp = await client.post("/api/items", headers=auth_headers, json={"name": "x"})
        assert resp.status_code == 201
        assert resp.json()["cost"] is None

    async def test_create_negative_cost_422(self, client, auth_headers):
        resp = await client.post(
            "/api/items", headers=auth_headers, json={"name": "x", "cost": "-1"}
        )
        assert resp.status_code == 422

    async def test_create_three_decimals_422(self, client, auth_headers):
        resp = await client.post(
            "/api/items", headers=auth_headers, json={"name": "x", "cost": "1.234"}
        )
        assert resp.status_code == 422

    async def test_patch_cost_and_clear(self, client, auth_headers):
        created = (await client.post(
            "/api/items", headers=auth_headers, json={"name": "x"}
        )).json()
        patched = await client.patch(
            f"/api/items/{created['id']}", headers=auth_headers, json={"cost": "99.50"}
        )
        assert patched.status_code == 200
        assert patched.json()["cost"] == "99.50"

        cleared = await client.patch(
            f"/api/items/{created['id']}", headers=auth_headers, json={"cost": None}
        )
        assert cleared.status_code == 200
        assert cleared.json()["cost"] is None

    async def test_patch_without_cost_keeps_value(self, client, auth_headers):
        created = (await client.post(
            "/api/items", headers=auth_headers, json={"name": "x", "cost": "5.00"}
        )).json()
        patched = await client.patch(
            f"/api/items/{created['id']}", headers=auth_headers, json={"name": "y"}
        )
        assert patched.json()["cost"] == "5.00"
