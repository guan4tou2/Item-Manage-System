"""Phase 57：條碼外查的開關、出站防護、快取期限、家中紀錄與權限。

所有 HTTP 都以 `httpx.MockTransport` 攔截，測試不連外。
"""
from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from app.config import Settings, get_settings
from app.models.barcode_lookup import BarcodeLookup
from app.models.category import Category
from app.models.consolidate import ItemAlias
from app.models.item import Item
from app.repositories.item_aliases_repository import name_key
from app.services import barcode_guard, barcode_service


def with_check(body: str) -> str:
    total = sum(
        int(ch) * (3 if i % 2 == 0 else 1) for i, ch in enumerate(reversed(body))
    )
    return f"{body}{(10 - total % 10) % 10}"


def ean(n: int) -> str:
    return with_check(f"47100852{n:04d}")


EAN = ean(1)
ISBN13 = with_check("978030640615")
OFF_IMAGE = "https://images.openfoodfacts.org/images/products/471/front.100.jpg"


@pytest.fixture(autouse=True)
def _guard_state():
    barcode_guard.reset()
    yield
    barcode_guard.reset()


@pytest.fixture
def external_on(monkeypatch):
    monkeypatch.setattr(get_settings(), "barcode_external_lookup_enabled", True)


def mock_http(monkeypatch, handler):
    seen: list[httpx.Request] = []

    def wrapped(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    def factory() -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(wrapped), timeout=3.0)

    monkeypatch.setattr(barcode_service, "_client", factory)
    return seen


def off_hit(**product) -> httpx.Response:
    body = {"product_name": "鮮奶", "brands": "瑞穗", "quantity": "936ml"}
    body.update(product)
    return httpx.Response(200, json={"status": 1, "product": body})


async def _auth(client, username: str) -> tuple[dict[str, str], uuid.UUID]:
    response = await client.post(
        "/api/auth/register",
        json={"email": f"{username}@t.io", "username": username, "password": "secret1234"},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, uuid.UUID(body["user"]["id"])


# ── 開關（隱私） ────────────────────────────────────────────────────────────


def test_external_lookup_is_off_by_default():
    assert Settings(_env_file=None).barcode_external_lookup_enabled is False


async def test_disabled_never_calls_provider_nor_reads_cache(db_session, monkeypatch):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    db_session.add(
        BarcodeLookup(
            code=EAN,
            source="openfoodfacts",
            payload={"name": "舊快取", "description": "", "image_url": None},
            fetched_at=datetime.now(UTC),
        )
    )
    await db_session.commit()

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "disabled"
    assert result.external is None
    assert seen == []


async def test_route_reports_disabled(client, monkeypatch):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    headers, _ = await _auth(client, "p57off")

    body = (await client.get(f"/api/barcodes/{EAN}", headers=headers)).json()

    assert body["external_status"] == "disabled"
    assert body["external"] is None
    assert body["history"] is None
    assert seen == []


# ── 條碼驗證：不合格的一律不送出 ──────────────────────────────────────────


def test_store_internal_prefixes():
    assert barcode_service.is_store_internal(with_check("200123400012"))
    assert barcode_service.is_store_internal(with_check("021234500012"))
    assert barcode_service.is_store_internal(with_check("041234500012"))
    assert barcode_service.is_store_internal(with_check("21234567890"))  # UPC-A
    assert barcode_service.is_store_internal(with_check("2012345"))  # EAN-8
    assert not barcode_service.is_store_internal(EAN)
    assert not barcode_service.is_store_internal(ISBN13)
    assert not barcode_service.is_store_internal("ABC-123")


@pytest.mark.parametrize(
    "code",
    [
        with_check("200123400012"),  # 店內碼
        with_check("2012345"),
        "4710085200014",  # 檢查碼錯
        "47100852000161",  # 14 位
        "471008520",  # 9 位
        "ABC-12345",
        "4710085200016/../x",
        "４７１００８５２０００１６",  # 全形數字（檢查碼算得過，但不是 ASCII）
        "",
    ],
)
async def test_invalid_or_internal_codes_never_leave(db_session, monkeypatch, external_on, code):
    seen = mock_http(monkeypatch, lambda req: off_hit())

    result = await barcode_service.lookup_external(db_session, code)

    assert result.status == "unsupported"
    assert seen == []
    assert (await db_session.execute(select(BarcodeLookup))).first() is None


# ── 出站防護 ────────────────────────────────────────────────────────────────


async def test_request_targets_allowlisted_host_with_identifying_user_agent(
    db_session, monkeypatch, external_on
):
    monkeypatch.setattr(get_settings(), "barcode_lookup_contact", " ops@home.test (family)\r\nX: 1 ")
    seen = mock_http(monkeypatch, lambda req: off_hit())

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "ok"
    (request,) = seen
    assert request.url.scheme == "https"
    assert request.url.host == "world.openfoodfacts.org"
    assert request.url.path == f"/api/v2/product/{EAN}.json"
    assert "product_name" in request.url.params["fields"]
    assert request.headers["user-agent"] == "ItemManageSystem/2.0 (ops@home.test familyX: 1)"


def test_user_agent_falls_back_to_project_url(monkeypatch):
    monkeypatch.setattr(get_settings(), "barcode_lookup_contact", "")
    assert barcode_guard.user_agent() == (
        "ItemManageSystem/2.0 (https://github.com/guan4tou2/Item-Manage-System)"
    )


@pytest.mark.parametrize(
    "url",
    [
        "https://example.com/api/v2/product/1.json",
        "http://world.openfoodfacts.org/api/v2/product/1.json",
        "https://world.openfoodfacts.org.evil.test/x",
        "https://127.0.0.1/x",
    ],
)
async def test_get_json_refuses_hosts_outside_allowlist(url):
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json={})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        with pytest.raises(barcode_guard.GuardError):
            await barcode_guard.get_json(http, url)
    assert calls == []


