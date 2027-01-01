# Phase 54：邀請制註冊與 LINE／Google 登入

- **狀態**：✅ 實作完成（分支 `swarm/auth`，待主代理整合與瀏覽器驗證）
- **日期**：2027-01-01
- **基線**：`chore/deps-audit-windows-build`；Alembic head `0047`，本期新增 **`0048`**（`down_revision = "0047"`，整合時由主代理重新串接）
- **整合後更新（2027-01-02）**：Migration 串接為 `0047 → 0048 → 0049`。**D1 的預設值已改變**：`REGISTRATION_MODE` 未設定時在所有環境（含 `dev`）都是 `invite`，開放註冊需明確設為 `open`；`.env.example` 為 `REGISTRATION_MODE=invite`。註冊與邀請使用以 `pg_advisory_xact_lock` 序列化（`invite_service.lock_registration`）。個人存取權杖不能變更電子郵件（`403`）。LINE 登入成功後會在條件符合時自動建立 LINE 通知連結（兩個 channel 須同屬一個 Provider）。本文其餘內容保留實作當時的紀錄；「文件待補」已整合進 README、FEATURES、CHANGELOG、使用手冊與部署指南，現行行為以那些文件為準。
- **來源**：家庭自架、開放家人從外網連線（Cloudflare Tunnel）；帳號政策「僅限邀請」；登入可用 LINE 或 Google

---

## 目標與範圍

站台放到外網之後，「任何人都能註冊」不再可接受；家人也不想多記一組密碼。

- **做**：註冊模式（開放／邀請制）、管理員建立／列出／撤銷邀請、以 LINE 或 Google 登入、在設定裡連結／解除連結、以外部身分＋邀請建立帳號。
- **不做**：用 email 自動對應既有帳號、MFA／WebAuthn／CAPTCHA（維持 FEATURES 既有的「不做」）、LINE 推播與群組指令（Phase 55）、Apple／Facebook 等其他供應商、SSO 單一登出。

---

## 設計決策

### 註冊模式與邀請

- **D1 `REGISTRATION_MODE`**（`open`｜`invite`）。**未設定時：`ENVIRONMENT=dev` 為 `open`，其餘環境為 `invite`。**（整合後已改為一律 `invite`，見上方「整合後更新」。）
  - 理由：既有測試與 e2e（都在 dev）自由註冊，行為完全不變；正式環境忘了設定時走安全的那一邊。
  - 專案的 `.env.example` 目前是 `ENVIRONMENT=dev`，所以**要讓新安裝預設為邀請制，`.env.example` 必須明寫 `REGISTRATION_MODE=invite`**（見「文件待補」）。
- **D2 第一個帳號（bootstrap）**：invite 模式且 `users` 是空的 → 不需要邀請即可註冊，而且**直接成為管理員**（否則沒有人能建立邀請）。open 模式不變（第一個帳號不是管理員，沿用既有的「成為管理員」按鈕）。
- **D3 邀請**（`invites` 表）：期限（1–30 天，預設 7）、可用次數（1–50，預設 1）、備註、選填的家庭群組＋角色（`admin`／`editor`／`viewer`；建立者必須是該群組的擁有者或群組 admin，否則 `404`）。
  - token 是 `secrets.token_urlsafe(32)`（43 字元），**只存 SHA-256 與 6 字元辨識前綴**（同 PAT／清單分享），完整 token 只在建立的回應出現一次。
  - 使用邀請是一個條件式 `UPDATE … RETURNING`（未撤銷、未過期、尚有次數），**與建立帳號在同一個交易**：註冊失敗（email／帳號重複）時次數一起 rollback。
  - 撤銷是設 `revoked_at`（保留紀錄）。群組被刪除時邀請仍可註冊，只是不加入群組。
  - 稽核：`invite.created`／`invite.used`／`invite.revoked`，`meta` 只有前綴與設定，不含 token。
- **D4 邀請連結是 `/signup#invite=<token>`**：token 在網址片段，不會送到伺服器、不進 nginx log。前端讀到後存進 `sessionStorage` 並把片段從網址列移除；確認邀請（`POST /api/auth/invites/check`）與註冊都把 token 放在 **request body**。
- **D5 open 模式下的邀請**：可有可無；有帶就必須有效（用來指定加入的群組），無效回 `403 invite_invalid`。

### 外部登入（OpenID Connect 授權碼流程）

