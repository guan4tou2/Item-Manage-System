"""Phase 54：LINE Login／Google 的 OpenID Connect 用戶端。

只做授權碼流程需要的三件事：組授權網址、用授權碼換 ID token、驗證 ID token。
端點取自兩家的 OpenID 設定文件（`/.well-known/openid-configuration`，
2027-01-01 核對），寫死在這裡而不在執行時探索——少一個外連，也避免被
回應內容帶去別的主機。

ID token 簽章：
- Google：RS256，公鑰取自 JWKS。
- LINE：網頁登入回傳 HS256（金鑰是 channel secret）；原生 App／LIFF 是 ES256
  （公鑰取自 JWKS）。兩種都接受，演算法與金鑰種類由這裡決定，不信任 token 自稱。

任何 log 都不含授權碼、token 或回應本文。
"""
from __future__ import annotations

import hmac
import logging
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode, urlsplit

import httpx
import jwt

from app.config import get_settings

logger = logging.getLogger(__name__)

HTTP_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
#: JWKS 快取時間；遇到沒看過的 kid 會提前重抓，但最快每分鐘一次。
JWKS_TTL_SECONDS = 3600
JWKS_MIN_REFRESH_SECONDS = 60
CLOCK_SKEW_SECONDS = 60

#: 測試用：注入 `httpx.MockTransport`，正式執行為 None（走真實網路）。
_transport: httpx.AsyncBaseTransport | None = None


class OAuthError(Exception):
    """與供應商往來失敗或 ID token 不合格；`code` 只供內部分類，不含敏感內容。"""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Provider:
    name: str
    issuers: tuple[str, ...]
    authorize_url: str
    token_url: str
    jwks_url: str
    scope: str
    #: 以 JWKS 公鑰驗證的演算法 → 對應的 JWK `kty`。
    asymmetric_algs: tuple[tuple[str, str], ...]
    #: 是否接受以 client secret 簽的 HS256（只有 LINE 網頁登入）。
    allow_hs256: bool = False
    extra_authorize_params: tuple[tuple[str, str], ...] = ()


PROVIDERS: dict[str, Provider] = {
    "line": Provider(
        name="line",
        issuers=("https://access.line.me",),
        authorize_url="https://access.line.me/oauth2/v2.1/authorize",
        token_url="https://api.line.me/oauth2/v2.1/token",
        jwks_url="https://api.line.me/oauth2/v2.1/certs",
        # email 需要另外向 LINE 申請權限；這裡不要求，註冊時由使用者自己填。
        scope="openid profile",
        asymmetric_algs=(("ES256", "EC"),),
        allow_hs256=True,
    ),
    "google": Provider(
        name="google",
        issuers=("https://accounts.google.com", "accounts.google.com"),
        authorize_url="https://accounts.google.com/o/oauth2/v2/auth",
        token_url="https://oauth2.googleapis.com/token",
        jwks_url="https://www.googleapis.com/oauth2/v3/certs",
        scope="openid email profile",
        asymmetric_algs=(("RS256", "RSA"),),
        # 家人共用裝置時讓使用者選帳號，而不是默默用上一個登入的 Google 帳號。
        extra_authorize_params=(("prompt", "select_account"),),
    ),
}


@dataclass(frozen=True)
class ProviderIdentity:
    provider: str
    subject: str
    display_name: str | None
    #: 只有供應商標示為已驗證的 email 才會帶出來；僅用來預填註冊表單。
    email: str | None


def credentials(name: str) -> tuple[str, str] | None:
    settings = get_settings()
    pair = {
        "line": (settings.line_login_channel_id, settings.line_login_channel_secret),
        "google": (settings.google_oauth_client_id, settings.google_oauth_client_secret),
    }.get(name)
    if pair is None or not pair[0].strip() or not pair[1].strip():
        return None
    return pair[0].strip(), pair[1].strip()


def public_base_url() -> str | None:
    """`PUBLIC_WEB_URL` 的來源（origin）；不合格就回 None，外部登入整個停用。

    必須是 https；只有 dev 環境的 localhost 可以是 http。redirect URI 與登入後
    的導向都只從這裡組，不看請求的 Host 標頭。
    """
    settings = get_settings()
    try:
        url = urlsplit(settings.public_web_url.strip())
    except ValueError:
        return None
    if not url.hostname or url.username or url.password or url.query or url.fragment:
        return None
    if url.path not in ("", "/"):
        return None
    local_http = (
        settings.environment == "dev"
        and url.scheme == "http"
        and url.hostname in {"localhost", "127.0.0.1", "::1"}
    )
    if url.scheme != "https" and not local_http:
        return None
    return f"{url.scheme}://{url.netloc}"


def enabled_providers() -> list[str]:
    if public_base_url() is None:
        return []
    return [name for name in PROVIDERS if credentials(name) is not None]


def get_enabled(name: str) -> tuple[Provider, str, str, str] | None:
    """回傳 (provider, client_id, client_secret, redirect_uri)；未啟用 → None。"""
    provider = PROVIDERS.get(name)
    creds = credentials(name)
    base = public_base_url()
    if provider is None or creds is None or base is None:
        return None
    return provider, creds[0], creds[1], f"{base}/api/auth/oauth/{name}/callback"


def authorization_url(
    provider: Provider,
    *,
    client_id: str,
    redirect_uri: str,
    state: str,
    nonce: str,
    code_challenge: str,
) -> str:
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "scope": provider.scope,
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        **dict(provider.extra_authorize_params),
    }
    return f"{provider.authorize_url}?{urlencode(params)}"


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=HTTP_TIMEOUT, transport=_transport, follow_redirects=False)


