"""電子發票 QR 匯入端點（Phase 56）：預覽、匯入、去重與既有收據流程的接續。

條碼資料皆依規格書組出（見 `tests/einvoice_fixtures.py`），非真實發票。
"""
from __future__ import annotations

from uuid import uuid4

from sqlalchemy import select

from app.models.ai_draft import AiDraftItem
from app.models.ai_receipt_review import AiReceiptReview
from tests.einvoice_fixtures import SPEC_LEFT_UTF8, SPEC_RIGHT, left
from tests.test_ai_receipt_reviews import login

SPEC = [SPEC_LEFT_UTF8, SPEC_RIGHT]


async def _import(client, headers, codes=None, **extra):
    return await client.post(
        "/api/einvoice/import", headers=headers, json={"codes": codes or SPEC, **extra}
    )


async def _parse(client, headers, codes=None):
    return await client.post(
        "/api/einvoice/parse", headers=headers, json={"codes": codes or SPEC}
    )


# --- 預覽 ----------------------------------------------------------------------


async def test_parse_returns_preview_without_writing(client, db_session):
    headers, _ = await login(client, "ei_preview")

    response = await _parse(client, headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["invoice_number"] == "AB11223344"
    assert body["invoice_date"] == "2013-05-23"
    assert body["seller_tax_id"] == "01234567"
    assert body["buyer_tax_id"] is None
    assert body["currency"] == "TWD"
    assert float(body["total"]) == 340
    assert float(body["sales_amount"]) == 324
    assert float(body["item_total"]) == 340
    assert body["balance_status"] == "balanced"
    assert [(i["name"], float(i["quantity"]), float(i["unit_price"])) for i in body["items"]] == [
        ("乾電池", 1, 105),
        ("口罩", 1, 210),
        ("牛奶", 1, 25),
    ]
    assert body["importable_count"] == 3
    assert (body["recorded_count"], body["total_count"]) == (3, 3)
    assert body["has_right"] is True
    assert body["needs_right"] is False and body["truncated"] is False
    assert body["duplicate_receipt_id"] is None
    assert (await db_session.execute(select(AiDraftItem))).first() is None


async def test_parse_left_only_asks_for_right_code(client):
    headers, _ = await login(client, "ei_left_only")

    body = (await _parse(client, headers, [SPEC_LEFT_UTF8])).json()

    assert body["needs_right"] is True and body["truncated"] is True
    assert [i["name"] for i in body["items"]] == ["乾電池"]
    assert body["balance_status"] == "discrepancy"


async def test_parse_rejects_unrecognised_codes(client):
    headers, _ = await login(client, "ei_invalid")

    only_right = await _parse(client, headers, [SPEC_RIGHT])
    garbage = await _parse(client, headers, ["4710085200016"])

    assert only_right.status_code == 422
    assert only_right.json()["detail"] == "einvoice_left_required"
    assert garbage.status_code == 422
    assert garbage.json()["detail"] == "einvoice_invalid"


async def test_request_validation(client):
    headers, _ = await login(client, "ei_validation")

    for body in (
        {"codes": []},
        {"codes": ["a", "b", "c"]},
        {"codes": [""]},
        {"codes": ["x" * 4097]},
        {"codes": SPEC, "extra": 1},
    ):
        assert (
            await client.post("/api/einvoice/parse", headers=headers, json=body)
        ).status_code == 422
    assert (await _import(client, headers, merchant="店" * 101)).status_code == 422


async def test_requires_authentication(client):
    for path in ("parse", "import"):
        response = await client.post(f"/api/einvoice/{path}", json={"codes": SPEC})
        assert response.status_code == 401


async def test_viewer_forbidden(client):
    owner, _ = await login(client, "ei_owner")
    viewer, _ = await login(client, "ei_viewer")
    group = (await client.post("/api/groups", headers=owner, json={"name": "家"})).json()
    await client.post(
        f"/api/groups/{group['id']}/members",
        headers=owner,
        json={"username": "ei_viewer", "role": "viewer"},
    )

    for path in ("parse", "import"):
        response = await client.post(
            f"/api/einvoice/{path}", headers=viewer, json={"codes": SPEC}
        )
        assert response.status_code == 403


# --- 匯入 ----------------------------------------------------------------------


async def test_import_creates_ready_receipt_drafts(client):
    headers, _ = await login(client, "ei_import")

    response = await _import(client, headers, merchant="  巷口超市 ")

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["truncated"] is False
    drafts = body["created"]
    assert [d["payload"]["ai"]["name"] for d in drafts] == ["乾電池", "口罩", "牛奶"]
    for index, draft in enumerate(drafts):
        assert draft["source"] == "receipt"
        assert draft["status"] == "ready"
        assert draft["image_id"] is None
        assert draft["receipt_id"] == body["receipt_id"]
        assert draft["payload"]["receipt_item"]["index"] == index
    snapshot = drafts[0]["payload"]["receipt"]
    assert snapshot["origin"] == "einvoice"
    assert snapshot["invoice_number"] == "AB11223344"
    assert snapshot["seller_tax_id"] == "01234567"
    assert snapshot["merchant"] == "巷口超市"
    assert snapshot["purchased_at"] == "2013-05-23"
    assert snapshot["currency"] == "TWD"
    assert float(snapshot["total"]) == 340
    assert snapshot["balance_status"] == "balanced"
    assert float(snapshot["discrepancy"]) == 0
    assert drafts[1]["payload"]["receipt_item"] == {
        "index": 1,
        "quantity": 1,
        "unit_price": "210.00",
        "subtotal": "210.00",
    }


async def test_imported_invoice_uses_existing_receipt_flow(client):
    """整張收據、草稿佇列、人工核對、接受入庫皆沿用 Phase 33／48 的端點。"""
    headers, _ = await login(client, "ei_flow")
    created = (await _import(client, headers)).json()
    rid = created["receipt_id"]

    receipt = (await client.get(f"/api/ai/receipts/{rid}", headers=headers)).json()
    assert [line["name"] for line in receipt["lines"]] == ["乾電池", "口罩", "牛奶"]
    assert receipt["snapshot"]["invoice_number"] == "AB11223344"
    assert receipt["image_id"] is None

    queue = (await client.get("/api/ai/drafts", headers=headers)).json()
    assert {d["receipt_id"] for d in queue["items"]} == {rid}
    assert queue["counts"]["ready"] == 3

    review = await client.put(
        f"/api/ai/receipts/{rid}/review", headers=headers, json={"note": "已對過紙本"}
    )
    assert review.status_code == 200

    draft = created["created"][0]
    accepted = await client.post(
        f"/api/ai/drafts/{draft['id']}/accept",
        headers=headers,
        json={"name": "乾電池", "quantity": 1, "cost": "105.00"},
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["item"]["name"] == "乾電池"
    assert accepted.json()["draft"]["status"] == "accepted"

    # 收據草稿不走 AI 辨識
    process = await client.post(
        f"/api/ai/drafts/{created['created'][1]['id']}/process", headers=headers
    )
    assert process.status_code == 409


async def test_imported_line_can_back_a_shopping_purchase(client):
    """採買的「收據品項」沿用同一批草稿，購買紀錄連回這張發票。"""
    headers, _ = await login(client, "ei_shopping")
    created = (await _import(client, headers)).json()
    draft = created["created"][2]
    item = (
        await client.post("/api/items", headers=headers, json={"name": "牛奶", "quantity": 0})
    ).json()
    entry = (
        await client.post(
            "/api/shopping",
            headers=headers,
            json={"item_id": item["id"], "request_id": str(uuid4()), "quantity": 1},
        )
    ).json()

    purchase = await client.post(
        f"/api/shopping/{entry['id']}/actions",
        headers=headers,
        json={
            "action": "purchase",
            "version": entry["version"],
            "request_id": str(uuid4()),
            "quantity": 1,
            "receipt_draft_id": draft["id"],
        },
    )

    assert purchase.status_code == 200, purchase.text
    events = (
        await client.get(f"/api/shopping/{entry['id']}/events", headers=headers)
    ).json()
    assert events[0]["receipt_id"] == created["receipt_id"]


async def test_import_twice_is_rejected(client, db_session):
    headers, _ = await login(client, "ei_duplicate")
    first = (await _import(client, headers)).json()

    again = await _import(client, headers)
    left_only = await _import(client, headers, [SPEC_LEFT_UTF8])
    preview = (await _parse(client, headers)).json()

    assert again.status_code == 409
    assert again.json()["detail"] == "einvoice_duplicate"
    assert left_only.status_code == 409  # 只掃左方條碼也認得是同一張
    assert preview["duplicate_receipt_id"] == first["receipt_id"]
    rows = (await db_session.execute(select(AiDraftItem))).scalars().all()
    assert len(rows) == 3


async def test_accepted_invoice_is_still_a_duplicate(client):
    headers, _ = await login(client, "ei_dup_accepted")
    created = (await _import(client, headers)).json()
    for draft in created["created"]:
        response = await client.post(
            f"/api/ai/drafts/{draft['id']}/accept",
            headers=headers,
            json={"name": draft["payload"]["ai"]["name"], "quantity": 1},
        )
        assert response.status_code == 200

    assert (await _import(client, headers)).status_code == 409


async def test_same_number_on_another_date_is_a_different_invoice(client):
    """字軌號碼會跨年度重複使用：去重鍵含開立日期。"""
    headers, _ = await login(client, "ei_other_date")
    first = await _import(client, headers, [left("鮮乳:1:62", total=62, roc_date="1131018")])
    second = await _import(client, headers, [left("鮮乳:1:62", total=62, roc_date="1151018")])

    assert first.status_code == second.status_code == 201
    assert first.json()["receipt_id"] != second.json()["receipt_id"]


async def test_each_user_imports_independently(client):
    one, _ = await login(client, "ei_user_one")
    two, _ = await login(client, "ei_user_two")

    first = await _import(client, one)
    second = await _import(client, two)

    assert first.status_code == second.status_code == 201
    assert first.json()["receipt_id"] != second.json()["receipt_id"]
    assert (
        await client.get(f"/api/ai/receipts/{first.json()['receipt_id']}", headers=two)
    ).status_code == 404


async def test_reimport_after_discarding_everything(client, db_session):
    """全部丟棄＝放棄上次匯入：可重新匯入，且不殘留舊列與舊核對。"""
    headers, owner = await login(client, "ei_reimport")
    first = (await _import(client, headers, [SPEC_LEFT_UTF8])).json()
    rid = first["receipt_id"]
    await client.put(f"/api/ai/receipts/{rid}/review", headers=headers, json={"note": "x"})
    discard = await client.post(
        "/api/ai/drafts/discard",
        headers=headers,
        json={"ids": [d["id"] for d in first["created"]]},
    )
    assert discard.status_code == 200 and discard.json()["discarded"] == 1
    assert (await _parse(client, headers)).json()["duplicate_receipt_id"] is None

    second = await _import(client, headers)

    assert second.status_code == 201, second.text
    assert second.json()["receipt_id"] == rid
    receipt = (await client.get(f"/api/ai/receipts/{rid}", headers=headers)).json()
    assert [line["name"] for line in receipt["lines"]] == ["乾電池", "口罩", "牛奶"]
    assert {line["status"] for line in receipt["lines"]} == {"ready"}
    assert receipt["review"] is None
    assert (await db_session.execute(select(AiReceiptReview))).first() is None


async def test_partially_discarded_invoice_stays_a_duplicate(client):
    headers, _ = await login(client, "ei_partial_discard")
    created = (await _import(client, headers)).json()
    await client.post(
        "/api/ai/drafts/discard", headers=headers, json={"ids": [created["created"][0]["id"]]}
    )

    assert (await _import(client, headers)).status_code == 409


async def test_left_only_import_is_marked_truncated(client):
    headers, _ = await login(client, "ei_truncated")

    body = (await _import(client, headers, [SPEC_LEFT_UTF8])).json()

    assert body["truncated"] is True
    assert len(body["created"]) == 1
    snapshot = body["created"][0]["payload"]["receipt"]
    assert snapshot["truncated"] is True
    assert snapshot["balance_status"] == "discrepancy"
    assert float(snapshot["discrepancy"]) == 235  # 340 − 105


async def test_discount_line_becomes_receipt_discount(client):
    headers, _ = await login(client, "ei_discount")
    code = left("鮮乳:2:62:折扣:1:-24", recorded=2, total_count=2, total=100)

    preview = (await _parse(client, headers, [code, "**"])).json()
    body = (await _import(client, headers, [code, "**"])).json()

    assert [i["importable"] for i in preview["items"]] == [True, False]
    assert preview["importable_count"] == 1
    assert float(preview["discount"]) == 24
    assert preview["balance_status"] == "balanced"
    assert [d["payload"]["ai"]["name"] for d in body["created"]] == ["鮮乳"]
    snapshot = body["created"][0]["payload"]["receipt"]
    assert float(snapshot["discount"]) == 24
    assert float(snapshot["item_total"]) == 124
    assert float(snapshot["calculated_total"]) == 100
    assert snapshot["balance_status"] == "balanced"


async def test_fractional_quantity_is_stocked_as_one_unit(client):
    headers, _ = await login(client, "ei_fraction")
    code = left("高麗菜:0.356:100", total=36)

    body = (await _import(client, headers, [code, "**"])).json()

    assert body["created"][0]["payload"]["receipt_item"] == {
        "index": 0,
        "quantity": 1,
        "unit_price": "35.60",
        "subtotal": "35.60",
    }


async def test_tax_exclusive_lines_add_tax(client):
    """B2B：品項為未稅價、合計等於銷售額 → 差額記為稅額。"""
    headers, _ = await login(client, "ei_tax")
    code = left("影印紙:10:95", sales=950, total=998, buyer="12345675", random="    ")

    body = (await _import(client, headers, [code, "**"])).json()

    snapshot = body["created"][0]["payload"]["receipt"]
    assert float(snapshot["subtotal"]) == 950
    assert float(snapshot["tax"]) == 48
    assert snapshot["balance_status"] == "balanced"


async def test_invoice_without_stockable_items(client, db_session):
    headers, _ = await login(client, "ei_no_items")
    only_header = left("", recorded=0, total_count=4)
    only_discount = left("折扣:1:-10")

    for code in (only_header, only_discount):
        response = await _import(client, headers, [code, "**"])
        assert response.status_code == 422
        assert response.json()["detail"] == "einvoice_no_items"
    assert (await db_session.execute(select(AiDraftItem))).first() is None


async def test_import_caps_lines_like_ai_receipts(client):
    from app.services.ai_service import MAX_RECEIPT_ITEMS

    headers, _ = await login(client, "ei_cap")
    count = MAX_RECEIPT_ITEMS + 5
    items = ":".join(f"品{n}:1:1" for n in range(count))
    code = left(items, recorded=count, total_count=count, total=count)

    body = (await _import(client, headers, [code, "**"])).json()

    assert len(body["created"]) == MAX_RECEIPT_ITEMS
    assert body["truncated"] is True


async def test_import_works_without_ai_key(client, monkeypatch):
    """不經 AI：未設金鑰、不扣配額也能匯入。"""
    from app.config import get_settings

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    get_settings.cache_clear()
    headers, _ = await login(client, "ei_no_ai")

    assert (await _import(client, headers)).status_code == 201
    get_settings.cache_clear()
