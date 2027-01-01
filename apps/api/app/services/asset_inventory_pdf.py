"""Phase 58：財產清冊 PDF（A4、封面摘要＋逐項清單、頁碼）。

- 字型與 CJK 斷行沿用 Phase 41 標籤 PDF（`label_pdf_service` 內附的 Noto Sans TC）
- 金額沿用 `report_render.money`
- 版面為固定列高 → 總頁數可預先算出，不需二次排版
- 照片先縮成小張 JPEG 再嵌入；讀不到、格式不符或過大的檔案一律略過，不中斷匯出
- 影像處理只用 `PIL.Image`／`ImageOps`（不使用 `PIL.ImageMath`）
"""
from __future__ import annotations

import io
import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from PIL import Image, ImageOps
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from app.services.asset_inventory_service import (
    Inventory,
    InventoryRow,
    generated_label,
    value_text,
    warranty_status,
)
from app.services.label_pdf_service import FONT_NAME, _ensure_font, _wrap_text
from app.services.report_render import money

# --- 上限 -------------------------------------------------------------------

#: 每份 PDF 最多嵌入的照片數；超過的列只列文字
MAX_PHOTOS = 300
#: 縮圖邊長（px）；以 22 mm 列印約 185 dpi
THUMB_PX = 160
#: 原圖像素上限，超過視為不可讀（避免解壓縮炸彈佔用記憶體）
MAX_SOURCE_PIXELS = 40_000_000
#: 縮圖階段的總時間預算（秒）；用完後其餘照片略過
THUMB_TIME_BUDGET = 20.0
#: 同時產製的 PDF 數；名額用完時立刻回 503，不在 threadpool 裡排隊——
#: 排隊會佔住執行緒，幾十個並發匯出就能拖住密碼雜湊等其他 threadpool 工作。
MAX_CONCURRENT_RENDERS = 2
_ALLOWED_FORMATS = ("JPEG", "PNG", "WEBP", "GIF")

_render_slots = threading.BoundedSemaphore(MAX_CONCURRENT_RENDERS)


class RenderBusyError(RuntimeError):
    """同時產製數已滿且等候逾時。"""


# --- 版面 -------------------------------------------------------------------

PAGE_W, PAGE_H = A4
MARGIN_X = 15 * mm
MARGIN_TOP = 15 * mm
FOOTER_Y = 9 * mm
CONTENT_W = PAGE_W - 2 * MARGIN_X
HEADER_H = 9 * mm
ROW_H = 30 * mm
ROWS_PER_PAGE = 8
THUMB = 22 * mm
TEXT_X = MARGIN_X + THUMB + 4 * mm
VALUE_W = 36 * mm
TEXT_W = CONTENT_W - THUMB - 4 * mm - VALUE_W - 3 * mm

_CONTROL = re.compile(r"[\x00-\x1f\x7f]+")

