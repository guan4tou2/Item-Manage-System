"""從截圖或照片讀出上面所有的條碼與 QR Code。"""
from __future__ import annotations

import logging

import zxingcpp
from PIL import Image

from app.schemas.voucher import MAX_CODES, VoucherCode

logger = logging.getLogger(__name__)

_Z = zxingcpp.BarcodeFormat
#: 讀取的格式 → 網頁重新產生時用的格式。沒列出的（補充碼、底片碼…）不讀，避免把花紋誤認成條碼。
#: Code 39 只用標準格式讀：擴充格式會把手機條碼載具 `/ABC1234` 解成 `!BC1234`，
#: 而標準格式讀到的字重新畫出來，線條與原本的完全相同。
#: UPC-E 讀到的是展開後的 13 碼，用 EAN-13 畫，收銀機讀到的商品碼相同。
_FORMATS = {
    _Z.Code128: "code128", _Z.Code39Std: "code39", _Z.Code39: "code39",
    _Z.Code93: "code93", _Z.Codabar: "rationalizedCodabar",
    _Z.EAN13: "ean13", _Z.ISBN: "ean13", _Z.EAN8: "ean8", _Z.UPCA: "upca", _Z.UPCE: "ean13",
    _Z.ITF: "interleaved2of5", _Z.ITF14: "interleaved2of5",
    _Z.QRCode: "qrcode", _Z.QRCodeModel1: "qrcode", _Z.QRCodeModel2: "qrcode",
    _Z.DataMatrix: "datamatrix", _Z.PDF417: "pdf417", _Z.Aztec: "azteccode", _Z.AztecCode: "azteccode",
}
_READ = [
    _Z.Code128, _Z.Code39Std, _Z.Code93, _Z.Codabar, _Z.EAN13, _Z.EAN8, _Z.UPCA, _Z.UPCE, _Z.ITF,
    _Z.QRCode, _Z.DataMatrix, _Z.PDF417, _Z.Aztec,
]
#: 交錯 25 碼沒有檢查碼，短的多半是把線條看成條碼
_MIN_ITF_LENGTH = 6
_MAX_EDGE = 4000
#: 與上傳接受的格式相同。上傳時只看瀏覽器標示的類型，這裡看實際內容，不讓其他格式的解碼器處理陌生檔案
_PICTURES = ("JPEG", "PNG", "WEBP", "GIF")
#: 比這小的圖放大再試一次：聊天軟體傳來的截圖常被縮小
_ENLARGE_BELOW = 1600


def _read(picture: Image.Image) -> list[zxingcpp.Barcode]:
    found = [code for code in zxingcpp.read_barcodes(picture, formats=_READ) if code.format in _FORMATS and code.text.strip()]
    return [c for c in found if _FORMATS[c.format] != "interleaved2of5" or len(c.text) >= _MIN_ITF_LENGTH]


def read_codes(path: str) -> list[VoucherCode]:
    """由上而下列出讀到的條碼；讀不到或檔案有問題時是空的（原圖仍然可以用）。"""
    try:
        with Image.open(path, formats=_PICTURES) as source:
            source.seek(0)
            picture = source.convert("L")
        picture.thumbnail((_MAX_EDGE, _MAX_EDGE))
        found = _read(picture)
        if not found and max(picture.size) < _ENLARGE_BELOW:
            found = _read(picture.resize((picture.width * 2, picture.height * 2), Image.Resampling.LANCZOS))
    except Exception:  # noqa: BLE001 — 壞掉或過大的圖片不該讓「新增票券」失敗
        logger.info("讀不出票券圖片", exc_info=True)
        return []
    found.sort(key=lambda code: (code.position.top_left.y, code.position.top_left.x))
    codes: dict[str, VoucherCode] = {}
    for code in found:
        text = code.text.strip()
        if len(text) <= 1000:
            codes.setdefault(text, VoucherCode(value=text, format=_FORMATS[code.format]))
    return list(codes.values())[:MAX_CODES]
