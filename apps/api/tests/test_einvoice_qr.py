"""電子發票二維條碼解析（Phase 56）。

測試資料皆依財政部規格書（1.9 版）組出，含規格書自身的三組範例；
沒有掃描任何真實發票。
"""
from __future__ import annotations

import io
import random
from datetime import date
from decimal import Decimal

import pytest

from app.services import einvoice_qr
from tests.einvoice_fixtures import (
    SPEC_HEADER,
    SPEC_LEFT_BASE64,
    SPEC_LEFT_BIG5,
    SPEC_LEFT_UTF8,
    SPEC_RIGHT,
    SPEC_RIGHT_BASE64,
    b64,
    header,
    left,
)


def _items(invoice):
    return [(i.name, i.quantity, i.unit_price) for i in invoice.items]


SPEC_ITEMS = [
    ("乾電池", Decimal("1"), Decimal("105")),
    ("口罩", Decimal("1"), Decimal("210")),
    ("牛奶", Decimal("1"), Decimal("25")),
]


# --- 規格書範例 ----------------------------------------------------------------


def test_spec_header_is_77_characters():
    assert len(SPEC_HEADER) == einvoice_qr.HEADER_LENGTH == 77


def test_spec_utf8_example_header_fields():
    invoice = einvoice_qr.parse([SPEC_LEFT_UTF8, SPEC_RIGHT]).invoice

    assert invoice.invoice_number == "AB11223344"
    assert invoice.roc_date == "1020523"
    assert invoice.invoice_date == date(2013, 5, 23)  # 民國 102 年 → 西元 2013
    assert invoice.random_code == "9999"
    assert invoice.sales_amount == Decimal(324)  # 0x00000144
    assert invoice.total_amount == Decimal(340)  # 0x00000154
    assert invoice.buyer_tax_id is None  # 00000000＝一般消費者
    assert invoice.seller_tax_id == "01234567"
    assert invoice.seller_area is None  # 十個 * ＝未使用
    assert (invoice.recorded_count, invoice.total_count) == (3, 3)
    assert invoice.encoding == "1"
    assert invoice.foreign is False
    assert invoice.warnings == ()


@pytest.mark.parametrize(
    "codes",
    [
        [SPEC_LEFT_UTF8, SPEC_RIGHT],
        [SPEC_RIGHT, SPEC_LEFT_UTF8],  # 掃描順序不拘
        [SPEC_LEFT_BIG5, SPEC_RIGHT],
        [SPEC_LEFT_BASE64, SPEC_RIGHT_BASE64],
    ],
)
def test_spec_examples_yield_three_items(codes):
    invoice = einvoice_qr.parse(codes).invoice

    assert _items(invoice) == SPEC_ITEMS
    assert invoice.has_right is True
    assert invoice.needs_right is False
    assert invoice.truncated is False
    assert sum(i.amount for i in invoice.items) == invoice.total_amount


def test_left_only_reports_missing_right_code():
    invoice = einvoice_qr.parse([SPEC_LEFT_UTF8]).invoice

    assert _items(invoice) == SPEC_ITEMS[:1]
    assert invoice.has_right is False
    assert invoice.needs_right is True
    assert invoice.truncated is True


def test_classify_sides():
    assert einvoice_qr.classify(SPEC_LEFT_UTF8) == "left"
    assert einvoice_qr.classify(SPEC_HEADER) == "left"  # 只有 77 碼亦為左方條碼
    assert einvoice_qr.classify(SPEC_RIGHT) == "right"
    assert einvoice_qr.classify("**") == "right"
    # 一維條碼（Code 39，19 碼）與一般商品條碼不是電子發票 QR
    assert einvoice_qr.classify("10404UZ176908720122") is None
    assert einvoice_qr.classify("4710085200016") is None


# --- 品目與編碼變體 -------------------------------------------------------------


def test_all_items_in_left_with_empty_right():
    code = left("鮮乳:2:62:衛生紙:1:199", recorded=2, total_count=2, total=323)

    alone = einvoice_qr.parse([code]).invoice
    both = einvoice_qr.parse([code, "**"]).invoice

    assert alone.needs_right is False and alone.truncated is False
    assert _items(alone) == _items(both) == [
        ("鮮乳", Decimal("2"), Decimal("62")),
        ("衛生紙", Decimal("1"), Decimal("199")),
    ]


def test_item_split_mid_field_across_codes():
    """右方條碼是左方的直接接續：欄位可能被切在中間。"""
    code = left("鮮乳:2:6", recorded=2, total_count=2)

    invoice = einvoice_qr.parse([code, "**2:衛生紙:1:199"]).invoice

    assert _items(invoice) == [
        ("鮮乳", Decimal("2"), Decimal("62")),
        ("衛生紙", Decimal("1"), Decimal("199")),
    ]


def test_redundant_separator_at_junction():
    code = left("鮮乳:2:62:", recorded=2, total_count=2)

    invoice = einvoice_qr.parse([code, "**:衛生紙:1:199"]).invoice

    assert [i.name for i in invoice.items] == ["鮮乳", "衛生紙"]


