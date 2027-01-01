"""全站錯誤處理：資料庫拒收的輸入值回 422，不變成 500。

schema 已為數量、金額、主鍵加上範圍；這裡是最後一道防線，涵蓋路徑參數、
過長字串、超出範圍的日期等沒有逐欄位列舉到的輸入。
"""
from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import DataError as SADataError

logger = logging.getLogger(__name__)

#: 穩定代碼：前端以此顯示「輸入值超出可接受範圍」。
VALUE_OUT_OF_RANGE = "value_out_of_range"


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


async def _database_error(request: Request, exc: DBAPIError) -> JSONResponse:
    if not is_input_data_error(exc):
        raise exc
    logger.warning(
        "rejected out-of-range input", extra={"method": request.method, "path": request.url.path},
    )
    return JSONResponse(status_code=422, content={"detail": {"code": VALUE_OUT_OF_RANGE}})


def install(app: FastAPI) -> None:
    app.add_exception_handler(DBAPIError, _database_error)