async def test_redirect_is_not_followed(db_session, monkeypatch, external_on):
    seen = mock_http(
        monkeypatch,
        lambda req: httpx.Response(302, headers={"location": "http://169.254.169.254/latest"}),
    )

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "unavailable"
    assert len(seen) == 1
    assert (await db_session.execute(select(BarcodeLookup))).first() is None


async def test_oversized_declared_response_is_dropped(db_session, monkeypatch, external_on):
    big = b'{"status":1,"product":{"product_name":"' + b"x" * barcode_guard.MAX_RESPONSE_BYTES + b'"}}'
    mock_http(monkeypatch, lambda req: httpx.Response(200, content=big))

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "unavailable"
    assert (await db_session.execute(select(BarcodeLookup))).first() is None


async def test_oversized_streamed_response_is_cut_off(db_session, monkeypatch, external_on):
    pulled = {"chunks": 0}

    async def body():
        for _ in range(64):
            pulled["chunks"] += 1
            yield b"x" * 65536

    mock_http(monkeypatch, lambda req: httpx.Response(200, content=body()))

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "unavailable"
    assert pulled["chunks"] <= 6  # 256 KiB 上限：讀到第 5 塊就放棄


async def test_per_user_rate_limit_counts_only_real_requests(db_session, monkeypatch, external_on):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    alice, bob = uuid.uuid4(), uuid.uuid4()

    for n in range(barcode_guard.USER_PER_MINUTE):
        assert (await barcode_service.lookup_external(db_session, ean(n), alice)).status == "ok"
    limited = await barcode_service.lookup_external(db_session, ean(50), alice)
    cached = await barcode_service.lookup_external(db_session, ean(0), alice)
    other = await barcode_service.lookup_external(db_session, ean(51), bob)

    assert limited.status == "rate_limited"
    assert limited.external is None
    assert cached.status == "ok" and cached.cached is True
    assert other.status == "ok"
    assert len(seen) == barcode_guard.USER_PER_MINUTE + 1
    row = (
        await db_session.execute(select(BarcodeLookup).where(BarcodeLookup.code == ean(50)))
    ).scalar_one_or_none()
    assert row is None  # 被限流不寫負快取


