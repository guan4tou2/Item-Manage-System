from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.jwt import TokenError, decode_token, token_version
from app.db.session import get_db
from app.models.user import User
from app.services.auth_service import AuthService

_bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_db),
) -> User:
    if credentials is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="missing bearer token")

    token = credentials.credentials

    # Personal Access Token path
    if token.startswith("ims_pat_"):
        from app.services.api_tokens_service import resolve_user_by_token
        user = await resolve_user_by_token(session, token)
        if user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid token")
        return user

    # JWT path
    try:
        payload = decode_token(token, expected_type="access")
        version = token_version(payload)
    except TokenError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    service = AuthService(session)
    user = await service.get_user_by_id(UUID(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="user not found")
    # Phase 44：改密碼／登出所有裝置後版本遞增，舊 token 一律失效。
    if version != user.token_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="token revoked")
    return user


async def get_session_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_db),
) -> User:
    """帳號安全設定專用：只接受登入 session，不接受 API 權杖（PAT）。

    否則一把外流的 PAT 就能替自己加上別的登入方式、再建一把權杖，或一直猜密碼。
    """
    if credentials is not None and credentials.credentials.startswith("ims_pat_"):
        raise HTTPException(status_code=403, detail="session required")
    return await get_current_user(request, credentials, session)


async def get_current_admin(user: User = Depends(get_current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="admin only")
    return user