- **D6 供應商**：端點寫死（取自兩家的 `/.well-known/openid-configuration`，2027-01-01 核對），不在執行時探索。
  - LINE：`https://access.line.me/oauth2/v2.1/authorize`、`https://api.line.me/oauth2/v2.1/token`、JWKS `https://api.line.me/oauth2/v2.1/certs`，scope `openid profile`（email 要另外向 LINE 申請權限，本期不要求）。
  - Google：`https://accounts.google.com/o/oauth2/v2/auth`、`https://oauth2.googleapis.com/token`、JWKS `https://www.googleapis.com/oauth2/v3/certs`，scope `openid email profile`，帶 `prompt=select_account`（共用裝置時讓使用者選帳號）。
  - **client id 與 secret 都設定**、且 `PUBLIC_WEB_URL` 合格（見 D9）才算啟用；`GET /api/auth/options` 只列出啟用的。
- **D7 PKCE＋state＋nonce**：每次流程產生 `state`、`nonce`（各 `token_urlsafe(32)`）與 PKCE verifier（`token_urlsafe(64)`，S256）。這些連同模式、邀請 id、發起者放在 **`ims_oauth_flow` cookie**：HS256 簽章（金鑰由 `JWT_SECRET` 以 HMAC 衍生，**與 session token 的金鑰不同**，兩者無法互相冒用）、httpOnly、SameSite=Lax、非 dev 加 Secure、`Path=/api/auth/oauth`、10 分鐘。callback 必須同時有這個 cookie 與相符的 `state`，否則**不做任何外連**。不新增資料表。
- **D8 流程由 `POST`＋JSON 開始，再頂層 `GET` 導覽**：前端 `POST /api/auth/oauth/{provider}/start`（body 可帶 `invite_token`、`next`）取得授權網址，再 `window.location.assign`。nginx 的 CSP `form-action 'self'` 不受影響；邀請 token 與 Bearer 不會出現在網址。
- **D9 redirect URI 只從 `PUBLIC_WEB_URL` 組**：`{PUBLIC_WEB_URL}/api/auth/oauth/{provider}/callback`，不看 `Host`／`X-Forwarded-*`。`PUBLIC_WEB_URL` 必須是 https（dev 的 localhost 可 http）、不能有帳密／路徑／查詢字串，否則外部登入整個停用。callback 之後的導向也只會是 `PUBLIC_WEB_URL` 底下的固定頁面。
- **D10 ID token 驗證**（PyJWT＋`cryptography`，不新增依賴）：
  - 演算法與金鑰種類由伺服器決定，不信任 token 自稱：Google 只收 **RS256**（JWKS）；LINE 收 **HS256**（金鑰是 channel secret，官方文件：網頁登入回傳 HS256）與 **ES256**（JWKS，原生／LIFF）。JWK 的 `kty` 必須與演算法相符、`use` 必須是 `sig`。
  - `iss`（Google 接受 `https://accounts.google.com` 與 `accounts.google.com`）、`aud` = client id、有 `azp` 時必須是 client id、`exp`／`iat`（容忍 60 秒）、`nonce`（常數時間比對）、`sub` 非空。
  - JWKS 快取 1 小時；遇到沒看過的 `kid` 會重抓，但最快每分鐘一次（亂填 `kid` 不能逼伺服器一直外連）。
- **D11 身分表** `user_identities`：`(provider, subject)` 唯一 → `user_id`；每個帳號每家供應商最多一個（`(user_id, provider)` 唯一）。`email`／`display_name` 只供顯示。
  - **LINE 的 `subject` 就是 LINE userId**（`U`＋32 個十六進位字元）。LINE Login channel 與 Messaging API channel 在同一個 provider 底下時兩邊相同，Phase 55 可直接用：`oauth_service.line_user_id(session, user_id)`／`oauth_service.user_id_for_line(session, line_user_id)`，或 `SELECT subject FROM user_identities WHERE provider='line' AND user_id=…`。