async def test_provider_wide_limit_protects_the_upstream(db_session, monkeypatch, external_on):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    per_minute, _ = barcode_guard.PROVIDER_LIMITS["openfoodfacts"]

    statuses = [
        (await barcode_service.lookup_external(db_session, ean(n), uuid.uuid4())).status
        for n in range(per_minute + 2)
    ]

    assert statuses == ["ok"] * per_minute + ["rate_limited"] * 2
    assert len(seen) == per_minute


async def test_rate_limit_window_slides(db_session, monkeypatch, external_on):
    clock = {"now": 1000.0}
    monkeypatch.setattr(barcode_guard, "_now", lambda: clock["now"])
    mock_http(monkeypatch, lambda req: off_hit())
    user = uuid.uuid4()
    for n in range(barcode_guard.USER_PER_MINUTE):
        await barcode_service.lookup_external(db_session, ean(n), user)
    assert (await barcode_service.lookup_external(db_session, ean(60), user)).status == "rate_limited"

    clock["now"] += 61

    assert (await barcode_service.lookup_external(db_session, ean(60), user)).status == "ok"


async def test_429_opens_breaker_and_honours_retry_after(db_session, monkeypatch, external_on):
    clock = {"now": 5000.0}
    monkeypatch.setattr(barcode_guard, "_now", lambda: clock["now"])
    seen = mock_http(monkeypatch, lambda req: httpx.Response(429, headers={"retry-after": "120"}))

    first = await barcode_service.lookup_external(db_session, ean(1))
    second = await barcode_service.lookup_external(db_session, ean(2))
    clock["now"] += 119
    third = await barcode_service.lookup_external(db_session, ean(3))

    assert [first.status, second.status, third.status] == ["unavailable"] * 3
    assert len(seen) == 1

    clock["now"] += 2
    await barcode_service.lookup_external(db_session, ean(4))
    assert len(seen) == 2


async def test_repeated_failures_open_breaker_then_recover(db_session, monkeypatch, external_on):
    clock = {"now": 100.0}
    monkeypatch.setattr(barcode_guard, "_now", lambda: clock["now"])
    state = {"fail": True}
    seen = mock_http(
        monkeypatch,
        lambda req: httpx.Response(500) if state["fail"] else off_hit(),
    )

    for n in range(barcode_guard.FAILURE_THRESHOLD + 2):
        result = await barcode_service.lookup_external(db_session, ean(n))
        assert result.status == "unavailable"
    assert len(seen) == barcode_guard.FAILURE_THRESHOLD

    state["fail"] = False
    clock["now"] += barcode_guard.BREAKER_SECONDS + 1
    assert (await barcode_service.lookup_external(db_session, ean(9))).status == "ok"


async def test_breaker_is_per_provider(db_session, monkeypatch, external_on):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "world.openfoodfacts.org":
            return httpx.Response(503)
        return httpx.Response(200, json={f"ISBN:{ISBN13}": {"title": "Clean Code"}})

    mock_http(monkeypatch, handler)

    assert (await barcode_service.lookup_external(db_session, EAN)).status == "unavailable"
    assert barcode_guard.breaker_open("openfoodfacts")
    book = await barcode_service.lookup_external(db_session, ISBN13)
    assert book.status == "ok" and book.source == "openlibrary"


