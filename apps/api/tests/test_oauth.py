"""Phase 54：LINE／Google 外部登入。

供應商以 `httpx.MockTransport` 假造，金鑰在測試裡臨時產生；所有 client id、
secret、授權碼都是明顯的假值。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import time
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from sqlalchemy import select

from app.config import get_settings
from app.models.favorite_audit_token import AuditLog
from app.models.group import GroupMember
from app.models.oauth import Invite, UserIdentity
from app.models.user import User
from app.services import oauth_providers, oauth_service

PASSWORD = "fake-pass-1234"
LINE_ID = "1650000000"
LINE_SECRET = "fake-line-channel-secret-0123456789"
GOOGLE_ID = "fake-google-client.apps.example"
GOOGLE_SECRET = "fake-google-client-secret-0123456789"
CLIENT_IDS = {"line": LINE_ID, "google": GOOGLE_ID}
CLIENT_SECRETS = {"line": LINE_SECRET, "google": GOOGLE_SECRET}
ISSUERS = {"line": "https://access.line.me", "google": "https://accounts.google.com"}
LINE_UID = "U" + "0123456789abcdef" * 2
FAKE_CODE = "fake-authorization-code"


class FakeIdp:
    """假的 LINE／Google：token 端點與 JWKS 端點。"""

    def __init__(self) -> None:
        self.rsa_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.ec_key = ec.generate_private_key(ec.SECP256R1())
        self.other_rsa_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.token_requests: list[dict[str, str]] = []
        self.jwks_requests = 0
        self.token_status = 200
        self.id_token: str | None = None

    def jwks(self, provider: str) -> dict:
        if provider == "google":
            jwk = jwt.algorithms.RSAAlgorithm.to_jwk(self.rsa_key.public_key(), as_dict=True)
            return {"keys": [{**jwk, "kid": "rsa-1", "use": "sig", "alg": "RS256"}]}
        jwk = jwt.algorithms.ECAlgorithm.to_jwk(self.ec_key.public_key(), as_dict=True)
        return {"keys": [{**jwk, "kid": "ec-1", "use": "sig", "alg": "ES256"}]}

    def handler(self, request: httpx.Request) -> httpx.Response:
        for name, provider in oauth_providers.PROVIDERS.items():
            if str(request.url) == provider.jwks_url:
                self.jwks_requests += 1
                return httpx.Response(200, json=self.jwks(name))
            if str(request.url) == provider.token_url:
                form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
                self.token_requests.append({"provider": name, **form})
                if self.token_status != 200:
                    return httpx.Response(self.token_status, json={"error": "invalid_grant"})
                return httpx.Response(200, json={"id_token": self.id_token, "access_token": "x"})
        return httpx.Response(404)

    def sign(self, provider: str, claims: dict, *, alg: str | None = None, key=None,
             kid: str | None = None) -> str:
        alg = alg or ("RS256" if provider == "google" else "HS256")
        if key is None:
            key = {"RS256": self.rsa_key, "ES256": self.ec_key,
                   "HS256": CLIENT_SECRETS[provider]}[alg]
        headers = {}
        if alg != "HS256":
            headers["kid"] = kid or ("rsa-1" if alg == "RS256" else "ec-1")
        return jwt.encode(claims, key, algorithm=alg, headers=headers)


def claims_for(provider: str, nonce: str, /, **overrides) -> dict:
    now = int(time.time())
    claims = {
        "iss": ISSUERS[provider],
        "aud": CLIENT_IDS[provider],
        "sub": LINE_UID if provider == "line" else "100000000000000000001",
        "iat": now,
        "exp": now + 600,
        "nonce": nonce,
        "name": "測試家人",
    }
    if provider == "google":
        claims.update(email="family@example.com", email_verified=True)
    claims.update(overrides)
    return {k: v for k, v in claims.items() if v is not None}


@pytest.fixture
def settings_env(monkeypatch):
    def apply(**env: str) -> None:
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        get_settings.cache_clear()

    get_settings.cache_clear()
    yield apply
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.fixture
def idp(settings_env, monkeypatch):
    settings_env(
        LINE_LOGIN_CHANNEL_ID=LINE_ID,
        LINE_LOGIN_CHANNEL_SECRET=LINE_SECRET,
        GOOGLE_OAUTH_CLIENT_ID=GOOGLE_ID,
        GOOGLE_OAUTH_CLIENT_SECRET=GOOGLE_SECRET,
    )
    fake = FakeIdp()
    monkeypatch.setattr(oauth_providers, "_transport", httpx.MockTransport(fake.handler))
    oauth_providers.reset_jwks_cache()
    yield fake
    oauth_providers.reset_jwks_cache()


async def register(client, name: str, **extra) -> dict:
    resp = await client.post("/api/auth/register", json={
        "email": f"{name}@example.com", "username": name, "password": PASSWORD, **extra,
    })
    assert resp.status_code == 201, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


async def start(client, provider: str, *, headers=None, mode: str = "login",
                **body) -> dict[str, str]:
    if mode == "link":
        resp = await client.post(f"/api/users/me/identities/{provider}/link", headers=headers, json={"current_password": PASSWORD})
    else:
        resp = await client.post(f"/api/auth/oauth/{provider}/start", json=body)
    assert resp.status_code == 200, resp.text
    url = urlsplit(resp.json()["authorization_url"])
    return {"_endpoint": f"{url.scheme}://{url.netloc}{url.path}",
            **{k: v[0] for k, v in parse_qs(url.query).items()}}


async def callback(client, provider: str, state: str, code: str = FAKE_CODE, **params):
    return await client.get(
        f"/api/auth/oauth/{provider}/callback", params={"code": code, "state": state, **params}
    )


async def run_flow(client, idp: FakeIdp, provider: str, *, headers=None, claims=None,
                   sign=None, **body):
    """start → 供應商簽發 ID token → callback；回傳 callback 的回應。"""
    query = await start(client, provider, headers=headers, **body)
    payload = claims_for(provider, query["nonce"], **(claims or {}))
    idp.id_token = idp.sign(provider, payload, **(sign or {}))
    return await callback(client, provider, query["state"])


async def link(client, idp, provider: str, headers, **claims):
    resp = await run_flow(client, idp, provider, headers=headers, mode="link", claims=claims)
    assert resp.status_code == 303
    assert resp.headers["location"].endswith(f"/settings/linked-accounts?linked={provider}")
    return resp


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def location(resp) -> str:
    assert resp.status_code == 303, resp.text
    return resp.headers["location"]


# --- 啟用條件與公開資訊 ----------------------------------------------------


async def test_no_providers_without_credentials(client, settings_env):
    settings_env()
    assert (await client.get("/api/auth/options")).json()["providers"] == []
    resp = await client.post("/api/auth/oauth/google/start", json={})
    assert resp.status_code == 404
    assert (await client.get("/api/auth/oauth/line/callback?code=x&state=y")).status_code == 404


async def test_provider_needs_both_id_and_secret(client, settings_env):
    settings_env(LINE_LOGIN_CHANNEL_ID=LINE_ID, GOOGLE_OAUTH_CLIENT_ID=GOOGLE_ID,
                 GOOGLE_OAUTH_CLIENT_SECRET=GOOGLE_SECRET)
    assert (await client.get("/api/auth/options")).json()["providers"] == ["google"]


async def test_unknown_provider_is_404(client, idp):
    assert (await client.post("/api/auth/oauth/facebook/start", json={})).status_code == 404


@pytest.mark.parametrize("url", [
    "http://ims.example.com",          # 非 dev 必須 https；dev 也只有 localhost 可以 http
    "https://user:pw@ims.example.com",
    "https://ims.example.com/app",
    "https://ims.example.com?x=1",
    "not a url",
])
async def test_providers_disabled_when_public_url_is_unsafe(client, idp, settings_env, url):
    settings_env(PUBLIC_WEB_URL=url)
    assert (await client.get("/api/auth/options")).json()["providers"] == []


# --- 授權請求 --------------------------------------------------------------


@pytest.mark.parametrize("provider,endpoint,scope", [
    ("line", "https://access.line.me/oauth2/v2.1/authorize", "openid profile"),
    ("google", "https://accounts.google.com/o/oauth2/v2/auth", "openid email profile"),
])
async def test_start_builds_pkce_authorization_request(client, idp, settings_env, provider,
                                                       endpoint, scope):
    settings_env(PUBLIC_WEB_URL="https://ims.example.com/")
    resp = await client.post(
        f"/api/auth/oauth/{provider}/start", json={},
        headers={"Host": "evil.example.net"},  # redirect URI 不看 Host
    )
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "no-store"
    url = urlsplit(resp.json()["authorization_url"])
    query = {k: v[0] for k, v in parse_qs(url.query).items()}
    assert f"{url.scheme}://{url.netloc}{url.path}" == endpoint
    assert query["response_type"] == "code"
    assert query["client_id"] == CLIENT_IDS[provider]
    assert query["redirect_uri"] == f"https://ims.example.com/api/auth/oauth/{provider}/callback"
    assert query["scope"] == scope
    assert query["code_challenge_method"] == "S256"
    assert len(query["state"]) >= 43 and len(query["nonce"]) >= 43
    assert CLIENT_SECRETS[provider] not in resp.text

    cookie = resp.headers["set-cookie"]
    assert cookie.startswith("ims_oauth_flow=")
    lowered = cookie.lower()
    assert "httponly" in lowered and "samesite=lax" in lowered
    assert "path=/api/auth/oauth" in lowered and "max-age=600" in lowered

    # PKCE：challenge 是 cookie 裡 verifier 的 S256
    flow = oauth_service.decode_flow(cookie.split("=", 1)[1].split(";", 1)[0])
    assert flow is not None and flow.state == query["state"] and flow.nonce == query["nonce"]
    digest = hashlib.sha256(flow.code_verifier.encode()).digest()
    assert query["code_challenge"] == base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
    assert 43 <= len(flow.code_verifier) <= 128


async def test_flow_cookie_is_secure_outside_dev(client, idp, settings_env):
    settings_env(ENVIRONMENT="production", PUBLIC_WEB_URL="https://ims.example.com")
    resp = await client.post("/api/auth/oauth/line/start", json={})
    assert "secure" in resp.headers["set-cookie"].lower()


async def test_flow_cookie_cannot_be_used_as_a_session_token(client, idp):
    resp = await client.post("/api/auth/oauth/line/start", json={})
    token = resp.headers["set-cookie"].split("=", 1)[1].split(";", 1)[0]
    me = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 401
    # 反過來：session token 也不是合法的流程 cookie
    headers = await register(client, "alice")
    assert oauth_service.decode_flow(headers["Authorization"].split(" ", 1)[1]) is None


# --- 登入 ------------------------------------------------------------------


@pytest.mark.parametrize("provider,sign", [
    ("google", {}),
    ("line", {}),                 # 網頁登入：HS256（channel secret）
    ("line", {"alg": "ES256"}),   # 原生／LIFF：ES256（JWKS）
])
async def test_linked_identity_logs_in_with_a_normal_session(client, idp, db_session,
                                                             provider, sign):
    headers = await register(client, "alice")
    await link(client, idp, provider, headers)
    await client.post("/api/auth/logout", headers=headers)
    client.cookies.clear()

    resp = await run_flow(client, idp, provider, sign=sign)
    assert location(resp) == "http://localhost:3000/oauth/callback"
    assert resp.headers["cache-control"] == "no-store"
    cookies = resp.headers.get_list("set-cookie")
    refresh = next(c for c in cookies if c.startswith("refresh_token="))
    assert "httponly" in refresh.lower() and "path=/api/auth" in refresh.lower()
    assert any(c.startswith("ims_oauth_flow=") and "max-age=0" in c.lower() for c in cookies)

    # 與密碼登入相同：用 refresh cookie 換 access token
    refreshed = await client.post("/api/auth/refresh")
    assert refreshed.status_code == 200
    me = await client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {refreshed.json()['access_token']}"}
    )
    assert me.json()["username"] == "alice"

    audit = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "auth.login"))
    ).scalars().all()
    assert [row.meta for row in audit] == [{"method": provider}]
    identity = (await db_session.execute(select(UserIdentity))).scalar_one()
    assert identity.last_login_at is not None


async def test_token_request_carries_pkce_verifier_and_client_credentials(client, idp):
    headers = await register(client, "alice")
    query = await start(client, "google", headers=headers, mode="link")
    idp.id_token = idp.sign("google", claims_for("google", query["nonce"]))
    await callback(client, "google", query["state"])

    sent = idp.token_requests[-1]
    assert sent["provider"] == "google"
    assert sent["grant_type"] == "authorization_code"
    assert sent["code"] == FAKE_CODE
    assert sent["client_id"] == GOOGLE_ID and sent["client_secret"] == GOOGLE_SECRET
    assert sent["redirect_uri"] == "http://localhost:3000/api/auth/oauth/google/callback"
    digest = hashlib.sha256(sent["code_verifier"].encode()).digest()
    assert base64.urlsafe_b64encode(digest).rstrip(b"=").decode() == query["code_challenge"]


async def test_session_revocation_applies_to_oauth_sessions(client, idp):
    headers = await register(client, "alice")
    await link(client, idp, "google", headers)
    client.cookies.clear()
    location(await run_flow(client, idp, "google"))
    access = (await client.post("/api/auth/refresh")).json()["access_token"]
    bearer = {"Authorization": f"Bearer {access}"}

    assert (await client.post("/api/auth/logout-all", headers=bearer)).status_code == 204
    assert (await client.get("/api/auth/me", headers=bearer)).status_code == 401


async def test_next_path_is_kept_only_when_same_site(client, idp):
    headers = await register(client, "alice")
    await link(client, idp, "google", headers)
    client.cookies.clear()

    ok = await run_flow(client, idp, "google", next="/join")
    assert location(ok) == "http://localhost:3000/oauth/callback?next=%2Fjoin"
    for bad in ("https://evil.example.net/", "//evil.example.net", "/\\evil.example.net",
                "javascript:alert(1)", "dashboard"):
        resp = await run_flow(client, idp, "google", next=bad)
        assert location(resp) == "http://localhost:3000/oauth/callback"


@pytest.mark.parametrize("value,expected", [
    ("/dashboard", "/dashboard"),
    ("/items?tab=1#x", "/items?tab=1#x"),
    ("//evil.example.net", None),
    ("/\\evil.example.net", None),
    ("https://evil.example.net", None),
    ("/a\nb", None),
    ("", None),
    (None, None),
    ("/" + "a" * 600, None),
    ("/.//evil.example", None),
    ("/%2e//evil.example/x", None),
    ("/%2E%2e//evil.example", None),
    ("/items/%2e%2e//evil.example", None),
    ("/items//evil.example", None),
    ("/items?q=a//b", "/items?q=a//b"),
])
def test_safe_next_path(value, expected):
    assert oauth_service.safe_next_path(value) == expected


# --- state／cookie 綁定 ----------------------------------------------------


async def test_callback_without_flow_cookie_is_rejected_before_any_outbound_call(client, idp):
    query = await start(client, "google")
    client.cookies.clear()
    resp = await callback(client, "google", query["state"])
    assert location(resp) == "http://localhost:3000/login?oauth_error=invalid_state"
    assert idp.token_requests == []


async def test_callback_with_wrong_state_is_rejected(client, idp):
    await start(client, "google")
    resp = await callback(client, "google", "attacker-chosen-state")
    assert location(resp).endswith("/login?oauth_error=invalid_state")
    assert idp.token_requests == []
    # cookie 已清掉，同一個流程不能再試
    assert any("ims_oauth_flow=" in c and "max-age=0" in c.lower()
               for c in resp.headers.get_list("set-cookie"))


async def test_flow_started_for_one_provider_cannot_finish_on_another(client, idp):
    query = await start(client, "line")
    resp = await callback(client, "google", query["state"])
    assert location(resp).endswith("/login?oauth_error=invalid_state")
    assert idp.token_requests == []


async def test_tampered_flow_cookie_is_rejected(client, idp):
    query = await start(client, "google")
    forged = jwt.encode(
        {"typ": "flow", "p": "google", "st": query["state"], "n": "n", "cv": "v" * 43,
         "m": "login", "exp": int(time.time()) + 600},
        "attacker-key-attacker-key-attacker-key", algorithm="HS256",
    )
    client.cookies.set("ims_oauth_flow", forged, path="/api/auth/oauth")
    resp = await callback(client, "google", query["state"])
    assert location(resp).endswith("/login?oauth_error=invalid_state")


async def test_user_cancelling_at_the_provider(client, idp):
    query = await start(client, "line")
    resp = await client.get(
        "/api/auth/oauth/line/callback",
        params={"error": "access_denied", "state": query["state"]},
    )
    assert location(resp).endswith("/login?oauth_error=cancelled")
    assert idp.token_requests == []


# --- ID token 驗證 ---------------------------------------------------------


def _expired():
    now = int(time.time())
    return {"iat": now - 7200, "exp": now - 3600}


@pytest.mark.parametrize("provider,claims,sign", [
    ("google", {"nonce": "some-other-nonce"}, {}),
    ("google", {"nonce": None}, {}),
    ("google", {"aud": "someone-elses-client"}, {}),
    ("google", {"aud": [GOOGLE_ID, "other"], "azp": "other"}, {}),
    ("google", {"iss": "https://evil.example.net"}, {}),
    ("google", _expired(), {}),
    ("google", {"sub": None}, {}),
    ("google", {"sub": ""}, {}),
    ("google", {"exp": None}, {}),
    ("google", {}, {"key": "other"}),                     # 別人的私鑰
    ("google", {}, {"kid": "unknown-kid"}),
    ("google", {}, {"alg": "HS256"}),                     # Google 不接受 HS256
    ("google", {}, {"alg": "ES256"}),                     # 演算法不在允許清單
    ("line", {}, {"key": "wrong-channel-secret-0123456789abcdef"}),
    ("line", {"aud": "9999999999"}, {}),
    ("line", {"iss": "https://accounts.google.com"}, {}),
    ("line", {}, {"alg": "RS256"}),                       # LINE 不接受 RS256
    ("line", {"nonce": "x"}, {"alg": "ES256"}),
])
async def test_invalid_id_tokens_are_rejected(client, idp, db_session, provider, claims, sign):
    headers = await register(client, "alice")
    await link(client, idp, provider, headers)
    client.cookies.clear()

    sign = dict(sign)
    if sign.get("key") == "other":
        sign["key"] = idp.other_rsa_key
    resp = await run_flow(client, idp, provider, claims=claims, sign=sign)
    assert location(resp) == "http://localhost:3000/login?oauth_error=provider_error"
    assert not any(c.startswith("refresh_token=") for c in resp.headers.get_list("set-cookie"))
    assert (await client.post("/api/auth/refresh")).status_code == 401


async def test_unsigned_id_token_is_rejected(client, idp):
    headers = await register(client, "alice")
    await link(client, idp, "google", headers)
    client.cookies.clear()
    query = await start(client, "google")
    header = _b64(json.dumps({"alg": "none", "typ": "JWT"}).encode())
    body = _b64(json.dumps(claims_for("google", query["nonce"])).encode())
    idp.id_token = f"{header}.{body}."
    resp = await callback(client, "google", query["state"])
    assert location(resp).endswith("/login?oauth_error=provider_error")


async def test_public_key_cannot_be_used_as_hmac_secret(client, idp):
    """alg 混淆：拿 JWKS 公鑰當 HS256 金鑰簽的 token 不會被接受（HS256 只認 channel secret）。"""
    headers = await register(client, "alice")
    await link(client, idp, "line", headers)
    client.cookies.clear()
    query = await start(client, "line")
    public_pem = idp.ec_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    signing_input = ".".join(
        _b64(json.dumps(part).encode())
        for part in ({"alg": "HS256", "typ": "JWT"}, claims_for("line", query["nonce"]))
    )
    signature = hmac.new(public_pem, signing_input.encode(), hashlib.sha256).digest()
    idp.id_token = f"{signing_input}.{_b64(signature)}"
    resp = await callback(client, "line", query["state"])
    assert location(resp).endswith("/login?oauth_error=provider_error")


async def test_token_endpoint_failure_is_a_provider_error(client, idp):
    idp.token_status = 400
    resp = await run_flow(client, idp, "google")
    assert location(resp).endswith("/login?oauth_error=provider_error")


async def test_unknown_kid_does_not_trigger_a_jwks_fetch_every_time(client, idp):
    for _ in range(3):
        await run_flow(client, idp, "google", sign={"kid": "unknown-kid"})
    assert idp.jwks_requests == 1


async def test_secrets_never_reach_the_logs(client, idp, caplog):
    with caplog.at_level(logging.DEBUG):
        query = await start(client, "google")
        idp.id_token = idp.sign("google", claims_for("google", query["nonce"], aud="nope"))
        await callback(client, "google", query["state"])
        idp.token_status = 500
        again = await start(client, "google")
        await callback(client, "google", again["state"])
    # 測試用 client 自己會把請求網址記下來（`http://test/...`），那不是伺服器的 log。
    server_log = "\n".join(
        record.getMessage() for record in caplog.records if "http://test/" not in record.getMessage()
    )
    assert "oauth" in server_log  # 確實有記到東西
    for secret in (FAKE_CODE, idp.id_token, GOOGLE_SECRET, query["state"], query["nonce"]):
        assert secret not in server_log


# --- 未連結的身分 ----------------------------------------------------------


async def test_unlinked_identity_is_rejected_when_invite_is_required(client, idp, settings_env,
                                                                    db_session):
    settings_env(REGISTRATION_MODE="invite")
    await register(client, "owner")
    client.cookies.clear()

    resp = await run_flow(client, idp, "google")
    assert location(resp) == "http://localhost:3000/login?oauth_error=not_linked"
    assert (await client.get("/api/auth/oauth/pending")).status_code == 404
    assert (await db_session.execute(select(UserIdentity))).scalars().all() == []


async def test_matching_email_never_links_or_logs_in(client, idp, settings_env, db_session):
    """既有帳號的 email 與 Google 回傳的相同，也不會被當成同一個人。"""
    settings_env(REGISTRATION_MODE="invite")
    await register(client, "owner")
    client.cookies.clear()

    resp = await run_flow(client, idp, "google", claims={"email": "owner@example.com"})
    assert location(resp).endswith("/login?oauth_error=not_linked")
    assert (await client.post("/api/auth/refresh")).status_code == 401
    assert (await db_session.execute(select(UserIdentity))).scalars().all() == []


async def _invite(client, headers, **body) -> dict:
    resp = await client.post("/api/admin/invites", json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_invite_signup_creates_passwordless_account(client, idp, settings_env, db_session):
    settings_env(REGISTRATION_MODE="invite")
    owner = await register(client, "owner")
    group = (await client.post("/api/groups", json={"name": "我們家"}, headers=owner)).json()
    invite = await _invite(client, owner, group_id=group["id"], group_role="editor")
    client.cookies.clear()

    resp = await run_flow(client, idp, "line", invite_token=invite["token"])
    assert location(resp) == "http://localhost:3000/signup/complete"
    assert invite["token"] not in resp.headers["location"]
    pending_cookie = next(
        c for c in resp.headers.get_list("set-cookie") if c.startswith("ims_oauth_pending=")
    )
    assert "httponly" in pending_cookie.lower()
    # 邀請要到建立帳號才消耗
    assert (await db_session.execute(select(Invite))).scalar_one().use_count == 0

    pending = await client.get("/api/auth/oauth/pending")
    assert pending.json() == {
        "provider": "line", "display_name": "測試家人", "suggested_email": None,
    }

    done = await client.post(
        "/api/auth/oauth/complete", json={"email": "mom@example.com", "username": "mom"}
    )
    assert done.status_code == 201, done.text
    body = done.json()
    assert body["user"]["username"] == "mom" and body["user"]["is_admin"] is False
    bearer = {"Authorization": f"Bearer {body['access_token']}"}
    assert (await client.get("/api/auth/me", headers=bearer)).status_code == 200
    assert (await client.post("/api/auth/refresh")).status_code == 200

    db_session.expire_all()
    assert (await db_session.execute(select(Invite))).scalar_one().use_count == 1
    identity = (await db_session.execute(select(UserIdentity))).scalar_one()
    assert (identity.provider, identity.subject) == ("line", LINE_UID)
    user = await db_session.get(User, identity.user_id)
    assert not user.password_hash.startswith("$argon2")
    assert await oauth_service.line_user_id(db_session, user.id) == LINE_UID
    assert await oauth_service.user_id_for_line(db_session, LINE_UID) == user.id
    member = (
        await db_session.execute(select(GroupMember).where(GroupMember.user_id == user.id))
    ).scalar_one()
    assert member.role == "editor"
    actions = {
        row.action: row.meta for row in (await db_session.execute(select(AuditLog))).scalars()
    }
    assert actions["oauth.account_created"] == {"provider": "line", "bootstrap_admin": False}
    assert actions["invite.used"]["method"] == "line"

    # 沒有可用密碼：任何密碼都登不進去，也不能走「變更密碼」
    for guess in ("", "!unusable", PASSWORD):
        login = await client.post("/api/auth/login", json={"username": "mom", "password": guess})
        assert login.status_code == 401
    change = await client.post(
        "/api/users/me/change-password",
        json={"current_password": "!unusable", "new_password": "another-fake-pass"},
        headers=bearer,
    )
    assert change.status_code == 422

    # pending cookie 已清除，不能重複建立
    assert (await client.get("/api/auth/oauth/pending")).status_code == 404

    # 下次直接用 LINE 登入
    client.cookies.clear()
    again = await run_flow(client, idp, "line")
    assert location(again) == "http://localhost:3000/oauth/callback"


async def test_google_verified_email_is_only_a_suggestion(client, idp):
    resp = await run_flow(client, idp, "google")  # open 模式：不需要邀請
    assert location(resp).endswith("/signup/complete")
    pending = (await client.get("/api/auth/oauth/pending")).json()
    assert pending["suggested_email"] == "family@example.com"

    client.cookies.clear()
    resp = await run_flow(client, idp, "google", claims={"email_verified": False})
    assert (await client.get("/api/auth/oauth/pending")).json()["suggested_email"] is None


async def test_invalid_invite_stops_the_flow_at_start(client, idp, settings_env):
    settings_env(REGISTRATION_MODE="invite")
    await register(client, "owner")
    resp = await client.post(
        "/api/auth/oauth/line/start", json={"invite_token": "E" * 43}
    )
    assert resp.status_code == 403
    assert resp.json()["detail"] == "invite_invalid"
    assert "set-cookie" not in resp.headers


async def test_invite_revoked_mid_flow_blocks_account_creation(client, idp, settings_env,
                                                              db_session):
    settings_env(REGISTRATION_MODE="invite")
    owner = await register(client, "owner")
    invite = await _invite(client, owner)
    location(await run_flow(client, idp, "line", invite_token=invite["token"]))
    await client.delete(f"/api/admin/invites/{invite['id']}", headers=owner)

    done = await client.post(
        "/api/auth/oauth/complete", json={"email": "mom@example.com", "username": "mom"}
    )
    assert done.status_code == 403
    assert done.json()["detail"] == "invite_invalid"
    names = (await db_session.execute(select(User.username))).scalars().all()
    assert names == ["owner"]
    assert (await db_session.execute(select(UserIdentity))).scalars().all() == []

    # callback 階段也會擋
    client.cookies.clear()
    resp = await run_flow(client, idp, "line", claims={"sub": "U" + "f" * 32})
    assert location(resp).endswith("/login?oauth_error=not_linked")


async def test_duplicate_username_or_email_does_not_consume_the_invite(client, idp, settings_env,
                                                                      db_session):
    settings_env(REGISTRATION_MODE="invite")
    owner = await register(client, "owner")
    invite = await _invite(client, owner)
    location(await run_flow(client, idp, "line", invite_token=invite["token"]))

    taken = await client.post(
        "/api/auth/oauth/complete", json={"email": "owner@example.com", "username": "mom"}
    )
    assert taken.status_code == 409 and taken.json()["detail"] == "email already registered"
    taken = await client.post(
        "/api/auth/oauth/complete", json={"email": "mom@example.com", "username": "owner"}
    )
    assert taken.status_code == 409 and taken.json()["detail"] == "username already taken"
    assert (await db_session.execute(select(Invite))).scalar_one().use_count == 0

    ok = await client.post(
        "/api/auth/oauth/complete", json={"email": "mom@example.com", "username": "mom"}
    )
    assert ok.status_code == 201


async def test_complete_requires_a_pending_identity(client, idp):
    resp = await client.post(
        "/api/auth/oauth/complete", json={"email": "x@example.com", "username": "xxx"}
    )
    assert resp.status_code == 401
    client.cookies.set("ims_oauth_pending", "not-a-token", path="/api/auth/oauth")
    resp = await client.post(
        "/api/auth/oauth/complete", json={"email": "x@example.com", "username": "xxx"}
    )
    assert resp.status_code == 401


async def test_first_account_can_bootstrap_through_oauth(client, idp, settings_env):
    settings_env(REGISTRATION_MODE="invite")
    location(await run_flow(client, idp, "google"))
    done = await client.post(
        "/api/auth/oauth/complete", json={"email": "owner@example.com", "username": "owner"}
    )
    assert done.status_code == 201
    assert done.json()["user"]["is_admin"] is True


async def test_inactive_account_cannot_log_in(client, idp, db_session):
    headers = await register(client, "alice")
    await link(client, idp, "google", headers)
    user = (await db_session.execute(select(User))).scalar_one()
    user.is_active = False
    await db_session.commit()
    client.cookies.clear()

    resp = await run_flow(client, idp, "google")
    assert location(resp).endswith("/login?oauth_error=account_inactive")
    assert (await client.post("/api/auth/refresh")).status_code == 401


# --- 連結／解除連結 --------------------------------------------------------


async def test_linking_requires_a_login_session(client, idp):
    resp = await client.post("/api/users/me/identities/line/link")
    assert resp.status_code == 401

    headers = await register(client, "alice")
    pat = (await client.post("/api/users/me/tokens", json={"name": "ci", "current_password": PASSWORD}, headers=headers)).json()
    pat_headers = {"Authorization": f"Bearer {pat['token']}"}
    for call in (
        client.post("/api/users/me/identities/line/link", headers=pat_headers),
        client.get("/api/users/me/login-methods", headers=pat_headers),
        client.delete("/api/users/me/identities/line", headers=pat_headers),
        client.post("/api/users/me/initial-password", json={"new_password": PASSWORD},
                    headers=pat_headers),
    ):
        assert (await call).status_code == 403


async def test_link_list_and_unlink(client, idp, db_session):
    headers = await register(client, "alice")
    methods = (await client.get("/api/users/me/login-methods", headers=headers)).json()
    assert methods == {"has_password": True, "identities": [], "providers": ["line", "google"]}

    await link(client, idp, "line", headers)
    await link(client, idp, "google", headers)
    methods = (await client.get("/api/users/me/login-methods", headers=headers)).json()
    assert [row["provider"] for row in methods["identities"]] == ["line", "google"]
    assert methods["identities"][1]["email"] == "family@example.com"
    assert "subject" not in methods["identities"][0]

    # 已連結同一家就不再開始新的流程
    dup = await client.post(
        "/api/users/me/identities/line/link", headers=headers, json={"current_password": PASSWORD},
    )
    assert dup.status_code == 409 and dup.json()["detail"] == "already_linked"

    removed = await client.delete("/api/users/me/identities/line", headers=headers)
    assert removed.status_code == 200
    assert [row["provider"] for row in removed.json()["identities"]] == ["google"]
    assert (await client.delete("/api/users/me/identities/line", headers=headers)).status_code == 404

    actions = [
        row.action for row in (await db_session.execute(
            select(AuditLog).where(AuditLog.action.like("oauth.%")).order_by(AuditLog.created_at)
        )).scalars()
    ]
    assert sorted(actions) == ["oauth.linked", "oauth.linked", "oauth.unlinked"]


async def test_identity_linked_elsewhere_cannot_be_linked_again(client, idp, db_session):
    alice = await register(client, "alice")
    await link(client, idp, "google", alice)
    bob = await register(client, "bob")

    resp = await run_flow(client, idp, "google", headers=bob, mode="link")
    assert location(resp) == (
        "http://localhost:3000/settings/linked-accounts?oauth_error=identity_in_use"
    )
    identities = (await db_session.execute(select(UserIdentity))).scalars().all()
    assert len(identities) == 1


async def test_link_flow_dies_with_the_session_that_started_it(client, idp, db_session):
    headers = await register(client, "alice")
    query = await start(client, "google", headers=headers, mode="link")
    assert (await client.post("/api/auth/logout-all", headers=headers)).status_code == 204
    idp.id_token = idp.sign("google", claims_for("google", query["nonce"]))
    resp = await callback(client, "google", query["state"])
    assert location(resp).endswith("/settings/linked-accounts?oauth_error=session_expired")
    assert (await db_session.execute(select(UserIdentity))).scalars().all() == []


async def test_link_flow_never_issues_a_session(client, idp):
    headers = await register(client, "alice")
    client.cookies.clear()
    resp = await link(client, idp, "google", headers)
    assert not any(c.startswith("refresh_token=") for c in resp.headers.get_list("set-cookie"))


async def _oauth_only_account(client, idp, provider="google") -> dict:
    location(await run_flow(client, idp, provider))
    done = await client.post(
        "/api/auth/oauth/complete", json={"email": "solo@example.com", "username": "solo"}
    )
    assert done.status_code == 201
    return {"Authorization": f"Bearer {done.json()['access_token']}"}


async def test_last_login_method_cannot_be_removed(client, idp):
    headers = await _oauth_only_account(client, idp)
    methods = (await client.get("/api/users/me/login-methods", headers=headers)).json()
    assert methods["has_password"] is False

    resp = await client.delete("/api/users/me/identities/google", headers=headers)
    assert resp.status_code == 409 and resp.json()["detail"] == "last_login_method"

    # 連結第二個之後可以移除第一個，但最後一個仍然不行
    await link(client, idp, "line", headers)
    assert (await client.delete("/api/users/me/identities/google", headers=headers)).status_code == 200
    assert (await client.delete("/api/users/me/identities/line", headers=headers)).status_code == 409


async def test_identity_of_a_disabled_provider_does_not_count_as_a_login_method(
    client, idp, settings_env
):
    headers = await _oauth_only_account(client, idp)
    await link(client, idp, "line", headers)
    settings_env(LINE_LOGIN_CHANNEL_SECRET="")  # 站台停用 LINE 登入
    resp = await client.delete("/api/users/me/identities/google", headers=headers)
    assert resp.status_code == 409


async def test_initial_password_makes_password_login_usable(client, idp, db_session):
    headers = await _oauth_only_account(client, idp)
    short = await client.post(
        "/api/users/me/initial-password", json={"new_password": "short"}, headers=headers
    )
    assert short.status_code == 422

    resp = await client.post(
        "/api/users/me/initial-password", json={"new_password": PASSWORD}, headers=headers
    )
    assert resp.status_code == 200
    # 與改密碼相同：舊 token 失效，回應帶新的
    assert (await client.get("/api/auth/me", headers=headers)).status_code == 401
    fresh = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    assert (await client.get("/api/auth/me", headers=fresh)).status_code == 200

    login = await client.post("/api/auth/login", json={"username": "solo", "password": PASSWORD})
    assert login.status_code == 200
    assert (await client.delete("/api/users/me/identities/google", headers=fresh)).status_code == 200

    again = await client.post(
        "/api/users/me/initial-password", json={"new_password": "another-fake-pass"}, headers=fresh
    )
    assert again.status_code == 409
    logged = (await db_session.execute(
        select(AuditLog).where(AuditLog.action == "user.password_set")
    )).scalars().all()
    assert len(logged) == 1 and logged[0].meta is None


async def test_account_with_password_cannot_use_initial_password(client, idp):
    headers = await register(client, "alice")
    resp = await client.post(
        "/api/users/me/initial-password", json={"new_password": "another-fake-pass"}, headers=headers
    )
    assert resp.status_code == 409
    login = await client.post("/api/auth/login", json={"username": "alice", "password": PASSWORD})
    assert login.status_code == 200


# --- 節流 ------------------------------------------------------------------


async def test_repeated_failures_are_throttled(client, idp):
    idp.token_status = 400
    for _ in range(5):
        resp = await run_flow(client, idp, "google")
        assert location(resp).endswith("oauth_error=provider_error")
    blocked = await client.post("/api/auth/oauth/google/start", json={})
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    # 另一家不受影響（鍵含供應商），但同一來源的 IP 級距仍共用
    assert (await client.post("/api/auth/oauth/line/start", json={})).status_code == 200


async def test_callback_is_throttled_without_calling_the_provider(client, idp):
    idp.token_status = 400
    for _ in range(5):
        await run_flow(client, idp, "google")
    calls = len(idp.token_requests)

    # 被鎖之前就拿到的流程 cookie 也不能繼續
    flow = oauth_service.new_flow("google", mode="login")
    client.cookies.set("ims_oauth_flow", oauth_service.encode_flow(flow), path="/api/auth/oauth")
    resp = await callback(client, "google", flow.state)
    assert location(resp).endswith("/login?oauth_error=throttled")
    assert len(idp.token_requests) == calls


# --- LINE 登入 ↔ LINE 通知連結（Phase 54 × 55 整合） ------------------------


async def _line_links(db_session) -> list[tuple[str, bool]]:
    from app.models.external_channels import LineUserLink

    rows = (await db_session.execute(select(LineUserLink))).scalars().all()
    return [(row.line_user_id, row.verified_at is not None) for row in rows]


async def test_line_login_link_creates_verified_notification_link(client, idp, settings_env,
                                                                   db_session):
    settings_env(LINE_CHANNEL_SECRET="messaging-channel-secret")
    headers = await register(client, "alice")
    await link(client, idp, "line", headers)
    assert await _line_links(db_session) == [(LINE_UID, True)]


async def test_line_login_link_is_skipped_without_messaging_channel(client, idp, db_session):
    headers = await register(client, "alice")
    await link(client, idp, "line", headers)
    assert await _line_links(db_session) == []


async def test_google_login_never_touches_line_links(client, idp, settings_env, db_session):
    settings_env(LINE_CHANNEL_SECRET="messaging-channel-secret")
    headers = await register(client, "alice")
    await link(client, idp, "google", headers)
    assert await _line_links(db_session) == []


async def test_line_login_does_not_overwrite_a_code_verified_link(client, idp, settings_env,
                                                                  db_session):
    # 兩個 channel 若分屬不同 Provider，userId 不同；不能把綁定碼驗證過的連結換掉。
    from app.services import line_binding_service

    settings_env(LINE_CHANNEL_SECRET="messaging-channel-secret")
    headers = await register(client, "alice")
    user = (await db_session.execute(select(User))).scalar_one()
    await line_binding_service.link_line_user(
        db_session, user_id=user.id, line_user_id="U" + "9" * 32, verified=True
    )
    await link(client, idp, "line", headers)
    assert await _line_links(db_session) == [("U" + "9" * 32, True)]


async def test_line_login_upgrades_an_unverified_pasted_id(client, idp, settings_env, db_session):
    from app.services import line_binding_service

    settings_env(LINE_CHANNEL_SECRET="messaging-channel-secret")
    headers = await register(client, "alice")
    user = (await db_session.execute(select(User))).scalar_one()
    await line_binding_service.link_line_user(
        db_session, user_id=user.id, line_user_id="U" + "8" * 32, verified=False
    )
    await link(client, idp, "line", headers)
    db_session.expire_all()
    assert await _line_links(db_session) == [(LINE_UID, True)]
