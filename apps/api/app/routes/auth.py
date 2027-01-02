from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, HTTPException, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.cookies import clear_refresh_cookie, set_refresh_cookie
from app.auth.dependencies import get_current_user
from app.auth.jwt import TokenError, decode_token, token_version
from app.config import get_settings
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import (
    AccessTokenResponse,
    BootstrapAdminStatus,
    LoginRequest,
    PasswordRecoveryRequest,
    PasswordResetRequest,
    RegisterRequest,
    TokenResponse,
)
from app.schemas.user import UserPublic
from app.services import (
    audit_service,
    invite_service,
    login_throttle_service,
    notifications_service,
    password_recovery_service,
    visibility_service,
)
from app.services.auth_service import (
    AuthService,
    EmailAlreadyExists,
    InvalidCredentials,
    UsernameAlreadyExists,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    """取得來源 IP；uvicorn 的 proxy headers 會把 nginx 後方的真實 IP 放進 client。"""
    return request.client.host if request.client else "unknown"


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> TokenResponse:
    # Phase 54：invite 模式下需要有效邀請；資料庫還沒有任何帳號時例外（bootstrap），
    # 而且那第一個帳號直接成為管理員，才有人能建立邀請。
    settings = get_settings()
    ip = _client_ip(request)
    invite_key = login_throttle_service.source_key("invite", ip)
    # 先上鎖再看「有沒有帳號」：空資料庫上的並發註冊只有一個能成為第一個帳號。
    await invite_service.lock_registration(session)
    requires_invite = await invite_service.registration_requires_invite(session)
    bootstrap = settings.registration_mode == "invite" and not requires_invite
    invite = None
    if body.invite_token is not None or requires_invite:
        throttle = await login_throttle_service.check(session, source=invite_key, ip=ip)
        if throttle.blocked:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="too many attempts",
                headers={"Retry-After": str(throttle.retry_after_seconds)},
            )
        if body.invite_token is None:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="invite_required")
        found = await invite_service.find_usable(session, body.invite_token)
        if found is None:
            await login_throttle_service.record_failure(session, source=invite_key, ip=ip)
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="invite_invalid")
        try:
            # 不 commit：與建立帳號同一個交易，註冊失敗時次數會一起 rollback。
            invite = await invite_service.claim(session, found.id)
        except invite_service.InviteInvalid:
            await session.rollback()
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="invite_invalid") from None

    service = AuthService(session)
    try:
        user = await service.register(
            email=body.email, username=body.username, password=body.password
        )
    except EmailAlreadyExists:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="email already registered")
    except UsernameAlreadyExists:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="username already taken")
    if bootstrap:
        user.is_admin = True
        await session.commit()
        await session.refresh(user)
        await audit_service.log(
            session,
            user_id=user.id,
            action="auth.bootstrap_admin",
            resource_type="user",
            resource_id=str(user.id),
        )
    if invite is not None:
        await invite_service.after_registration(session, invite, user, method="password")

    await notifications_service.emit(
        session,
        user_id=user.id,
        type="system.welcome",
        title="帳號已建立",
        body="可以從首頁新增第一件物品。",
        link="/dashboard",
    )
    access = service.issue_access_token(user)
    refresh = service.issue_refresh_token(user)
    set_refresh_cookie(response, refresh)
    return TokenResponse(
        access_token=access, user=await visibility_service.user_public(session, user)
    )