def test_clean_text_and_safe_image_url():
    assert barcode_guard.clean_text("  鮮\x00奶\n\t 936ml\u200b ", 50) == "鮮 奶 936ml"
    assert barcode_guard.clean_text("x" * 500, 200) == "x" * 200
    assert barcode_guard.clean_text({"a": 1}, 50) == ""
    assert barcode_guard.clean_text(None, 50) == ""

    assert barcode_guard.safe_image_url(OFF_IMAGE) == OFF_IMAGE
    assert barcode_guard.safe_image_url("https://covers.openlibrary.org/b/id/1-M.jpg")
    for bad in (
        "http://images.openfoodfacts.org/a.jpg",
        "https://img.example/a.jpg",
        "https://images.openfoodfacts.org.evil.test/a.jpg",
        "https://user:pw@images.openfoodfacts.org/a.jpg",
        "https://images.openfoodfacts.org:8443/a.jpg",
        "javascript:alert(1)",
        "data:image/png;base64,AAAA",
        "https://images.openfoodfacts.org/" + "a" * 600,
        "",
        None,
        123,
    ):
        assert barcode_guard.safe_image_url(bad) is None


# ── Provider 解析 ───────────────────────────────────────────────────────────


async def test_off_parsing_is_defensive(db_session, monkeypatch, external_on):
    mock_http(
        monkeypatch,
        lambda req: off_hit(
            product_name="   ",
            product_name_zh="統一\x07麥香 <b>奶茶</b>" + "長" * 400,
            brands=["not", "a", "string"],
            categories="飲料, 奶茶",
            quantity=300,
            image_front_small_url="https://tracker.example/pixel.gif",
        ),
    )

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "ok"
    external = result.external
    assert external["name"].startswith("統一 麥香 <b>奶茶</b>")
    assert len(external["name"]) == barcode_guard.NAME_LIMIT
    assert external["description"] == "飲料, 奶茶"
    assert external["image_url"] is None
    assert result.categories_text == "飲料, 奶茶"


@pytest.mark.parametrize(
    "payload, expected",
    [
        ([1, 2, 3], "unavailable"),
        ("text", "unavailable"),
        ({"status": 1, "product": "oops"}, "not_found"),
        ({"status": 1, "product": {"product_name": None}}, "not_found"),
        ({"status": "1"}, "not_found"),
    ],
)
async def test_off_unexpected_shapes_fail_soft(db_session, monkeypatch, external_on, payload, expected):
    mock_http(monkeypatch, lambda req: httpx.Response(200, json=payload))

    assert (await barcode_service.lookup_external(db_session, EAN)).status == expected


async def test_openlibrary_tolerates_malformed_lists(db_session, monkeypatch, external_on):
    mock_http(
        monkeypatch,
        lambda req: httpx.Response(
            200,
            json={
                f"ISBN:{ISBN13}": {
                    "title": "Clean Code",
                    "authors": ["Robert", {"name": "Robert C. Martin"}, {"name": None}],
                    "publishers": "Prentice Hall",
                    "publish_date": 2008,
                    "cover": "nope",
                    "subjects": [{"name": "軟體工程"}, 5],
                }
            },
        ),
    )

    result = await barcode_service.lookup_external(db_session, ISBN13)

    assert result.status == "ok"
    assert result.external["description"] == "作者：Robert C. Martin"
    assert result.external["image_url"] is None
    assert result.categories_text == "軟體工程"


# ── 快取期限 ────────────────────────────────────────────────────────────────


async def _seed(db_session, code: str, payload, age_days: float) -> None:
    db_session.add(
        BarcodeLookup(
            code=code,
            source="openfoodfacts",
            payload=payload,
            fetched_at=datetime.now(UTC) - timedelta(days=age_days),
        )
    )
    await db_session.commit()


async def test_negative_cache_expires_after_seven_days(db_session, monkeypatch, external_on):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    await _seed(db_session, ean(1), None, age_days=6)
    await _seed(db_session, ean(2), None, age_days=8)

    still_negative = await barcode_service.lookup_external(db_session, ean(1))
    refreshed = await barcode_service.lookup_external(db_session, ean(2))

    assert still_negative.status == "not_found" and still_negative.cached is True
    assert refreshed.status == "ok" and refreshed.cached is False
    assert len(seen) == 1


