"""改動登入方式之前，再確認一次是本人：輸入目前的密碼。

已登入的裝置被別人拿到時，光憑登入狀態不能換掉信箱、綁上別的帳號或建立權杖，
否則改密碼、登出所有裝置之後，對方仍然進得來。
"""
from __future__ import annotations

from fastapi import HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.auth.password import has_usable_password, verify_password
from app.models.user import User
from app.services import login_throttle_service


def client_ip(request: Request) -> str:
    """來源 IP；uvicorn 的 proxy headers 會把 nginx 後方的真實 IP 放進 client。"""
    return request.client.host if request.client else "unknown"


async def require_password(session: AsyncSession, user: User, password: str | None, *, ip: str) -> None:
    """密碼不對就拋 422；猜太多次與登入共用同一個節流（429）。

    只用外部帳號登入、沒有密碼的人沒有東西可以確認，直接放行。
    """
    password_hash, username = user.password_hash, user.username
    if not has_usable_password(password_hash):
        return
    if not password:
        raise HTTPException(status_code=422, detail="current_password required")
    status = await login_throttle_service.check(session, username=username, ip=ip)
    if status.blocked:
        raise HTTPException(
            status_code=429, detail="too many login attempts",
            headers={"Retry-After": str(status.retry_after_seconds)},
        )
    if not await run_in_threadpool(verify_password, password, password_hash):
        await login_throttle_service.record_failure(session, username=username, ip=ip)
        raise HTTPException(status_code=422, detail="current_password incorrect")