TEXT: dict[str, dict[str, str]] = {
    "zh-TW": {
        "title": "財產清冊",
        "subtitle": "家庭物品與資產明細（保險理賠／搬家備查）",
        "owner": "製表人",
        "households": "家庭群組",
        "generated": "產製時間",
        "timezone": "（Asia/Taipei）",
        "scope": "範圍",
        "scopeMine": "僅本人擁有的物品",
        "scopeVisible": "本人物品與家庭共享物品",
        "filters": "篩選條件",
        "filterNone": "無",
        "filterLocation": "位置「{value}」及其下層",
        "filterCategory": "分類「{value}」",
        "filterMinValue": "估計價值至少 {value}",
        "filterAsset": "僅含已建立資產檔案的物品",
        "itemCount": "物品件數",
        "items": "{count} 件",
        "totalValue": "估計價值合計",
        "currencyNote": "幣別 {currency}",
        "unpriced": "另有 {count} 件未定價，未計入合計。",
        "hidden": "另有 {count} 件共享物品的成本未公開，未計入合計。",
        "truncated": "符合條件共 {total} 件；本清冊列出估計價值最高的 {listed} 件（小計 {value}）。請縮小篩選條件分批匯出其餘物品。",
        "photosOmitted": "照片上限 {limit} 張，另有 {count} 件未附照片。",
        "photosSkipped": "{count} 張照片無法讀取，已略過。",
        "method": "估計價值為登錄成本乘以數量；啟用批次的物品依未耗盡批次的單價加總。金額為購入成本，未計折舊。",
        "disclaimer": "本清冊依使用者自行登錄的資料產生，序號、購買憑證與保固以原始文件為準。",
        "privacy": "共享物品的資產檔案僅限擁有者檢視，本清冊不列出他人物品的型號、序號與購買資訊。",
        "empty": "沒有符合條件的物品。",
        "listTitle": "物品明細",
        "page": "第 {page} 頁／共 {pages} 頁",
        "category": "分類",
        "location": "位置",
        "quantity": "數量",
        "model": "品牌／型號",
        "serial": "序號",
        "purchase": "購買",
        "store": "商店",
        "warranty": "保固",
        "until": "至 {date}",
        "value": "估計價值",
        "itemOwner": "擁有者",
        "noAsset": "尚未建立資產檔案",
        "assetPrivate": "資產檔案僅限擁有者檢視",
        "noPhoto": "無照片",
        "none": "未指定",
    },
    "en": {
        "title": "Property inventory",
        "subtitle": "Household items and asset details for insurance claims or moving",
        "owner": "Prepared by",
        "households": "Households",
        "generated": "Generated",
        "timezone": " (Asia/Taipei)",
        "scope": "Scope",
        "scopeMine": "Items I own",
        "scopeVisible": "My items and items shared with my household",
        "filters": "Filters",
        "filterNone": "None",
        "filterLocation": "Location \"{value}\" and below",
        "filterCategory": "Category \"{value}\"",
        "filterMinValue": "Estimated value at least {value}",
        "filterAsset": "Only items with an asset file",
        "itemCount": "Items",
        "items": "{count}",
        "totalValue": "Total estimated value",
        "currencyNote": "Currency {currency}",
        "unpriced": "{count} more items have no cost recorded and are not in the total.",
        "hidden": "{count} shared items keep their cost private and are not in the total.",
        "truncated": "{total} items match; this inventory lists the {listed} with the highest estimated value (subtotal {value}). Narrow the filters to export the rest.",
        "photosOmitted": "Photo limit is {limit}; {count} more items are listed without a photo.",
        "photosSkipped": "{count} photos could not be read and were skipped.",
        "method": "Estimated value is recorded cost times quantity; batch-tracked items sum the unit cost of remaining batches. Amounts are purchase cost, without depreciation.",
        "disclaimer": "Generated from data entered by the user. Original documents prevail for serial numbers, receipts and warranties.",
        "privacy": "Asset files of shared items are visible to their owner only, so model, serial and purchase details of other people's items are not listed.",
        "empty": "No items match these filters.",
        "listTitle": "Items",
        "page": "Page {page} of {pages}",
        "category": "Category",
        "location": "Location",
        "quantity": "Qty",
        "model": "Brand / model",
        "serial": "Serial",
        "purchase": "Purchased",
        "store": "Store",
        "warranty": "Warranty",
        "until": "until {date}",
        "value": "Estimated value",
        "itemOwner": "Owner",
        "noAsset": "No asset file yet",
        "assetPrivate": "Asset file visible to its owner only",
        "noPhoto": "No photo",
        "none": "Not set",
    },
}


@dataclass(slots=True)
class RenderStats:
    pages: int = 0
    photos_embedded: int = 0
    photos_skipped: int = 0
    photos_omitted: int = 0


def page_count(row_count: int) -> int:
    return 1 + (row_count + ROWS_PER_PAGE - 1) // ROWS_PER_PAGE


def make_thumbnail(path: str, *, media_root: Path, max_bytes: int) -> bytes | None:
    """把原圖縮成小張 JPEG；任何讀取／解碼問題都回 None（由呼叫端略過）。"""
    try:
        source = Path(path).resolve()
        if not source.is_relative_to(media_root) or not source.is_file():
            return None
        if source.stat().st_size > max_bytes:
            return None
        with Image.open(source, formats=_ALLOWED_FORMATS) as image:
            if image.width * image.height > MAX_SOURCE_PIXELS:
                return None
            # JPEG 可在解碼階段直接降採樣，避免把整張原圖載入記憶體
            image.draft("RGB", (THUMB_PX * 2, THUMB_PX * 2))
            image = ImageOps.exif_transpose(image)
            image.thumbnail((THUMB_PX, THUMB_PX))
            if image.mode in ("RGBA", "LA", "P"):
                rgba = image.convert("RGBA")
                flat = Image.new("RGB", rgba.size, (255, 255, 255))
                flat.paste(rgba, mask=rgba.getchannel("A"))
                image = flat
            elif image.mode != "RGB":
                image = image.convert("RGB")
            out = io.BytesIO()
            image.save(out, format="JPEG", quality=72, optimize=True)
            return out.getvalue()
    except Exception:  # noqa: BLE001 - 壞圖、截斷檔、解壓縮炸彈一律略過
        return None