def test_supplementary_note_after_items():
    code = left("鮮乳:2:62:謝謝光臨:會員點數 12", recorded=1, total_count=1)

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert [i.name for i in invoice.items] == ["鮮乳"]
    assert invoice.note == "謝謝光臨:會員點數 12"


def test_merchant_recorded_fewer_items_than_invoice_has():
    """條碼容量不足：記載筆數 < 發票總筆數 → 掃完兩個條碼仍不完整。"""
    code = left("鮮乳:2:62", recorded=1, total_count=8)

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert invoice.needs_right is False
    assert invoice.truncated is True


def test_recorded_items_cut_short_even_with_right_code():
    code = left("鮮乳:2:62:衛生紙:1", recorded=3, total_count=3)

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert [i.name for i in invoice.items] == ["鮮乳"]
    assert invoice.note is None  # 殘缺的品目不是補充說明
    assert invoice.truncated is True
    assert "malformed_items" in invoice.warnings


def test_decimal_quantity_and_negative_price():
    code = left("高麗菜:0.356:100:折扣:1:-10", recorded=2, total_count=2)

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert _items(invoice) == [
        ("高麗菜", Decimal("0.356"), Decimal("100")),
        ("折扣", Decimal("1"), Decimal("-10")),
    ]
    assert invoice.items[0].amount == Decimal("35.600")


def test_name_containing_separator():
    code = left("茶:無糖:1:25:鮮乳:2:62", recorded=2, total_count=2)

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert [i.name for i in invoice.items] == ["茶:無糖", "鮮乳"]


def test_zero_recorded_count_parses_greedily():
    code = left("鮮乳:2:62:衛生紙:1:199", recorded=0, total_count=0)

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert [i.name for i in invoice.items] == ["鮮乳", "衛生紙"]


def test_big5_bytes_read_as_latin1_are_repaired():
    """掃描器把 Big5 位元組當 Latin-1 解出 → 可無損還原。"""
    mojibake = "乾電池:1:105:".encode("cp950").decode("latin-1")

    invoice = einvoice_qr.parse([left(mojibake, encoding="0"), "**"]).invoice

    assert [i.name for i in invoice.items] == ["乾電池"]
    assert invoice.warnings == ()


def test_utf8_bytes_read_as_latin1_are_repaired():
    mojibake = "乾電池:1:105".encode("utf-8").decode("latin-1")
    right = "**" + ":口罩:1:210".encode("utf-8").decode("latin-1")

    invoice = einvoice_qr.parse(
        [left(mojibake, recorded=2, total_count=2), right]
    ).invoice

    assert [i.name for i in invoice.items] == ["乾電池", "口罩"]


def test_replacement_characters_flag_uncertain_names():
    invoice = einvoice_qr.parse([left("\ufffd\ufffd:1:105"), "**"]).invoice

    assert len(invoice.items) == 1
    assert "name_encoding_uncertain" in invoice.warnings


def test_base64_joined_across_codes():
    """變體：整段品目先 Base64 再切成左右兩段。"""
    whole = b64("乾電池:1:105:口罩:1:210")
    code = left(whole[:10], recorded=2, total_count=2, encoding="2")

    invoice = einvoice_qr.parse([code, "**" + whole[10:]]).invoice

    assert [i.name for i in invoice.items] == ["乾電池", "口罩"]


def test_base64_per_name_field():
    """變體：只有品名欄位是 Base64，欄位間仍以冒號區隔。"""
    code = left(
        f"{b64('乾電池')}:1:105:{b64('口罩')}:1:210",
        recorded=2,
        total_count=2,
        encoding="2",
    )

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert _items(invoice) == SPEC_ITEMS[:2]


def test_base64_garbage_is_reported_not_raised():
    code = left("!!!not-base64!!!", encoding="2")

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert invoice.items == ()
    assert "base64_invalid" in invoice.warnings


# --- 固定欄位變體 ---------------------------------------------------------------


def test_b2b_invoice_blank_random_code_and_buyer():
    code = left(
        "影印紙:10:95",
        random="    ",
        buyer="12345675",
        sales=950,
        total=998,
    )

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert invoice.random_code is None
    assert invoice.buyer_tax_id == "12345675"
    assert invoice.sales_amount == Decimal(950)
    assert invoice.total_amount == Decimal(998)


def test_sales_amount_zero_means_tax_not_separated():
    invoice = einvoice_qr.parse([left("鮮乳:1:62", sales=0, total=62)]).invoice

    assert invoice.sales_amount is None
    assert invoice.total_amount == Decimal(62)


def test_merchant_area_is_kept_when_used():
    invoice = einvoice_qr.parse([left("鮮乳:1:62", area="STORE00123")]).invoice

    assert invoice.seller_area == "STORE00123"
    assert [i.name for i in invoice.items] == ["鮮乳"]