async def exchange_code(
    provider: Provider,
    *,
    code: str,
    code_verifier: str,
    client_id: str,
    client_secret: str,
    redirect_uri: str,
) -> str:
    """授權碼 → ID token。失敗只記供應商與狀態碼。"""
    try:
        async with _client() as client:
            response = await client.post(
                provider.token_url,
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": redirect_uri,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code_verifier": code_verifier,
                },
                headers={"Accept": "application/json"},
            )
    except httpx.HTTPError as exc:
        logger.warning("oauth token request failed: provider=%s error=%s",
                       provider.name, type(exc).__name__)
        raise OAuthError("provider_unreachable") from None
    if response.status_code != 200:
        logger.warning("oauth token request rejected: provider=%s status=%s",
                       provider.name, response.status_code)
        raise OAuthError("token_exchange_failed")
    try:
        id_token = response.json().get("id_token")
    except (ValueError, AttributeError):
        id_token = None
    if not isinstance(id_token, str) or not id_token:
        raise OAuthError("token_exchange_failed")
    return id_token


_jwks_cache: dict[str, tuple[float, dict[str, dict[str, Any]]]] = {}


def reset_jwks_cache() -> None:
    _jwks_cache.clear()


async def _fetch_jwks(provider: Provider) -> dict[str, dict[str, Any]]:
    try:
        async with _client() as client:
            response = await client.get(provider.jwks_url, headers={"Accept": "application/json"})
        if response.status_code != 200:
            raise OAuthError("jwks_unavailable")
        keys = response.json().get("keys")
    except (httpx.HTTPError, ValueError, AttributeError):
        logger.warning("oauth jwks request failed: provider=%s", provider.name)
        raise OAuthError("jwks_unavailable") from None
    if not isinstance(keys, list):
        raise OAuthError("jwks_unavailable")
    return {
        key["kid"]: key
        for key in keys
        if isinstance(key, dict) and isinstance(key.get("kid"), str)
    }


async def _signing_jwk(provider: Provider, kid: str) -> dict[str, Any]:
    now = time.monotonic()
    cached = _jwks_cache.get(provider.name)
    if cached is not None and kid in cached[1] and now - cached[0] < JWKS_TTL_SECONDS:
        return cached[1][kid]
    # 沒看過的 kid 代表金鑰輪替，但不讓亂填的 kid 逼我們每次都外連。
    if cached is not None and now - cached[0] < JWKS_MIN_REFRESH_SECONDS:
        raise OAuthError("invalid_id_token")
    keys = await _fetch_jwks(provider)
    _jwks_cache[provider.name] = (now, keys)
    if kid not in keys:
        raise OAuthError("invalid_id_token")
    return keys[kid]


async def _verification_key(
    provider: Provider, header: dict[str, Any], client_secret: str
) -> tuple[Any, str]:
    alg = header.get("alg")
    if alg == "HS256" and provider.allow_hs256:
        return client_secret, "HS256"
    kty = dict(provider.asymmetric_algs).get(alg) if isinstance(alg, str) else None
    kid = header.get("kid")
    if kty is None or not isinstance(kid, str) or not kid:
        raise OAuthError("invalid_id_token")
    jwk = await _signing_jwk(provider, kid)
    # 金鑰種類必須與演算法相符，且不能是標明為加密用的金鑰。
    if jwk.get("kty") != kty or jwk.get("use", "sig") != "sig":
        raise OAuthError("invalid_id_token")
    try:
        return jwt.PyJWK(jwk, algorithm=alg).key, alg
    except jwt.PyJWTError:
        raise OAuthError("invalid_id_token") from None


def _text(value: Any, limit: int = 255) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value[:limit] or None


async def verify_id_token(
    provider: Provider,
    id_token: str,
    *,
    client_id: str,
    client_secret: str,
    nonce: str,
) -> ProviderIdentity:
    """驗證簽章、簽發者、對象、期限與 nonce；任何一項不合 → `OAuthError`。"""
    try:
        header = jwt.get_unverified_header(id_token)
    except jwt.PyJWTError:
        raise OAuthError("invalid_id_token") from None
    key, alg = await _verification_key(provider, header, client_secret)
    try:
        claims = jwt.decode(
            id_token,
            key,
            algorithms=[alg],
            audience=client_id,
            issuer=list(provider.issuers),
            leeway=CLOCK_SKEW_SECONDS,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except jwt.PyJWTError as exc:
        logger.warning("oauth id token rejected: provider=%s reason=%s",
                       provider.name, type(exc).__name__)
        raise OAuthError("invalid_id_token") from None
    # 多個 aud 時 azp 必須是我們（OIDC Core §3.1.3.7）；有 azp 就一律比對。
    azp = claims.get("azp")
    if azp is not None and azp != client_id:
        raise OAuthError("invalid_id_token")
    token_nonce = claims.get("nonce")
    if not isinstance(token_nonce, str) or not hmac.compare_digest(
        token_nonce.encode("utf-8"), nonce.encode("utf-8")
    ):
        raise OAuthError("invalid_id_token")
    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject or len(subject) > 255:
        raise OAuthError("invalid_id_token")
    email = _text(claims.get("email")) if claims.get("email_verified") is True else None
    return ProviderIdentity(
        provider=provider.name,
        subject=subject,
        display_name=_text(claims.get("name")),
        email=email,
    )
