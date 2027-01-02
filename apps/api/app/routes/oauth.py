"""Phase 54：外部登入（LINE／Google）、登入方式管理與邀請檢查。"""
from __future__ import annotations

import hmac
import logging
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value
from starlette.concurrency import run_in_threadpool

from app.auth.cookies import set_refresh_cookie
from app.auth.dependencies import get_current_user
from app.auth.password import UNUSABLE_PASSWORD, has_usable_password, hash_password
from app.config import get_settings
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import TokenResponse
from app.schemas.invite import InviteCheckRequest, InviteCheckResponse
from app.schemas.oauth import (
    AuthOptions,
    IdentityRead,
    InitialPasswordRequest,
    LoginMethods,
    OAuthCompleteRequest,
    OAuthPending,
    OAuthStartRequest,
    OAuthStartResponse,
    ProviderName,
)
from app.schemas.user import PasswordChangeResponse
from app.services import (
    audit_service,
    invite_service,
    line_binding_service,
    login_throttle_service,
    notifications_service,
    oauth_providers,
    oauth_service,
    visibility_service,
)
from app.services.auth_service import AuthService
from app.services.oauth_providers import OAuthError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])
#: 登入方式管理掛在 /api/users/me 底下：前端對 /api/auth/* 的 401 不會自動換 token。
account_router = APIRouter(prefix="/api/users/me", tags=["users"])
_bearer = HTTPBearer(auto_error=False)


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _throttle_key(scope: str, ip: str) -> str:
    """節流的「帳號」鍵：未登入的流程沒有帳號可記，改以來源為單位（與使用者名稱不同命名空間）。"""
    return login_throttle_service.source_key(scope, ip)


async def _require_not_throttled(session: AsyncSession, scope: str, ip: str) -> None:
    throttle = await login_throttle_service.check(
        session, source=_throttle_key(scope, ip), ip=ip
    )
    if throttle.blocked:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="too many attempts",
            headers={"Retry-After": str(throttle.retry_after_seconds)},
        )


async def _session_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_db),
) -> User:
    # 登入方式屬於帳號安全設定：只接受登入 session，不接受 API 權杖（PAT），
    # 否則一把 PAT 就能替自己加上完整的登入方式。
    if credentials is not None and credentials.credentials.startswith("ims_pat_"):
        raise HTTPException(status_code=403, detail="session required")
    return await get_current_user(request, credentials, session)


async def _sync_line_link(session: AsyncSession, user_id: UUID, provider: str, subject: str) -> None:
    """LINE 登入成功後同步 LINE 通知連結；失敗不影響登入（fail-soft）。"""
    if provider != "line":
        return
    try:
        await line_binding_service.link_from_line_login(
            session, user_id=user_id, line_user_id=subject
        )
    except Exception:
        logger.exception("LINE 登入後同步通知連結失敗")
        await session.rollback()


def _provider_or_404(provider: str):
    enabled = oauth_providers.get_enabled(provider)
    if enabled is None:
        raise HTTPException(status_code=404, detail="provider not enabled")
    return enabled


# --- 公開資訊 --------------------------------------------------------------


@router.get("/options", response_model=AuthOptions)
async def auth_options(session: AsyncSession = Depends(get_db)) -> AuthOptions:
    """登入／註冊頁用：啟用的外部登入、註冊模式、現在註冊是否需要邀請。"""
    return AuthOptions(
        providers=oauth_providers.enabled_providers(),
        registration_mode=get_settings().registration_mode,
        invite_required=await invite_service.registration_requires_invite(session),
    )


@router.post("/invites/check", response_model=InviteCheckResponse)
async def check_invite(
    body: InviteCheckRequest,
    request: Request,
    session: AsyncSession = Depends(get_db),
) -> InviteCheckResponse:
    """註冊頁先確認邀請是否還能用（不消耗次數）。token 走 body，不進網址。"""
    ip = _client_ip(request)
    await _require_not_throttled(session, "invite", ip)
    invite = await invite_service.find_usable(session, body.token)
    if invite is None:
        await login_throttle_service.record_failure(
            session, source=_throttle_key("invite", ip), ip=ip
        )
        return InviteCheckResponse(valid=False)
    read = await invite_service.describe(session, invite)
    return InviteCheckResponse(valid=True, group_name=read.group_name, expires_at=read.expires_at)


# --- 授權碼流程 ------------------------------------------------------------


