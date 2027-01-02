"""AI 助理連接端點（MCP over Streamable HTTP）。

只接受 AI 助理專用的權杖（`ims_ai_…`，在「設定 → AI 助理」建立）。登入階段與個人存取權杖都不能用，
這些權杖也不能用在其他 API。
"""
from __future__ import annotations

import time
from collections import deque
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant.server import McpResponse, can_write
from app.db.session import get_db
from app.services import api_tokens_service

router = APIRouter(tags=["assistant"])
_bearer = HTTPBearer(auto_error=False)

#: 每個權杖每分鐘最多幾個請求：擋住失控的自動化，一般對話遠低於此
MAX_PER_MINUTE = 120
_recent: dict[UUID, deque[float]] = {}


def _throttle(token_id: UUID) -> None:
    """以單一程序的記憶體計數；重新啟動就歸零。"""
    now = time.monotonic()
    for key in [key for key, calls in _recent.items() if calls[-1] <= now - 60]:
        del _recent[key]
    calls = _recent.setdefault(token_id, deque())
    while calls and calls[0] <= now - 60:
        calls.popleft()
    if len(calls) >= MAX_PER_MINUTE:
        raise HTTPException(429, "too_many_requests", headers={"Retry-After": "60"})
    calls.append(now)


@router.api_route("/api/assistant/mcp", methods=["GET", "POST", "DELETE"], include_in_schema=False)
async def mcp_endpoint(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_db),
) -> Response:
    found = await api_tokens_service.resolve_assistant_token(
        session, credentials.credentials if credentials else "",
    )
    if found is None:
        raise HTTPException(401, "invalid_assistant_token", headers={"WWW-Authenticate": "Bearer"})
    user, token = found
    _throttle(token.id)
    return McpResponse(
        session, user, token_id=token.id, can_write=await can_write(session, user.id, token.access),
    )
