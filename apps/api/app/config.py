from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


_DEFAULT_JWT_SECRET = "change-me-in-production-please"
#: 公開在 repo 裡的值：任何人都能拿來偽造登入。第二個是 `.env.example` 的範例。
_PUBLIC_JWT_SECRETS = {_DEFAULT_JWT_SECRET, "replace-with-openssl-rand-hex-32"}
_MIN_JWT_SECRET_BYTES = 32

#: AI 執行模式（Phase 35）：`live` 走真實供應商；`stub` 走確定性 stub 供應器。
AiProvider = Literal["auto", "gemini", "cloudflare"]
AiMode = Literal["live", "stub"]

#: 註冊模式（Phase 54）：`open` 任何人可註冊；`invite` 需要有效邀請（第一個帳號例外）。
RegistrationMode = Literal["open", "invite"]
SmtpSecurity = Literal["auto", "starttls", "ssl"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True, extra="ignore")

    app_name: str = "IMS v2 API"
    environment: str = Field(default="dev")
    database_url: str = Field(default="postgresql+asyncpg://ims:ims@localhost:5432/ims")
    log_format: Literal["json", "text"] | None = None
    log_level: str = "INFO"
    api_docs_enabled: bool | None = None
    jwt_secret: str = Field(default=_DEFAULT_JWT_SECRET)
    jwt_algorithm: str = "HS256"
    access_token_ttl_seconds: int = 60 * 15
    refresh_token_ttl_seconds: int = 60 * 60 * 24 * 7
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    media_dir: str = Field(default="/app/media")
    max_image_bytes: int = Field(default=10 * 1024 * 1024)  # 10 MB
    # Public web base URL (used for encoding QR codes and deep links)
    public_web_url: str = Field(default="http://localhost:3000")
    gemini_api_key: str = Field(default="")
    # 模型代號不寫死：Google 會定期停用舊模型（gemini-2.0-flash 已於 2026-06-01 關閉），
    # 以 GEMINI_MODEL 覆寫即可換代，不必改程式。預設為官方停用頁建議的替代模型。
    gemini_model: str = Field(default="gemini-3.6-flash")
    # AI 供應商：auto＝有 GEMINI_API_KEY 用 Gemini，否則用 Cloudflare Workers AI
    ai_provider: AiProvider = Field(default="auto")
    cloudflare_ai_account_id: str = Field(default="")
    cloudflare_ai_api_token: str = Field(default="")
    # 需要能看圖、讀得懂繁體中文的模型；比較結果見 docs/ai.md
    cloudflare_ai_model: str = Field(default="@cf/google/gemma-4-26b-a4b-it")
    # Phase 35：AI 模式開關（live/stub）；非 dev 環境不得啟用 stub
    ai_mode: AiMode = Field(default="live")
    # AI 每日配額（per-user，Asia/Taipei 換日；<= 0 表示不設限）
    ai_daily_quota: int = Field(default=50)
    # 剛好能編輯一個家庭的人「新建」根位置或根分類、而且請求沒有指定 household_id 時，
    # 是否預設與他的家庭共用（環境變數 SHARE_NEW_ROOTS_WITH_HOUSEHOLD）。
    # false → 一律預設私人。只影響之後新建的根節點，不會改動既有資料。
    share_new_roots_with_household: bool = Field(default=True)
    # Email (SMTP)
    smtp_host: str = Field(default="")
    smtp_port: int = Field(default=587)
    # 連線加密：starttls（先明文再升級，常見於 587）、ssl（一連上就是 TLS，常見於 465）、
    # auto（預設：465 用 ssl，其餘用 starttls）。兩種都驗證伺服器憑證。
    smtp_security: SmtpSecurity = Field(default="auto")
    smtp_user: str = Field(default="")
    smtp_password: str = Field(default="")
    smtp_from: str = Field(default="")
    # LINE Messaging API
    line_channel_access_token: str = Field(default="")
    # Phase 55：LINE webhook 簽章驗證用的 channel secret；未設定時 webhook 一律 503。
    line_channel_secret: str = Field(default="")
    # Phase 55：官方帳號的 Basic ID（如 @123abcde），僅用於介面顯示「加入好友」連結。
    line_bot_basic_id: str = Field(default="")
    # Telegram Bot
    telegram_bot_token: str = Field(default="")
    # Web Push (VAPID)
    vapid_public_key: str = Field(default="")
    vapid_private_key: str = Field(default="")
    vapid_email: str = Field(default="admin@example.com")
    # Phase 44 D12：webhook 出站預設只允許公網位址（防 SSRF）；自架要把 webhook
    # 指向 LAN 服務（Home Assistant／n8n）時由營運者明確開啟。仍只允許 http／https。
    webhook_allow_private_hosts: bool = Field(default=False)
    # Phase 54：註冊模式。未設定時一律 invite；公開註冊需明確設為 open。
    registration_mode: RegistrationMode | None = None
    # Phase 54：LINE Login（與 Messaging API 是不同的 channel；兩者都設定才啟用）
    line_login_channel_id: str = Field(default="")
    line_login_channel_secret: str = Field(default="")
    # Phase 54：Google OAuth 2.0 用戶端（兩者都設定才啟用）
    google_oauth_client_id: str = Field(default="")
    google_oauth_client_secret: str = Field(default="")
    # Phase 57：條碼外查（Open Food Facts／Open Library）會把條碼與本機對外 IP 送給第三方，
    # 預設關閉，由營運者明確開啟。關閉時仍可用家中既有紀錄帶入。
    barcode_external_lookup_enabled: bool = Field(default=False)
    # 外查 User-Agent 的聯絡資訊（網址或信箱）；留空則用專案網址。
    barcode_lookup_contact: str = Field(default="")

    @model_validator(mode="after")
    def _environment_defaults(self) -> "Settings":
        if self.log_format is None:
            self.log_format = "text" if self.environment == "dev" else "json"
        if self.api_docs_enabled is None:
            self.api_docs_enabled = self.environment == "dev"
        if self.registration_mode is None:
            # 安全預設：沒有明確設定就一律邀請制，不看 ENVIRONMENT——自架者常保留
            # ENVIRONMENT=dev 就對外開放。要公開註冊必須寫明 REGISTRATION_MODE=open。
            self.registration_mode = "invite"
        return self

    @model_validator(mode="after")
    def _ensure_production_secret(self) -> "Settings":
        if self.environment != "dev" and (
            self.jwt_secret in _PUBLIC_JWT_SECRETS or len(self.jwt_secret.encode()) < _MIN_JWT_SECRET_BYTES
        ):
            raise ValueError(
                "JWT_SECRET must be a private random value of at least 32 bytes outside dev "
                "(generate with `openssl rand -hex 32`)"
            )
        return self

    @model_validator(mode="after")
    def _ensure_stub_only_in_dev(self) -> "Settings":
        """Phase 35 D1：非 dev 環境不得啟用 stub（避免正式環境誤回假資料）。"""
        if self.environment != "dev" and self.ai_mode == "stub":
            raise ValueError(
                "AI_MODE=stub is only allowed in dev "
                "(stub responses are not real AI results)"
            )
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