def _begin(
    response: Response, provider: str, flow: oauth_service.Flow
) -> OAuthStartResponse:
    config, client_id, _secret, redirect_uri = _provider_or_404(provider)
    oauth_service.set_flow_cookie(response, flow)
    response.headers["Cache-Control"] = "no-store"
    return OAuthStartResponse(
        authorization_url=oauth_providers.authorization_url(
            config,
            client_id=client_id,
            redirect_uri=redirect_uri,
            state=flow.state,
            nonce=flow.nonce,
            code_challenge=oauth_service.code_challenge(flow.code_verifier),
        )
    )


@router.post("/oauth/{provider}/start", response_model=OAuthStartResponse)
async def oauth_start(
    provider: str,
    body: OAuthStartRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> OAuthStartResponse:
    """登入（或以邀請註冊）：建立流程狀態 cookie 並回傳供應商的授權網址。

    前端拿到網址後以頂層導覽前往。用 POST＋JSON 而不是直接連結：邀請 token
    不會出現在網址或伺服器 log 裡，nginx 的 CSP `form-action 'self'` 也不受影響。
    """
    _provider_or_404(provider)
    ip = _client_ip(request)
    await _require_not_throttled(session, f"oauth:{provider}", ip)

    invite_id: UUID | None = None
    if body.invite_token:
        invite = await invite_service.find_usable(session, body.invite_token)
        if invite is None:
            await login_throttle_service.record_failure(
                session, source=_throttle_key("invite", ip), ip=ip
            )
            raise HTTPException(status_code=403, detail="invite_invalid")
        invite_id = invite.id
    flow = oauth_service.new_flow(
        provider, mode="login", next_path=body.next, invite_id=invite_id
    )
    return _begin(response, provider, flow)


@account_router.post("/identities/{provider}/link", response_model=OAuthStartResponse)
async def link_start(
    provider: str,
    response: Response,
    user: User = Depends(_session_user),
    session: AsyncSession = Depends(get_db),
) -> OAuthStartResponse:
    """已登入者連結外部帳號：流程 cookie 記住是誰、哪個 session 版本發起的。"""
    _provider_or_404(provider)
    identities = await oauth_service.list_identities(session, user.id)
    if any(row.provider == provider for row in identities):
        raise HTTPException(status_code=409, detail="already_linked")
    return _begin(response, provider, oauth_service.new_flow(provider, mode="link", user=user))


def _redirect(base: str, path: str) -> RedirectResponse:
    """導回網站（只會是 PUBLIC_WEB_URL 底下的固定頁面）並清掉流程 cookie。"""
    response = RedirectResponse(f"{base}{path}", status_code=status.HTTP_303_SEE_OTHER)
    oauth_service.clear_cookie(response, oauth_service.FLOW_COOKIE)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


def _failure(base: str, code: str, *, link: bool) -> RedirectResponse:
    page = "/settings/linked-accounts" if link else "/login"
    return _redirect(base, f"{page}?oauth_error={code}")


@router.get("/oauth/{provider}/callback", include_in_schema=False)
async def oauth_callback(
    provider: str,
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    session: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    """供應商導回的端點。結果一律以導向呈現；網址上只會有固定的錯誤代碼。"""
    config, client_id, client_secret, redirect_uri = _provider_or_404(provider)
    base = oauth_providers.public_base_url()
    assert base is not None  # get_enabled 已確認

    flow = oauth_service.decode_flow(request.cookies.get(oauth_service.FLOW_COOKIE))
    if (
        flow is None
        or flow.provider != provider
        or not state
        or not hmac.compare_digest(state.encode("utf-8"), flow.state.encode("utf-8"))
    ):
        # 沒有同一個瀏覽器發起的流程（或 state 不符）：不做任何外連。
        return _failure(base, "invalid_state", link=False)
    link = flow.mode == "link"
    if error is not None:
        return _failure(base, "cancelled" if error == "access_denied" else "provider_error", link=link)
    if not code:
        return _failure(base, "provider_error", link=link)

    ip = _client_ip(request)
    throttle_key = _throttle_key(f"oauth:{provider}", ip)
    throttle = await login_throttle_service.check(session, source=throttle_key, ip=ip)
    if throttle.blocked:
        return _failure(base, "throttled", link=link)

    async def rejected(reason: str) -> RedirectResponse:
        await login_throttle_service.record_failure(session, source=throttle_key, ip=ip)
        return _failure(base, reason, link=link)

    try:
        id_token = await oauth_providers.exchange_code(
            config,
            code=code,
            code_verifier=flow.code_verifier,
            client_id=client_id,
            client_secret=client_secret,
            redirect_uri=redirect_uri,
        )
        claims = await oauth_providers.verify_id_token(
            config, id_token, client_id=client_id, client_secret=client_secret, nonce=flow.nonce
        )
    except OAuthError:
        return await rejected("provider_error")

    if link:
        return await _finish_link(session, base, flow, claims)

    identity = await oauth_service.find_identity(session, provider, claims.subject)
    if identity is not None:
        user = await session.get(User, identity.user_id)
        if user is None or not user.is_active:
            return await rejected("account_inactive")
        await oauth_service.touch_login(session, identity, claims)
        await _sync_line_link(session, user.id, provider, claims.subject)
        await login_throttle_service.reset_account(session, source=throttle_key)
        service = AuthService(session)
        target = "/oauth/callback"
        if flow.next_path:
            target += f"?next={quote(flow.next_path, safe='')}"
        response = _redirect(base, target)
        # 與密碼登入完全相同的 session：refresh cookie＋token_version。
        # access token 由前端用這個 cookie 呼叫 /api/auth/refresh 取得，不經過網址。
        set_refresh_cookie(response, service.issue_refresh_token(user))
        await audit_service.log(
            session,
            user_id=user.id,
            action="auth.login",
            resource_type="user",
            resource_id=str(user.id),
            meta={"method": provider},
        )
        return response

    # 未連結的外部帳號：只有現在允許註冊時才進入「補資料」步驟。
    if flow.invite_id is not None:
        if await invite_service.get_usable_by_id(session, flow.invite_id) is None:
            return await rejected("invite_invalid")
    elif await invite_service.registration_requires_invite(session):
        return await rejected("not_linked")
    response = _redirect(base, "/signup/complete")
    oauth_service.set_pending_cookie(response, claims, flow.invite_id)
    return response


async def _finish_link(
    session: AsyncSession,
    base: str,
    flow: oauth_service.Flow,
    claims: oauth_providers.ProviderIdentity,
) -> RedirectResponse:
    user = await session.get(User, flow.user_id) if flow.user_id else None
    # 發起連結之後若已登出所有裝置／改密碼／被停用，這個流程就作廢。
    if user is None or not user.is_active or user.token_version != flow.token_version:
        return _failure(base, "session_expired", link=True)
    try:
        created = await oauth_service.link(session, user, claims)
    except oauth_service.IdentityInUse:
        return _failure(base, "identity_in_use", link=True)
    except oauth_service.ProviderAlreadyLinked:
        return _failure(base, "already_linked", link=True)
    await _sync_line_link(session, user.id, claims.provider, claims.subject)
    if created:
        await audit_service.log(
            session,
            user_id=user.id,
            action="oauth.linked",
            resource_type="user",
            resource_id=str(user.id),
            meta={"provider": claims.provider},
        )
    return _redirect(base, f"/settings/linked-accounts?linked={claims.provider}")


@router.get("/oauth/pending", response_model=OAuthPending)
async def oauth_pending(request: Request) -> OAuthPending:
    """「補資料」頁讀取剛驗證過、尚未建立帳號的外部身分（不含 subject）。"""
    pending = oauth_service.decode_pending(request.cookies.get(oauth_service.PENDING_COOKIE))
    if pending is None:
        raise HTTPException(status_code=404, detail="no pending sign-in")
    return OAuthPending(
        provider=pending.provider,
        display_name=pending.display_name,
        suggested_email=pending.email,
    )


@router.post(
    "/oauth/complete", response_model=TokenResponse, status_code=status.HTTP_201_CREATED
)
async def oauth_complete(
    body: OAuthCompleteRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> TokenResponse:
    """以外部身分建立帳號。邀請在這裡才消耗；回應與一般註冊相同。"""
    pending = oauth_service.decode_pending(request.cookies.get(oauth_service.PENDING_COOKIE))
    if pending is None:
        raise HTTPException(status_code=401, detail="no pending sign-in")
    if oauth_providers.get_enabled(pending.provider) is None:
        raise HTTPException(status_code=404, detail="provider not enabled")
    ip = _client_ip(request)
    await _require_not_throttled(session, f"oauth:{pending.provider}", ip)
    try:
        user, invite = await oauth_service.create_account(
            session, pending, email=body.email, username=body.username
        )
    except invite_service.InviteInvalid:
        raise HTTPException(status_code=403, detail="invite_invalid") from None
    except oauth_service.EmailTaken:
        raise HTTPException(status_code=409, detail="email already registered") from None
    except oauth_service.UsernameTaken:
        raise HTTPException(status_code=409, detail="username already taken") from None
    except oauth_service.IdentityInUse:
        raise HTTPException(status_code=409, detail="identity_in_use") from None

    oauth_service.clear_cookie(response, oauth_service.PENDING_COOKIE)
    await _sync_line_link(session, user.id, pending.provider, pending.subject)
    await audit_service.log(
        session,
        user_id=user.id,
        action="oauth.account_created",
        resource_type="user",
        resource_id=str(user.id),
        meta={"provider": pending.provider, "bootstrap_admin": user.is_admin},
    )
    if invite is not None:
        await invite_service.after_registration(session, invite, user, method=pending.provider)
    await notifications_service.emit(
        session,
        user_id=user.id,
        type="system.welcome",
        title="帳號已建立",
        body="可以從首頁新增第一件物品。",
        link="/dashboard",
    )
    service = AuthService(session)
    set_refresh_cookie(response, service.issue_refresh_token(user))
    return TokenResponse(
        access_token=service.issue_access_token(user),
        user=await visibility_service.user_public(session, user),
    )


# --- 登入方式管理（需登入 session） ----------------------------------------


async def _login_methods(session: AsyncSession, user: User) -> LoginMethods:
    identities = await oauth_service.list_identities(session, user.id)
    return LoginMethods(
        has_password=has_usable_password(user.password_hash),
        identities=[
            IdentityRead(
                provider=row.provider,
                display_name=row.display_name,
                email=row.email,
                created_at=row.created_at,
                last_login_at=row.last_login_at,
            )
            for row in identities
            if row.provider in oauth_providers.PROVIDERS
        ],
        providers=oauth_providers.enabled_providers(),
    )


@account_router.get("/login-methods", response_model=LoginMethods)
async def login_methods(
    user: User = Depends(_session_user),
    session: AsyncSession = Depends(get_db),
) -> LoginMethods:
    return await _login_methods(session, user)


@account_router.delete("/identities/{provider}", response_model=LoginMethods)
async def unlink_identity(
    provider: ProviderName,
    user: User = Depends(_session_user),
    session: AsyncSession = Depends(get_db),
) -> LoginMethods:
    try:
        removed = await oauth_service.unlink(session, user, provider)
    except oauth_service.LastLoginMethod:
        raise HTTPException(status_code=409, detail="last_login_method") from None
    if not removed:
        raise HTTPException(status_code=404, detail="identity not found")
    await audit_service.log(
        session,
        user_id=user.id,
        action="oauth.unlinked",
        resource_type="user",
        resource_id=str(user.id),
        meta={"provider": provider},
    )
    return await _login_methods(session, user)


@account_router.post("/initial-password", response_model=PasswordChangeResponse)
async def set_initial_password(
    body: InitialPasswordRequest,
    response: Response,
    user: User = Depends(_session_user),
    session: AsyncSession = Depends(get_db),
) -> PasswordChangeResponse:
    """沒有密碼的帳號（以外部登入建立）第一次設定密碼。

    已經有密碼的帳號不能走這裡（要用需要目前密碼的 change-password）。
    與改密碼相同：遞增 session 版本，並重新簽發目前裝置的 token。
    """
    if has_usable_password(user.password_hash):
        raise HTTPException(status_code=409, detail="password already set")
    password_hash = await run_in_threadpool(hash_password, body.new_password)
    version = await session.scalar(
        update(User)
        .where(
            User.id == user.id,
            User.password_hash == UNUSABLE_PASSWORD,
            User.token_version == user.token_version,
        )
        .values(
            password_hash=password_hash,
            token_version=User.token_version + 1,
            password_reset_digest=None,
            password_reset_expires_at=None,
        )
        .returning(User.token_version)
        .execution_options(synchronize_session=False)
    )
    if version is None:
        await session.rollback()
        raise HTTPException(status_code=409, detail="password or session changed")
    await session.commit()
    set_committed_value(user, "token_version", version)
    set_committed_value(user, "password_hash", password_hash)
    await audit_service.log(
        session,
        user_id=user.id,
        action="user.password_set",
        resource_type="user",
        resource_id=str(user.id),
    )
    service = AuthService(session)
    set_refresh_cookie(response, service.issue_refresh_token(user))
    return PasswordChangeResponse(access_token=service.issue_access_token(user))