def _thumbnails(
    rows: list[InventoryRow], stats: RenderStats, *, media_root: Path, max_bytes: int
) -> dict[int, bytes]:
    out: dict[int, bytes] = {}
    deadline = time.monotonic() + THUMB_TIME_BUDGET
    attempted = 0
    for index, row in enumerate(rows):
        if not row.image_path:
            continue
        if attempted >= MAX_PHOTOS:
            stats.photos_omitted += 1
            continue
        attempted += 1
        if time.monotonic() > deadline:
            stats.photos_skipped += 1
            continue
        thumb = make_thumbnail(row.image_path, media_root=media_root, max_bytes=max_bytes)
        if thumb is None:
            stats.photos_skipped += 1
        else:
            out[index] = thumb
            stats.photos_embedded += 1
    return out


def _clean(text: str) -> str:
    return _CONTROL.sub(" ", text).strip()


def _fit(text: str, size: float, max_width: float) -> str:
    lines = _wrap_text(_clean(text), font=FONT_NAME, size=size, max_width=max_width, max_lines=1)
    return lines[0] if lines else ""


def _text(c: canvas.Canvas, x: float, y: float, text: str, size: float, *,
          max_width: float, gray: float = 0.0) -> None:
    c.setFillGray(gray)
    c.setFont(FONT_NAME, size)
    c.drawString(x, y, _fit(text, size, max_width))


def _text_right(c: canvas.Canvas, right: float, y: float, text: str, size: float, *,
                max_width: float, gray: float = 0.0) -> None:
    c.setFillGray(gray)
    c.setFont(FONT_NAME, size)
    c.drawRightString(right, y, _fit(text, size, max_width))


def _paragraph(c: canvas.Canvas, x: float, y: float, text: str, size: float, *,
               max_width: float, gray: float = 0.0, max_lines: int = 4) -> float:
    """畫多行文字，回傳下一行的 y。"""
    c.setFillGray(gray)
    c.setFont(FONT_NAME, size)
    leading = size * 1.5
    for line in _wrap_text(_clean(text), font=FONT_NAME, size=size,
                           max_width=max_width, max_lines=max_lines):
        c.drawString(x, y, line)
        y -= leading
    return y


def _footer(c: canvas.Canvas, inventory: Inventory, t: dict[str, str], page: int, pages: int) -> None:
    c.setStrokeGray(0.8)
    c.setLineWidth(0.4)
    c.line(MARGIN_X, FOOTER_Y + 4 * mm, PAGE_W - MARGIN_X, FOOTER_Y + 4 * mm)
    left = f"{t['title']}　{inventory.owner}　{generated_label(inventory)}"
    _text(c, MARGIN_X, FOOTER_Y, left, 8, max_width=CONTENT_W - 45 * mm, gray=0.4)
    _text_right(c, PAGE_W - MARGIN_X, FOOTER_Y, t["page"].format(page=page, pages=pages), 8,
                max_width=42 * mm, gray=0.4)


def _filter_lines(inventory: Inventory, t: dict[str, str]) -> list[str]:
    filters = inventory.filters
    lines: list[str] = []
    if filters.location_id is not None:
        lines.append(t["filterLocation"].format(value=inventory.location_label or f"#{filters.location_id}"))
    if filters.category_id is not None:
        lines.append(t["filterCategory"].format(value=inventory.category_label or f"#{filters.category_id}"))
    if filters.min_value is not None and filters.min_value > 0:
        lines.append(t["filterMinValue"].format(
            value=money(str(filters.min_value), inventory.currency, inventory.language)))
    if filters.with_asset_file:
        lines.append(t["filterAsset"])
    return lines or [t["filterNone"]]