- **D12 已連結 → 登入**：session 與密碼登入完全相同——callback 的回應設定 refresh cookie（`token_version` 照舊），導到 `/oauth/callback`；前端用 refresh cookie 呼叫 `/api/auth/refresh` 拿 access token。**網址上沒有任何 token。** 稽核 `auth.login`，`meta.method` 為供應商。停用的帳號 → `account_inactive`。
- **D13 未連結 → 只有「現在允許註冊」時才建立帳號，絕不以 email 比對**：
  - 流程帶有效邀請，或站台此刻不需要邀請（open 模式／invite 模式的第一個帳號）→ 把驗證過的身分放進 `ims_oauth_pending` cookie（同樣簽章、httpOnly、15 分鐘），導到 `/signup/complete`，由使用者**自己填帳號與 email**（Google 已驗證的 email 只是預填值）。`POST /api/auth/oauth/complete` 才建立帳號＋身分＋消耗邀請（同一個交易）。
  - 否則 → `not_linked`，訊息說明要用邀請連結，或先用密碼登入再到設定連結。
  - 不用 email 自動連結的理由：LINE 的 email 不一定驗證過；攻擊者只要在任一家供應商註冊受害者的 email 就能接管帳號。
- **D14 沒有密碼的帳號**：`password_hash` 存固定的 `!unusable`（不是合法的 Argon2 雜湊，`verify_password` 永遠回 False），不改 `users` 的結構。密碼登入對這種帳號同樣付一次 Argon2 成本（回應時間不洩漏差異）。之後可用 `POST /api/users/me/initial-password` 設定（只有沒密碼時可用；與改密碼一樣遞增 `token_version` 並重發 token），或走既有的「忘記密碼」。
- **D15 連結／解除連結**（設定 → 登入方式）：
  - 連結：`POST /api/users/me/identities/{provider}/link`（需登入 session）→ 流程 cookie 記住使用者與當時的 `token_version`；callback 時帳號被停用或 session 已被撤銷就作廢。外部身分已連到別的帳號 → `identity_in_use`。
  - 解除連結：移除後若沒有可用密碼、也沒有其他「站台仍啟用的供應商」的連結 → `409 last_login_method`。Postgres 上以 `SELECT … FOR UPDATE` 鎖住使用者列，兩個並行的解除連結不會都通過。
  - **這些端點與設定密碼只接受登入 session，不接受 API 權杖（PAT）**：否則一把 PAT 就能替自己加上完整的登入方式。
- **D16 節流**（沿用 Phase 43 的 `login_attempts`）：以「來源 IP＋用途」當帳號鍵——`oauth:{provider}:{ip}`（ID token 不合格、換 token 失敗、未連結、帳號停用）與 `invite:{ip}`（無效邀請；註冊、邀請檢查、OAuth 開始共用）。5 次／15 分鐘起鎖，另外仍受既有的 IP 級距限制。被鎖時 callback 不會呼叫供應商。
- **D17 log**：授權碼、ID token、state、nonce、secret、邀請 token 都不進 log（有測試）。API 的 access log 只記路徑不記查詢字串。

### 介面

- **D18 登入頁**：啟用的供應商各一個次要按鈕（「使用 LINE 登入」），放在密碼表單之下、以「或」分隔；失敗時後端導回 `/login?oauth_error=<固定代碼>`，頁面顯示對應訊息後把代碼從網址列移除。
- **D19 註冊頁**：需要邀請但沒有（或邀請無效）→ 不顯示表單，只說明如何取得邀請；有效 → 顯示「邀請有效（會加入哪個群組）」＋表單＋供應商按鈕；第一個帳號 → 提示會成為管理員。
- **D20 設定**：個人群組新增「登入方式」（`/settings/linked-accounts`）：密碼（已設定／尚未設定＋設定表單）、LINE、Google（連結／解除連結，最後一個方式不可解除並說明原因）。管理群組新增「邀請」（`/settings/invites`）：建立表單、只顯示一次的連結、邀請紀錄（狀態、次數、到期、群組）與撤銷。兩群組各 4 個入口（上限 6）。
- **D21 i18n**：全部在新的頂層命名空間 `oauth` 與 `invites`（zh-TW／en 同步）。設定首頁的入口標題因此不放在 `settings.index.pages`：`SettingsPageDef` 新增選填的 `messageKey`。

---

## 端點