async def test_positive_cache_lasts_thirty_days(db_session, monkeypatch, external_on):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    await _seed(db_session, EAN, {"name": "舊名", "description": ""}, age_days=29)

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.cached is True and result.external["name"] == "舊名"
    assert seen == []


async def test_stale_positive_cache_is_served_when_provider_is_down(
    db_session, monkeypatch, external_on
):
    mock_http(monkeypatch, lambda req: httpx.Response(503))
    await _seed(db_session, EAN, {"name": "舊名", "description": ""}, age_days=45)

    result = await barcode_service.lookup_external(db_session, EAN)

    assert result.status == "ok"
    assert result.cached is True
    assert result.external["name"] == "舊名"


# ── 家中紀錄與權限（route） ────────────────────────────────────────────────


async def _household(client, owner_headers, member_username: str) -> uuid.UUID:
    group = (await client.post("/api/groups", headers=owner_headers, json={"name": "Family"})).json()["id"]
    response = await client.post(
        f"/api/groups/{group}/members",
        headers=owner_headers,
        json={"username": member_username, "role": "editor"},
    )
    assert response.status_code == 201, response.text
    return uuid.UUID(group)


async def test_own_deleted_item_becomes_history_suggestion_without_external_call(
    client, db_session, monkeypatch, external_on
):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    headers, user_id = await _auth(client, "p57hist")
    category = Category(owner_id=user_id, name="乳製品")
    db_session.add(category)
    await db_session.flush()
    db_session.add(
        Item(
            owner_id=user_id,
            name="瑞穗鮮乳",
            description="冷藏",
            barcode=EAN,
            unit="瓶",
            pack_size=2,
            category_id=category.id,
            notes="私人備註",
            is_deleted=True,
        )
    )
    await db_session.commit()

    body = (await client.get(f"/api/barcodes/{EAN}", headers=headers)).json()

    assert body["local_matches"] == []
    assert body["external"] is None
    assert body["external_status"] == "skipped"
    assert body["history"] == {
        "name": "瑞穗鮮乳",
        "description": "冷藏",
        "unit": "瓶",
        "pack_size": 2,
        "category_id": category.id,
        "merged_into": None,
    }
    assert "私人備註" not in str(body)
    assert seen == []


async def test_history_works_while_external_lookup_is_disabled(client, db_session, monkeypatch):
    seen = mock_http(monkeypatch, lambda req: off_hit())
    headers, user_id = await _auth(client, "p57histoff")
    db_session.add(Item(owner_id=user_id, name="醬油", barcode=EAN, unit="瓶", is_deleted=True))
    await db_session.commit()

    body = (await client.get(f"/api/barcodes/{EAN}", headers=headers)).json()

    assert body["history"]["name"] == "醬油"
    assert body["external_status"] == "skipped"
    assert seen == []


async def test_other_users_deleted_items_are_not_history(client, db_session, monkeypatch, external_on):
    seen = mock_http(monkeypatch, lambda req: httpx.Response(200, json={"status": 0}))
    owner, owner_id = await _auth(client, "p57owner")
    stranger, _ = await _auth(client, "p57stranger")
    member, _ = await _auth(client, "p57member")
    group = await _household(client, owner, "p57member")
    db_session.add(
        Item(owner_id=owner_id, household_id=group, name="祕密零食", barcode=EAN, is_deleted=True)
    )
    await db_session.commit()

    for headers in (stranger, member):
        body = (await client.get(f"/api/barcodes/{EAN}", headers=headers)).json()
        assert body["history"] is None
        assert body["external_status"] == "not_found"
        assert "祕密零食" not in str(body)
    assert len(seen) == 1  # 第二人吃到負快取


