"""全站錯誤處理：不合法的輸入一律回 4xx，不變成 500。

- 資料庫拒收的輸入值回 422。schema 已為數量、金額、主鍵加上範圍；這裡是最後一道
  防線，涵蓋路徑參數、過長字串、超出範圍的日期等沒有逐欄位列舉到的輸入。
- 存檔時引用的資料（位置、分類、物品）剛好被別人刪掉或還原取代：回 409，請使用者重新整理。
- 請求驗證錯誤（422）的內容一定能序列化：把照片等二進位內容送到只收 JSON 的端點時，
  FastAPI 預設的處理器會在回報錯誤時嘗試把位元組當 UTF-8 解碼而丟出 500。
"""
from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import DataError as SADataError

logger = logging.getLogger(__name__)

#: 穩定代碼：前端以此顯示「輸入值超出可接受範圍」。
VALUE_OUT_OF_RANGE = "value_out_of_range"
#: 穩定代碼：引用的資料在存檔途中被別人改掉了。
DATA_CHANGED = "data_changed"


def _chain(exc: BaseException | None):
    seen: set[int] = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        yield exc
        exc = exc.__cause__ or exc.__context__


def is_input_data_error(exc: DBAPIError) -> bool:
    """資料庫（或驅動程式）因輸入值本身不合法而拒絕：SQLSTATE class 22。"""
    if isinstance(exc, SADataError):
        return True
    for inner in _chain(exc.orig):
        state = getattr(inner, "sqlstate", None) or getattr(inner, "pgcode", None)
        if isinstance(state, str) and state.startswith("22"):
            return True
        # asyncpg 在送出前就拒絕（例如 value out of int32 range），沒有 SQLSTATE。
        module = type(inner).__module__ or ""
        if module.startswith("asyncpg") and type(inner).__name__ == "DataError":
            return True
    return False


def is_missing_reference_error(exc: DBAPIError) -> bool:
    """外鍵指向的資料已經不存在：SQLSTATE 23503（SQLite 沒有代碼，只能看訊息）。"""
    for inner in _chain(exc.orig):
        state = getattr(inner, "sqlstate", None) or getattr(inner, "pgcode", None)
        if state == "23503" or str(inner) == "FOREIGN KEY constraint failed":
            return True
    return False


async def _database_error(request: Request, exc: DBAPIError) -> JSONResponse:
    if is_missing_reference_error(exc):
        # 保留完整堆疊：正常情況只會在同時編輯時發生，常出現就代表程式漏了檢查。
        logger.warning(
            "reference vanished while saving", exc_info=exc,
            extra={"method": request.method, "path": request.url.path},
        )
        return JSONResponse(status_code=409, content={"detail": {"code": DATA_CHANGED}})
    if not is_input_data_error(exc):
        raise exc
    logger.warning(
        "rejected out-of-range input", extra={"method": request.method, "path": request.url.path},
    )
    return JSONResponse(status_code=422, content={"detail": {"code": VALUE_OUT_OF_RANGE}})


def _safe(value):
    """驗證錯誤裡的 input／ctx 可能是位元組、上傳檔或例外物件：換成可序列化的描述。"""
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (bytes, bytearray)):
        return f"<{len(value)} bytes>"
    if isinstance(value, dict):
        return {str(key): _safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_safe(item) for item in value]
    if isinstance(value, BaseException):
        return str(value)
    try:
        return jsonable_encoder(value)
    except Exception:  # noqa: BLE001 — 任何無法序列化的物件只回型別名稱
        return f"<{type(value).__name__}>"


async def _validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": _safe(exc.errors())})


def install(app: FastAPI) -> None:
    app.add_exception_handler(DBAPIError, _database_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