| 方法與路徑 | 權限 | 說明 |
|---|---|---|
| `GET /api/auth/options` | 公開 | `{providers, registration_mode, invite_required}` |
| `POST /api/auth/invites/check` | 公開（節流） | body `{token}` → `{valid, group_name, expires_at}`，不消耗次數 |
| `POST /api/auth/register` | 公開 | 新增選填 `invite_token`；`403 invite_required`／`invite_invalid` |
| `POST /api/auth/oauth/{provider}/start` | 公開（節流） | body `{invite_token?, next?}` → `{authorization_url}`＋流程 cookie |
| `GET /api/auth/oauth/{provider}/callback` | 流程 cookie | 一律 `303` 導回網站（不在 OpenAPI） |
| `GET /api/auth/oauth/pending` | pending cookie | `{provider, display_name, suggested_email}` |
| `POST /api/auth/oauth/complete` | pending cookie | body `{email, username}` → 與註冊相同的 `TokenResponse` |
| `GET /api/users/me/login-methods` | 登入 session | `{has_password, identities, providers}` |
| `POST /api/users/me/identities/{provider}/link` | 登入 session | `{authorization_url}`＋流程 cookie |
| `DELETE /api/users/me/identities/{provider}` | 登入 session | `409 last_login_method` |
| `POST /api/users/me/initial-password` | 登入 session | body `{new_password}`；已有密碼 `409` |
| `GET /api/admin/invites` | 管理員 | 最近 200 筆 |
| `POST /api/admin/invites` | 管理員 | body `{note?, expires_in_days, max_uses, group_id?, group_role?}` → 含 `token`（僅此一次） |
| `DELETE /api/admin/invites/{id}` | 管理員 | 撤銷，`204` |

callback 導向：成功登入 `/oauth/callback[?next=…]`；待補資料 `/signup/complete`；連結成功 `/settings/linked-accounts?linked=<provider>`；失敗 `/login?oauth_error=<code>` 或 `/settings/linked-accounts?oauth_error=<code>`。代碼：`cancelled`、`invalid_state`、`provider_error`、`not_linked`、`invite_invalid`、`account_inactive`、`throttled`、`identity_in_use`、`already_linked`、`session_expired`。

`next` 只接受站內相對路徑（`/` 開頭、不是 `//`、沒有反斜線與控制字元），後端與前端各檢查一次。

## Migration `0048`

- `user_identities`：`id`、`user_id`（FK `users` CASCADE，索引）、`provider`、`subject`、`display_name`、`email`、`created_at`、`last_login_at`；唯一 `(provider, subject)`、`(user_id, provider)`。
- `invites`：`id`、`token_hash`（CHAR(64)，唯一）、`token_prefix`、`note`、`created_by`（FK `users` SET NULL）、`group_id`（FK `groups` SET NULL）、`group_role`、`expires_at`、`max_uses`、`use_count`、`revoked_at`、`last_used_at`、`created_at`。
- `users` 不變。`downgrade` 刪除兩張表。

---

## 明確不在本期範圍

- 以 email 自動連結既有帳號
- LINE 的 `bot_prompt`（登入時順便加官方帳號好友）——見「待主代理決定」
- 邀請的限時 viewer（既有群組邀請的 `viewer_hours`）
- 管理員代使用者解除連結
- 供應商端的登出／token 撤銷（我們不保存供應商的 access／refresh token）

---

## 驗證

- API（pytest，供應商以 `httpx.MockTransport` 假造、金鑰在測試裡臨時產生）：
  - `tests/test_invites.py`：預設值、bootstrap 管理員、需要／無效／過期／撤銷／用完、註冊失敗不扣次數、open 模式、管理權限、欄位上限、只存雜湊且 token 不進稽核與 log、群組加入與權限、群組被刪、檢查不消耗、節流。
  - `tests/test_oauth.py`：啟用條件、`PUBLIC_WEB_URL` 不合格即停用、授權請求參數與 PKCE、redirect URI 不看 `Host`、cookie 屬性、流程 cookie 不能當 session token、三種簽章（Google RS256、LINE HS256／ES256）登入、換 token 帶 verifier 與 client 憑證、`logout-all` 對 OAuth session 生效、`next` 過濾、沒有 cookie／state 不符／跨供應商／偽造 cookie、使用者取消、18 種不合格的 ID token、`alg=none`、alg 混淆、換 token 失敗、JWKS 不被亂填的 `kid` 逼著重抓、log 不含機密、未連結且需要邀請、email 相同也不連結、邀請註冊全流程（含群組與稽核）、Google email 只是預填、流程中邀請被撤銷、重複帳號不扣次數、bootstrap、停用帳號、PAT 被拒、連結／列出／解除、身分已被別人連結、發起連結後 session 被撤銷、最後一個方式不可移除、被停用的供應商不算、設定初始密碼、節流。