def _cover(c: canvas.Canvas, inventory: Inventory, t: dict[str, str], stats: RenderStats) -> None:
    language = inventory.language
    y = PAGE_H - MARGIN_TOP - 14 * mm
    _text(c, MARGIN_X, y, t["title"], 26, max_width=CONTENT_W)
    y -= 9 * mm
    _text(c, MARGIN_X, y, t["subtitle"], 10.5, max_width=CONTENT_W, gray=0.35)
    y -= 6 * mm
    c.setStrokeGray(0.2)
    c.setLineWidth(0.8)
    c.line(MARGIN_X, y, PAGE_W - MARGIN_X, y)
    y -= 11 * mm

    label_w = 36 * mm
    value_x = MARGIN_X + label_w
    value_w = CONTENT_W - label_w

    def field(label: str, values: list[str], *, size: float = 11) -> None:
        nonlocal y
        _text(c, MARGIN_X, y, label, 9.5, max_width=label_w - 2 * mm, gray=0.4)
        for value in values:
            y = _paragraph(c, value_x, y, value, size, max_width=value_w, max_lines=3)
        y -= 2.5 * mm

    field(t["owner"], [inventory.owner])
    if inventory.households:
        field(t["households"], ["、".join(inventory.households) if language == "zh-TW"
                                else ", ".join(inventory.households)])
    field(t["generated"], [generated_label(inventory) + t["timezone"]])
    field(t["scope"], [t["scopeVisible"] if inventory.filters.scope == "visible" else t["scopeMine"]])
    field(t["filters"], _filter_lines(inventory, t))

    y -= 3 * mm
    c.setStrokeGray(0.8)
    c.setLineWidth(0.4)
    c.line(MARGIN_X, y, PAGE_W - MARGIN_X, y)
    y -= 12 * mm

    half = CONTENT_W / 2
    _text(c, MARGIN_X, y, t["itemCount"], 9.5, max_width=half, gray=0.4)
    _text(c, MARGIN_X + half, y, t["totalValue"], 9.5, max_width=half, gray=0.4)
    y -= 9 * mm
    _text(c, MARGIN_X, y, t["items"].format(count=f"{inventory.item_count:,}"), 20, max_width=half - 4 * mm)
    _text(c, MARGIN_X + half, y,
          money(str(inventory.total_value), inventory.currency, language), 20, max_width=half)
    y -= 6 * mm
    _text(c, MARGIN_X + half, y, t["currencyNote"].format(currency=inventory.currency), 9,
          max_width=half, gray=0.4)
    y -= 11 * mm

    notes: list[str] = []
    if inventory.item_count == 0:
        notes.append(t["empty"])
    if inventory.truncated:
        notes.append(t["truncated"].format(
            total=f"{inventory.item_count:,}", listed=f"{len(inventory.rows):,}",
            value=money(str(inventory.listed_value), inventory.currency, language)))
    if inventory.unpriced_items:
        notes.append(t["unpriced"].format(count=inventory.unpriced_items))
    if inventory.hidden_value_items:
        notes.append(t["hidden"].format(count=inventory.hidden_value_items))
    if stats.photos_omitted:
        notes.append(t["photosOmitted"].format(limit=MAX_PHOTOS, count=stats.photos_omitted))
    if stats.photos_skipped:
        notes.append(t["photosSkipped"].format(count=stats.photos_skipped))
    for note in notes:
        y = _paragraph(c, MARGIN_X, y, note, 10, max_width=CONTENT_W) - 1.5 * mm

    fine = [t["method"], t["disclaimer"]]
    if inventory.filters.scope == "visible":
        fine.append(t["privacy"])
    y = 20 * mm + len(fine) * 12 * mm
    for note in fine:
        y = _paragraph(c, MARGIN_X, y, note, 8.5, max_width=CONTENT_W, gray=0.4, max_lines=3) - 1.5 * mm


def _join(parts: list[str]) -> str:
    return "　".join(part for part in parts if part)