async def test_merged_barcode_points_to_visible_target_for_household_only(
    client, db_session, monkeypatch, external_on
):
    seen = mock_http(monkeypatch, lambda req: httpx.Response(200, json={"status": 0}))
    owner, owner_id = await _auth(client, "p57mowner")
    member, _ = await _auth(client, "p57mmember")
    stranger, _ = await _auth(client, "p57mstranger")
    group = await _household(client, owner, "p57mmember")
    category = Category(owner_id=owner_id, name="調味料")
    db_session.add(category)
    await db_session.flush()
    target = Item(
        owner_id=owner_id, household_id=group, name="醬油", unit="瓶", pack_size=1,
        category_id=category.id, barcode=None,
    )
    db_session.add(target)
    await db_session.flush()
    db_session.add(
        Item(
            owner_id=owner_id, household_id=group, name="金蘭醬油 590ml", barcode=EAN,
            unit="瓶", quantity=0, is_deleted=True, merged_into_id=target.id,
        )
    )
    await db_session.commit()

    as_owner = (await client.get(f"/api/barcodes/{EAN}", headers=owner)).json()
    as_member = (await client.get(f"/api/barcodes/{EAN}", headers=member)).json()
    as_stranger = (await client.get(f"/api/barcodes/{EAN}", headers=stranger)).json()

    assert as_owner["history"]["name"] == "醬油"
    assert as_owner["history"]["unit"] == "瓶"
    assert as_owner["history"]["merged_into"] == {"id": str(target.id), "name": "醬油"}
    assert as_owner["history"]["category_id"] == category.id

    assert as_member["history"]["merged_into"] == {"id": str(target.id), "name": "醬油"}
    assert as_member["history"]["category_id"] is None  # 別人的分類 id 不外流

    assert as_stranger["history"] is None
    assert "醬油" not in str(as_stranger)
    assert len(seen) == 1  # 只有看不到的人才會走到外查


async def test_name_matches_use_names_and_aliases_of_visible_items_only(
    client, db_session, monkeypatch, external_on
):
    mock_http(monkeypatch, lambda req: off_hit(product_name="瑞穗鮮乳"))
    headers, user_id = await _auth(client, "p57alias")
    other, other_id = await _auth(client, "p57aliasother")
    mine = Item(owner_id=user_id, name="鮮奶", quantity=2)
    theirs = Item(owner_id=other_id, name="瑞穗鮮乳", quantity=9)
    db_session.add_all([mine, theirs])
    await db_session.flush()
    db_session.add(ItemAlias(item_id=mine.id, name="瑞穗鮮乳", name_key=name_key("瑞穗鮮乳")))
    await db_session.commit()

    body = (await client.get(f"/api/barcodes/{EAN}", headers=headers)).json()

    assert body["external_status"] == "ok"
    assert body["external"]["name"] == "瑞穗鮮乳"
    assert body["external"]["source_url"] == f"https://world.openfoodfacts.org/product/{EAN}"
    assert [match["id"] for match in body["name_matches"]] == [str(mine.id)]
    assert body["name_matches"][0]["name"] == "鮮奶"


async def test_name_match_treats_like_wildcards_literally(client, db_session, monkeypatch, external_on):
    mock_http(monkeypatch, lambda req: off_hit(product_name="%"))
    headers, user_id = await _auth(client, "p57like")
    db_session.add(Item(owner_id=user_id, name="任何東西"))
    await db_session.commit()

    body = (await client.get(f"/api/barcodes/{EAN}", headers=headers)).json()

    assert body["external"]["name"] == "%"
    assert body["name_matches"] == []


async def test_route_reports_rate_limited_and_keeps_serving(client, monkeypatch, external_on):
    mock_http(monkeypatch, lambda req: off_hit())
    headers, _ = await _auth(client, "p57limit")

    statuses = []
    for n in range(barcode_guard.USER_PER_MINUTE + 1):
        response = await client.get(f"/api/barcodes/{ean(n)}", headers=headers)
        assert response.status_code == 200
        statuses.append(response.json()["external_status"])

    assert statuses == ["ok"] * barcode_guard.USER_PER_MINUTE + ["rate_limited"]