- Migration：PostgreSQL 16（一次性容器）`upgrade head → downgrade 0047 → upgrade head`；`alembic check` 對新表沒有差異。另以同一個資料庫跑過一次完整流程（bootstrap、邀請、LINE 註冊、Google 連結、解除連結的 `FOR UPDATE`、設定密碼）。
- Web（vitest）：供應商按鈕、登入頁錯誤代碼、註冊頁的邀請狀態、補資料表單、落地頁、登入方式面板、邀請面板、設定首頁入口、i18n 鍵一致。

## 實作結果

- API 新增測試 **96 個全過**（`test_invites.py` 20、`test_oauth.py` 76）；既有帳號相關測試（auth、admin、PAT、節流、密碼重設、個人資料、session 撤銷、群組、稽核、observability）**176 個全過**；`ruff check .` 零違規。未跑完整 API 套件（由主代理執行）。
- Web（於 `apps/web`）：`tsc --noEmit` 0 error；`eslint . --max-warnings 0` 通過；`vitest run` **1138 passed／1 failed（176 檔）**，唯一失敗是既有的 `lib/offline/engine-artifact.test.ts`（Windows 工作目錄為 CRLF 時產物逐位元組比對不符，與本期無關）。之後補上密碼頁的 3 個測試，受影響範圍（設定、登入、註冊、i18n，共 33 檔）重跑 **211 passed**。本期新增 9 個測試檔並擴充 3 個既有測試檔。
- 路由重構後重跑帳號相關 API 測試（含新測試）**184 passed**。
- `packages/api-types` 已在本機重新產生以通過型別檢查，**未提交**（由主代理在整合時重新產生）。新的前端程式都用手寫的介面型別，不依賴重新產生的型別。

## 未驗證的部分

- **沒有真實的 LINE／Google 憑證**：實際的同意畫面、兩家對 redirect URI 的比對、LINE 實際回傳的簽章演算法、Google 的 `prompt=select_account` 行為、真實 JWKS 的金鑰輪替都沒有實測。端點與驗證規則依兩家當天的官方文件與 discovery 文件寫成。
- **沒有開瀏覽器**：版面、手機寬度、鍵盤操作、暗色、以及「callback 導向後 cookie 是否如預期帶上」都待主代理驗證。特別要看：經 nginx 時 `Set-Cookie` 的 `Path=/api/auth/oauth` 與 SameSite=Lax 在從供應商導回的頂層導覽上確實送出。
- 沒有跑 `next build` 與 Playwright e2e。

---

## 待主代理決定

1. **nginx access log 會記下 callback 的查詢字串**（`code`、`state`）。授權碼是一次性的，而且沒有 PKCE verifier（在 httpOnly cookie）與 client secret 就換不到 token，所以外洩也無法使用；但建議在 `nginx/default.conf` 對 `location /api/auth/oauth/` 關閉 access log 或改用不含 `$args` 的格式。我不能改 `nginx/`。
2. **`.env.example` 要不要預設 `REGISTRATION_MODE=invite`**（使用者選的是「僅限邀請」，建議要）。既有部署升級後若 `ENVIRONMENT=dev` 且沒設定，仍是 open。
3. **LINE `bot_prompt`**：Phase 55 若希望家人登入時順便加官方帳號好友，可在 `oauth_providers.PROVIDERS["line"].extra_authorize_params` 加 `("bot_prompt", "normal")`（LINE Login channel 要先連結該官方帳號）。
4. **invite 模式下既有站台沒有管理員時**：仍靠既有的「成為管理員」按鈕（任何已登入者都可按）。是否要在 invite 模式收緊，屬於既有行為，本期未動。
5. `DESIGN.md §7.1` 的設定群組清單（個人／管理）要補上「登入方式」「邀請」。

---

## 文件待補

以下檔案我不能改，文字請主代理整合時放入。

### `.env.example`（新增）

```dotenv
# ── 註冊與外部登入（Phase 54） ─────────────────────────────
# 註冊模式：open＝任何人可註冊；invite＝需要管理員發的邀請連結。
# 未設定時 ENVIRONMENT=dev 為 open，其餘為 invite。放到外網請用 invite。
# invite 模式下，資料庫還沒有任何帳號時，第一個註冊的人不需要邀請並直接成為管理員。
REGISTRATION_MODE=invite

# LINE Login（LINE Developers Console → 建立「LINE Login」channel；與 Messaging API 是不同的 channel，
# 但請放在同一個 Provider 底下，兩邊的 userId 才會相同）。兩個都填才會出現「使用 LINE 登入」。
# Callback URL 請填：{PUBLIC_WEB_URL}/api/auth/oauth/line/callback
LINE_LOGIN_CHANNEL_ID=
LINE_LOGIN_CHANNEL_SECRET=

# Google 登入（Google Cloud Console → API 和服務 → 憑證 → OAuth 用戶端 ID，類型「網頁應用程式」）。
# 兩個都填才會出現「使用 Google 登入」。
# 已授權的重新導向 URI 請填：{PUBLIC_WEB_URL}/api/auth/oauth/google/callback
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
```