def _row(c: canvas.Canvas, inventory: Inventory, t: dict[str, str], row: InventoryRow,
         top: float, thumb: bytes | None) -> None:
    language = inventory.language
    colon = "：" if language == "zh-TW" else ": "
    box_y = top - 3 * mm - THUMB

    if thumb is not None:
        c.drawImage(ImageReader(io.BytesIO(thumb)), MARGIN_X, box_y, width=THUMB, height=THUMB,
                    preserveAspectRatio=True, anchor="c")
    else:
        c.setStrokeGray(0.8)
        c.setLineWidth(0.4)
        c.rect(MARGIN_X, box_y, THUMB, THUMB, stroke=1, fill=0)
        c.setFillGray(0.55)
        c.setFont(FONT_NAME, 7.5)
        c.drawCentredString(MARGIN_X + THUMB / 2, box_y + THUMB / 2 - 2.5, t["noPhoto"])

    right = PAGE_W - MARGIN_X
    y = top - 7.2 * mm
    _text(c, TEXT_X, y, row.name, 11.5, max_width=TEXT_W)
    _text_right(c, right, y, value_text(row, inventory.currency, language), 11.5, max_width=VALUE_W)
    _text_right(c, right, y - 4.2 * mm, t["value"], 7.5, max_width=VALUE_W, gray=0.45)

    small = 8.8
    step = 4.7 * mm
    wide = TEXT_W + VALUE_W + 3 * mm

    y -= step + 0.6 * mm
    _text(c, TEXT_X, y, _join([
        f"{t['category']}{colon}{row.category or t['none']}",
        f"{t['location']}{colon}{row.location_path or t['none']}",
    ]), small, max_width=TEXT_W, gray=0.2)

    y -= step
    quantity = f"{t['quantity']}{colon}{row.quantity:,}" + (f" {row.unit}" if row.unit else "")
    model = " ".join(part for part in (row.brand, row.model) if part)
    _text(c, TEXT_X, y, _join([
        quantity,
        f"{t['model']}{colon}{model}" if model else "",
        f"{t['serial']}{colon}{row.serial}" if row.serial else "",
    ]), small, max_width=wide, gray=0.2)

    y -= step
    if not row.own:
        line = _join([f"{t['itemOwner']}{colon}{row.owner}", t["assetPrivate"]])
    elif not row.has_asset_file:
        line = t["noAsset"]
    else:
        line = _join([
            f"{t['purchase']}{colon}{row.bought.isoformat()}" if row.bought else "",
            money(str(row.purchase_total), inventory.currency, language)
            if row.purchase_total is not None else "",
            f"{t['store']}{colon}{row.store}" if row.store else "",
        ]) or f"{t['purchase']}{colon}{t['none']}"
    _text(c, TEXT_X, y, line, small, max_width=wide, gray=0.2 if row.own and row.has_asset_file else 0.45)

    y -= step
    status = warranty_status(row, inventory.today, language)
    if row.warranty_due is not None:
        until = t["until"].format(date=row.warranty_due.isoformat())
        status += f"（{until}）" if language == "zh-TW" else f" ({until})"
    _text(c, TEXT_X, y, f"{t['warranty']}{colon}{status}", small, max_width=wide, gray=0.2)

    c.setStrokeGray(0.85)
    c.setLineWidth(0.4)
    c.line(MARGIN_X, top - ROW_H, right, top - ROW_H)


def render(inventory: Inventory, out: BinaryIO, *, media_root: Path, max_image_bytes: int) -> RenderStats:
    """同步產製 PDF 並寫入 `out`（請在 threadpool 呼叫）。"""
    if not _render_slots.acquire(blocking=False):
        raise RenderBusyError("asset inventory renderer is busy")
    try:
        _ensure_font()
        t = TEXT[inventory.language]
        rows = inventory.rows
        stats = RenderStats(pages=page_count(len(rows)))
        thumbs = _thumbnails(rows, stats, media_root=media_root.resolve(), max_bytes=max_image_bytes)

        c = canvas.Canvas(out, pagesize=A4)
        c.setTitle(t["title"])
        c.setAuthor(inventory.owner)
        c.setCreator("Item-Manage-System")

        _cover(c, inventory, t, stats)
        _footer(c, inventory, t, 1, stats.pages)
        c.showPage()

        for start in range(0, len(rows), ROWS_PER_PAGE):
            page = 2 + start // ROWS_PER_PAGE
            head_y = PAGE_H - MARGIN_TOP - 4 * mm
            _text(c, MARGIN_X, head_y, t["listTitle"], 12, max_width=CONTENT_W / 2)
            last = min(start + ROWS_PER_PAGE, len(rows))
            _text_right(c, PAGE_W - MARGIN_X, head_y, f"{start + 1}–{last} / {len(rows):,}", 9,
                        max_width=CONTENT_W / 2, gray=0.4)
            c.setStrokeGray(0.2)
            c.setLineWidth(0.8)
            top = PAGE_H - MARGIN_TOP - HEADER_H
            c.line(MARGIN_X, top, PAGE_W - MARGIN_X, top)
            for offset, row in enumerate(rows[start:last]):
                _row(c, inventory, t, row, top - offset * ROW_H, thumbs.pop(start + offset, None))
            _footer(c, inventory, t, page, stats.pages)
            c.showPage()

        c.save()
        return stats
    finally:
        _render_slots.release()