@router.post(
    "/login",
    response_model=TokenResponse,
    responses={429: {"description": "Too many login attempts"}},
)
async def login(
    request: Request,
    payload: LoginRequest,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> TokenResponse:
    ip = _client_ip(request)
    status = await login_throttle_service.check(
        session, username=payload.username, ip=ip
    )
    if status.blocked:
        # 不執行密碼驗證；對未知帳號與既有帳號使用同一個回應。
        raise HTTPException(
            status_code=429,
            detail="too many login attempts",
            headers={"Retry-After": str(status.retry_after_seconds)},
        )

    service = AuthService(session)
    try:
        user = await service.authenticate(username=payload.username, password=payload.password)
    except InvalidCredentials:
        await login_throttle_service.record_failure(
            session, username=payload.username, ip=ip
        )
        # 只記「既有帳號」的失敗（陌生帳號不寫，避免匿名灌寫／列舉訊號）；
        # 同一帳號在時間窗內只記一筆（見 audit_service.log_login_failure）。
        existing = await service.get_user_by_username(payload.username)
        if existing is not None:
            await audit_service.log_login_failure(
                session, user_id=existing.id, username=existing.username
            )
        raise HTTPException(status_code=401, detail="invalid credentials")
    await login_throttle_service.reset_account(
        session, username=payload.username
    )
    access = service.issue_access_token(user)
    refresh = service.issue_refresh_token(user)
    set_refresh_cookie(response, refresh)
    await audit_service.log(
        session,
        user_id=user.id,
        action="auth.login",
        resource_type="user",
        resource_id=str(user.id),
    )
    return TokenResponse(
        access_token=access, user=await visibility_service.user_public(session, user)
    )


@router.post(
    "/forgot-password",
    status_code=202,
    response_class=Response,
    responses={503: {"description": "Password recovery unavailable"}},
)
async def forgot_password(
    payload: PasswordRecoveryRequest,
    background: BackgroundTasks,
    session: AsyncSession = Depends(get_db),
) -> Response:
    url = password_recovery_service.recovery_url()
    if url is None:
        raise HTTPException(status_code=503, detail="password recovery unavailable")
    token = await password_recovery_service.issue_token(session, payload.email)
    background.add_task(password_recovery_service.send_reset_link, payload.email, url, token)
    return Response(status_code=202)


@router.post(
    "/reset-password",
    status_code=204,
    response_class=Response,
    responses={400: {"description": "Invalid or expired password recovery token"}},
)
async def reset_password(
    payload: PasswordResetRequest,
    background: BackgroundTasks,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> Response:
    result = await password_recovery_service.reset_password(session, payload.token, payload.password)
    if result is None:
        raise HTTPException(status_code=400, detail="invalid or expired password recovery token")
    user_id, email, username = result
    await login_throttle_service.reset_account(session, username=username)
    await audit_service.log(
        session, user_id=user_id, action="auth.password_reset", resource_type="user", resource_id=str(user_id)
    )
    background.add_task(password_recovery_service.send_reset_confirmation, email)
    clear_refresh_cookie(response)
    response.status_code = 204
    return response


@router.post("/refresh", response_model=AccessTokenResponse)
async def refresh(
    response: Response,
    refresh_token: str | None = Cookie(default=None),
    session: AsyncSession = Depends(get_db),
) -> AccessTokenResponse:
    if refresh_token is None:
        raise HTTPException(status_code=401, detail="missing refresh cookie")
    try:
        payload = decode_token(refresh_token, expected_type="refresh")
        version = token_version(payload)
    except TokenError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    from uuid import UUID

    service = AuthService(session)
    user = await service.get_user_by_id(UUID(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="user not found")
    # Phase 44：撤銷後（改密碼／登出所有裝置）舊 refresh token 不能再換新 token。
    if version != user.token_version:
        raise HTTPException(status_code=401, detail="token revoked")
    access = service.issue_access_token(user)
    new_refresh = service.issue_refresh_token(user)
    set_refresh_cookie(response, new_refresh)
    return AccessTokenResponse(access_token=access)


@router.post("/logout", status_code=204)
async def logout(response: Response) -> Response:
    clear_refresh_cookie(response)
    response.status_code = 204
    return response


@router.post("/logout-all", status_code=204)
async def logout_all(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """登出所有裝置：遞增 session 版本，所有既有 access／refresh token 失效。

    PAT（`ims_pat_`）不受影響，需另行在權杖管理刪除（Phase 44 D8）。
    """
    await AuthService(session).revoke_all_sessions(current_user)
    clear_refresh_cookie(response)
    # 主寫入已 commit，才寫稽核（audit_service.log 為 fail-soft）。
    await audit_service.log(
        session,
        user_id=current_user.id,
        action="auth.logout_all",
        resource_type="user",
        resource_id=str(current_user.id),
    )
    response.status_code = 204
    return response


@router.get("/me", response_model=UserPublic)
async def me(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> UserPublic:
    return await visibility_service.user_public(session, current_user)


@router.get("/bootstrap-admin", response_model=BootstrapAdminStatus)
async def bootstrap_admin_status(
    _current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> BootstrapAdminStatus:
    """站台是否還沒有任何管理員（舊資料庫或開放註冊模式）。

    設定頁只在 `available` 為真時顯示「成為管理員」；第一個帳號自動成為管理員的站台永遠是 False。
    """
    from app.services import profile_service
    return BootstrapAdminStatus(available=await profile_service.count_admins(session) == 0)


@router.post("/bootstrap-admin", response_model=UserPublic)
async def bootstrap_admin(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> UserPublic:
    from app.services import profile_service
    promoted = await profile_service.bootstrap_admin_if_none(session, current_user)
    return await visibility_service.user_public(session, promoted)
