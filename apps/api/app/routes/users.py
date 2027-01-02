from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.cookies import set_refresh_cookie
from app.auth.dependencies import get_current_user, get_session_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.api_token import ApiTokenCreate, ApiTokenCreated, ApiTokenRead
from app.schemas.preferences import PreferencesRead, PreferencesUpdate
from app.schemas.user import (
    PasswordChange,
    PasswordChangeResponse,
    UserProfileUpdate,
    UserPublic,
)
from app.services import (
    api_tokens_service,
    audit_service,
    password_recovery_service,
    preferences_service,
    profile_service,
    reauth_service,
    visibility_service,
    welcome_service,
)
from app.services.auth_service import AuthService

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/users", tags=["users"])
_bearer = HTTPBearer(auto_error=False)


@router.get("/me", response_model=UserPublic)
async def get_me(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> UserPublic:
    user_id = user.id
    try:
        await welcome_service.touch(session, user_id)
    except SQLAlchemyError:
        logger.warning("last-use recording failed", exc_info=True)
        await session.rollback()
        user = await session.get(User, user_id)
        if user is None:
            raise HTTPException(status_code=401, detail="user not found")
    return await visibility_service.user_public(session, user)


@router.patch("/me", response_model=UserPublic)
async def update_me(
    body: UserProfileUpdate,
    request: Request,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_db),
) -> UserPublic:
    # Email 是密碼重設信的收件處，等同登入方式：API 權杖（PAT）不能改，
    # 否則外流的 PAT 可以改信箱、走忘記密碼，把帳號整個接管。
    previous_email = user.email
    changes_email = body.email is not None and body.email != previous_email
    if changes_email:
        if credentials is not None and credentials.credentials.startswith("ims_pat_"):
            raise HTTPException(status_code=403, detail="session required")
        await reauth_service.require_password(
            session, user, body.current_password, ip=reauth_service.client_ip(request),
        )
    updated = await profile_service.update_profile(session, user, body)
    if changes_email:
        await audit_service.log(
            session, user_id=updated.id, action="user.email_changed",
            resource_type="user", resource_id=str(updated.id),
        )
        # 寄到舊信箱：不是本人改的話，這是唯一會知道的機會。
        background.add_task(password_recovery_service.send_email_changed, previous_email)
    return await visibility_service.user_public(session, updated)


@router.post("/me/change-password", response_model=PasswordChangeResponse)
async def change_password(
    body: PasswordChange,
    request: Request,
    response: Response,
    user: User = Depends(get_session_user),
    session: AsyncSession = Depends(get_db),
) -> PasswordChangeResponse:
    await reauth_service.require_password(
        session, user, body.current_password, ip=reauth_service.client_ip(request),
    )
    await profile_service.change_password(session, user, body)
    # 版本已遞增：重新簽發目前裝置的 token，避免改完密碼自己也被登出。
    service = AuthService(session)
    set_refresh_cookie(response, service.issue_refresh_token(user))
    return PasswordChangeResponse(access_token=service.issue_access_token(user))


@router.get("/me/preferences", response_model=PreferencesRead)
async def get_my_preferences(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> PreferencesRead:
    return await preferences_service.get_preferences(session, user_id=user.id)


@router.put("/me/preferences", response_model=PreferencesRead)
async def update_my_preferences(
    update: PreferencesUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> PreferencesRead:
    return await preferences_service.update_preferences(
        session, user_id=user.id, update=update
    )


@router.get("/me/tokens", response_model=list[ApiTokenRead])
async def list_my_tokens(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> list[ApiTokenRead]:
    return await api_tokens_service.list_tokens(session, user.id)


@router.post("/me/tokens", response_model=ApiTokenCreated, status_code=status.HTTP_201_CREATED)
async def create_my_token(
    body: ApiTokenCreate,
    request: Request,
    user: User = Depends(get_session_user),
    session: AsyncSession = Depends(get_db),
) -> ApiTokenCreated:
    if body.access == "full":
        await reauth_service.require_password(
            session, user, body.current_password, ip=reauth_service.client_ip(request),
        )
    return await api_tokens_service.create_token(session, user.id, body)


@router.delete(
    "/me/tokens/{token_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def delete_my_token(
    token_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    await api_tokens_service.delete_token(session, user.id, token_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