def test_foreign_ecommerce_amounts():
    """境外電商（參數 3）：規格書例 363.99 → 0000016B63。"""
    code = left(
        "0000000000:0000016B63:Cloud Storage:1:363.99",
        encoding="3",
        sales=0,
        total=0,
    )

    invoice = einvoice_qr.parse([code, "**"]).invoice

    assert invoice.foreign is True
    assert invoice.sales_amount is None
    assert invoice.total_amount == Decimal("363.99")
    assert _items(invoice) == [("Cloud Storage", Decimal("1"), Decimal("363.99"))]


def test_header_only_left_code():
    invoice = einvoice_qr.parse([header()]).invoice

    assert invoice.items == ()
    assert invoice.recorded_count is None
    assert "no_item_section" in invoice.warnings


def test_malformed_counts_still_parse_items():
    invoice = einvoice_qr.parse(
        [left("鮮乳:1:62", recorded="x", total_count="y"), "**"]
    ).invoice

    assert [i.name for i in invoice.items] == ["鮮乳"]
    assert "malformed_counts" in invoice.warnings


def test_unknown_encoding_is_flagged():
    invoice = einvoice_qr.parse([left("鮮乳:1:62", encoding="9"), "**"]).invoice

    assert [i.name for i in invoice.items] == ["鮮乳"]
    assert "unknown_encoding" in invoice.warnings


def test_bom_and_trailing_newline_are_tolerated():
    invoice = einvoice_qr.parse(["\ufeff" + SPEC_LEFT_UTF8 + "\r\n", SPEC_RIGHT]).invoice

    assert _items(invoice) == SPEC_ITEMS


# --- 畸形輸入：一律不丟例外 -----------------------------------------------------


@pytest.mark.parametrize(
    "codes, error",
    [
        ([], "invalid"),
        ([""], "invalid"),
        (["hello"], "invalid"),
        ([None], "invalid"),
        ([12345, b"AB"], "invalid"),
        (["https://example.com/items/1"], "invalid"),
        ([SPEC_HEADER[:76]], "invalid"),  # 少一碼
        ([SPEC_HEADER + "X"], "invalid"),  # 77 碼後不是分隔符號
        ([header(roc_date="1151345")], "invalid"),  # 13 月
        ([header(roc_date="1150230")], "invalid"),  # 2 月 30 日
        ([header(number="ab11223344")], "invalid"),  # 字軌須為大寫
        ([header().replace("00000154", "0000015G")], "invalid"),  # 非十六進位
        ([SPEC_LEFT_UTF8 + "x" * 5000], "invalid"),  # 超過長度上限
        ([SPEC_RIGHT], "left_required"),
        (["**", "**"], "left_required"),
    ],
)
def test_unrecognised_input(codes, error):
    outcome = einvoice_qr.parse(codes)

    assert outcome.invoice is None
    assert outcome.error == error


def test_second_left_code_is_ignored():
    other = left("其他:1:1", number="ZZ00000000")

    invoice = einvoice_qr.parse([SPEC_LEFT_UTF8, other]).invoice

    assert invoice.invoice_number == "AB11223344"


def test_item_count_is_capped():
    items = ":".join(f"品{n}:1:1" for n in range(500))

    invoice = einvoice_qr.parse([left(items[:3000], recorded=0, total_count=0)]).invoice

    assert len(invoice.items) <= einvoice_qr.MAX_ITEMS


def test_fuzzed_input_never_raises():
    rng = random.Random(56)
    alphabet = list(":*0123456789ABCDEFabcxyz+/= \n\ufffd乾電池") + [chr(0xE9), chr(0x3000)]
    seeds = [SPEC_LEFT_UTF8, SPEC_LEFT_BASE64, SPEC_RIGHT, SPEC_RIGHT_BASE64]
    for _ in range(3000):
        codes = []
        for _ in range(rng.randint(1, 2)):
            chars = list(rng.choice(seeds))
            for _ in range(rng.randint(0, 12)):
                position = rng.randrange(len(chars) + 1)
                action = rng.random()
                if action < 0.4 and chars:
                    chars[position % len(chars)] = rng.choice(alphabet)
                elif action < 0.7:
                    chars.insert(position, rng.choice(alphabet))
                elif chars:
                    del chars[position % len(chars)]
            codes.append("".join(chars)[: rng.randint(0, 200)])
        outcome = einvoice_qr.parse(codes)
        assert (outcome.invoice is None) != (outcome.error is None)
        einvoice_qr.classify(codes[0])


# --- 真實 QR 影像往返（仍非真實發票）--------------------------------------------


def _qr_png(text: str) -> bytes:
    import qrcode

    image = qrcode.make(text)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_spec_example_survives_qr_encode_and_decode(decode_qr):
    """把規格書範例印成 QR 再以 zxing-cpp 解碼，字串仍可解析。"""
    left_text = decode_qr(_qr_png(SPEC_LEFT_UTF8))
    right_text = decode_qr(_qr_png(SPEC_RIGHT))
    assert left_text is not None and right_text is not None

    invoice = einvoice_qr.parse([left_text, right_text]).invoice

    assert _items(invoice) == SPEC_ITEMS