並在既有的 `PUBLIC_WEB_URL` 說明補一句：外部登入的 callback 網址由它決定，必須是家人實際連線的 https 網址（只有 `ENVIRONMENT=dev` 的 `http://localhost` 例外）；不是 https、或帶有路徑／帳密時，LINE／Google 登入會自動停用。

### 環境變數一覽（`README.md`／`Deployment_Guide_zh-TW.md`／`docs/ARCHITECTURE.md`）

| 變數 | 預設 | 說明 |
|---|---|---|
| `REGISTRATION_MODE` | `invite`（整合後；原設計為 dev：`open`、其餘：`invite`） | 註冊模式 |
| `LINE_LOGIN_CHANNEL_ID` | 空 | LINE Login channel ID |
| `LINE_LOGIN_CHANNEL_SECRET` | 空 | LINE Login channel secret（同時是網頁登入 ID token 的 HS256 金鑰） |
| `GOOGLE_OAUTH_CLIENT_ID` | 空 | Google OAuth 用戶端 ID |
| `GOOGLE_OAUTH_CLIENT_SECRET` | 空 | Google OAuth 用戶端密鑰 |
| `PUBLIC_WEB_URL` | 既有 | 現在也決定 OAuth 的 redirect URI 與登入後的導向 |

### `docker-compose.yml`

`api` 服務用 `env_file: .env`，新變數不需要另外列在 `environment`。

### `nginx/`

見「待主代理決定」第 1 點。CSP 不需要調整（沒有表單送到站外；前端只做頂層 `GET` 導覽）。

### `FEATURES.md`（帳號與登入一節）

- 註冊模式：開放或邀請制（`REGISTRATION_MODE`）。邀請制下第一個帳號直接成為管理員。
- 邀請：管理員在「設定 → 邀請」建立連結（期限 1–30 天、可用 1–50 次、可指定註冊後加入的家庭群組與角色），可撤銷；連結只顯示一次，伺服器只保存雜湊。
- 以 LINE 或 Google 登入（授權碼流程＋PKCE）。第一次使用需要邀請連結，或先用密碼登入後在「設定 → 登入方式」連結。不會用 email 自動對應既有帳號。
- 登入方式管理：連結／解除連結 LINE、Google；以外部登入建立的帳號可以之後再設定密碼；不能移除最後一個可用的登入方式。
- 「不做」維持：CAPTCHA／MFA／WebAuthn。

### `User_Manual_zh-TW.md`

- **邀請家人**：設定 → 邀請 → 填備註（例如「給媽媽」）、選要加入的家庭群組 → 建立 → 複製連結傳給家人。連結只會顯示一次；過期或用完就再建立一個。
- **家人第一次登入**：打開邀請連結 → 選「使用 LINE 建立帳號」或「使用 Google 建立帳號」（或填帳號密碼）→ 設定帳號名稱與 email → 完成。之後在登入頁按同一個按鈕即可。
- **已經有帳號想改用 LINE／Google 登入**：先用密碼登入 → 設定 → 登入方式 → 連結。
- **看到「這個帳號尚未連結」**：代表這個 LINE／Google 還沒對應到 IMS 帳號，請用邀請連結，或照上一點連結。

### `CHANGELOG.md`

- 新增：邀請制註冊（`REGISTRATION_MODE`）、管理員邀請管理、LINE／Google 登入與帳號連結、以外部登入建立的帳號可後續設定密碼。
- 資料庫：Alembic `0048`（`user_identities`、`invites`）。
- 相容性：`ENVIRONMENT` 不是 `dev` 且未設定 `REGISTRATION_MODE` 的部署，升級後註冊改為需要邀請；要維持開放註冊請設 `REGISTRATION_MODE=open`。

### `DOCS_INDEX.md`

- 新增本文件：`docs/plans/2027-01-01-phase54-oauth-invite.md`。
