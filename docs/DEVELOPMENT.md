# 開發指南（v2）

## 環境與依賴

使用 uv（會自行取得 Python 3.13）、Node.js 22、pnpm 9.12.0；整合環境使用 Docker Compose。Python 與 workspace 依賴分別以 `apps/api/uv.lock` 與根目錄 `pnpm-lock.yaml` 為準。只想把服務跑起來不需要 Python／Node.js，見[部署指南](../Deployment_Guide_zh-TW.md)。

在 repo 根目錄執行：

```bash
make install
cp .env.example .env
# 編輯 .env：資料庫密碼、JWT_SECRET 與所需整合設定
make up
# http://localhost/；API 規格：http://localhost/api/docs
```

`make up` 只建置並啟動 Compose，使用版本庫裡已提交的 api-types；改過 API schema 要先 `make gen-types`（見下方）。API 容器啟動時自動遷移至 head（目前 `0056`）。停止服務用 `make down`，日誌用 `make logs`，狀態用 `make ps`。

### 指令入口：make 與 ims.ps1

Makefile 的 Python 指令一律透過 `uv run --frozen --extra test` 執行，不寫死 `.venv/bin`，Linux、macOS 與 Windows（Git Bash＋make）都能用。沒有 `make` 的 Windows 主機用 `scripts/ims.ps1`，目標名稱與行為相同，支援 Windows PowerShell 5.1 與 PowerShell 7：

```powershell
./scripts/ims.ps1 help
./scripts/ims.ps1 install
./scripts/ims.ps1 up            # 或 up-tunnel
./scripts/ims.ps1 test-api tests/test_jobs_service.py   # 多餘的參數會傳給 pytest
./scripts/ims.ps1 gen-types
```

| 目標 | make | ims.ps1 |
|------|------|---------|
| `install`、`dev`、`up`、`up-tunnel`、`down`、`ps`、`logs` | ✓ | ✓ |
| `migrate`、`gen-types`、`test`、`test-api`、`test-web`、`typecheck`、`lint`、`e2e` | ✓ | ✓ |
| `backup`、`backup-verify` | ✓ | ✓ |
| `audit` | ✓ | — |
| `fix-eol` | — | ✓ |

新增目標時兩邊一起改。`ims.ps1` 刻意只用 ASCII：Windows PowerShell 5.1 會以系統字碼頁讀取沒有 BOM 的腳本。

### Windows

- **行尾**：`.gitattributes` 規定所有文字檔在 index 與工作目錄都是 LF，不受 `core.autocrlf` 影響。在加入 `.gitattributes` 之前取出的工作目錄仍是 CRLF，請在沒有未提交變更時執行 `./scripts/ims.ps1 fix-eol`（等同 `git rm --cached -r -q .` 後 `git reset --hard`）。會受 CRLF 影響的檔案：`apps/web/public/offline-engine.js`（`engine-artifact.test.ts` 逐位元組比對）、`scripts/backup.sh` 與 `nginx/`（以 bind mount 進 Linux 容器）。
- **編碼**：Windows 的 Python 以系統字碼頁（如 cp950）寫 stdout。Makefile 與 `ims.ps1` 都設了 `PYTHONUTF8=1`；`ims.ps1 gen-types` 以位元組重導向寫出 `openapi.json`，不要改成 PowerShell 的 `>`（5.1 會寫成 UTF-16，7 會依主控台字碼頁轉碼）。直接執行 pytest 時建議同樣設 `PYTHONUTF8=1`。
- **本機指令**：下方範例的 `.venv/bin/uvicorn` 在 Windows 是 `.venv\Scripts\uvicorn.exe`；用 `uv run uvicorn ...` 則各平台相同。
- **Next.js**：`next dev`／`next build` 在部分 Windows 環境需要 `NEXT_TELEMETRY_DISABLED=1`。
- **時區資料**：Windows 沒有系統時區資料庫，`apps/api` 在 Windows 另外安裝 `tzdata`；出現 `ZoneInfoNotFoundError` 時重新執行 `./scripts/ims.ps1 install`。
- Docker Desktop 安裝與啟動的問題見部署指南的[疑難排解](../Deployment_Guide_zh-TW.md#疑難排解)。

### 外部服務與設定

新功能用到的環境變數與預設值（完整說明見[部署指南](../Deployment_Guide_zh-TW.md#環境設定)）：

| 功能 | 變數 | 未設定時 |
|------|------|----------|
| 註冊模式 | `REGISTRATION_MODE` | `invite` |
| LINE／Google 登入 | `LINE_LOGIN_CHANNEL_ID`／`_SECRET`、`GOOGLE_OAUTH_CLIENT_ID`／`_SECRET` | 不顯示登入按鈕 |
| LINE 官方帳號 | `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_BOT_BASIC_ID` | webhook 回 `503`，綁定碼與群組功能顯示未設定 |
| 條碼外部查詢 | `BARCODE_EXTERNAL_LOOKUP_ENABLED`、`BARCODE_LOOKUP_CONTACT` | 不外查，只用家中紀錄 |

電子發票 QR 匯入與財產清冊匯出不需要設定。測試一律以替身取代 LINE、Google、Open Food Facts 與 Open Library，不會對外連線。

### 建立第一個帳號

註冊模式由 `REGISTRATION_MODE` 決定，未設定時在所有環境（含 `dev`）都是 `invite`；`.env.example` 也是 `invite`。

1. 開啟 Web 的 `/`，會轉到 `/login`。資料庫沒有任何帳號時，登入頁顯示「建立第一個帳號」；按下或直接開啟 `/signup`，頁面顯示「這是本站的第一個帳號，建立後會成為管理員。」，不需要邀請。
2. 填寫電子郵件、使用者名稱與密碼。建立成功後會自動登入並開啟首頁（`/dashboard`），該帳號即為管理員。日後請用使用者名稱與密碼登入。
3. 之後的帳號需要邀請：管理員在「設定 › 邀請」建立連結（`/signup#invite=<token>`）。開發時要反覆建立測試帳號、或執行會自行註冊帳號的 e2e，請在 `.env` 設 `REGISTRATION_MODE=open` 後重新 `make up`。

也可呼叫 `POST /api/auth/register`，以 JSON 傳送 `email`、`username` 與 `password`，邀請制下另帶 `invite_token`（缺少回 `403 invite_required`，失效回 `403 invite_invalid`）。`GET /api/auth/options` 回傳目前的註冊模式、是否為第一個帳號與已啟用的第三方登入。Compose 的 API 走站台 HTTP 入口 `http://localhost/api/auth/register`，獨立執行 API 時使用 `http://localhost:8000/api/auth/register`。登入 API 為 `POST /api/auth/login`，JSON 欄位為 `username` 與 `password`。`POST /api/auth/bootstrap-admin` 保留給升級前就存在、但沒有任何管理員的資料庫。

LINE／Google 登入只在 `PUBLIC_WEB_URL` 為 https 時啟用，唯一的例外是 `ENVIRONMENT=dev` 且主機為 `localhost`／`127.0.0.1`／`::1`。本機要試第三方登入，需自備測試用的 OAuth 用戶端並把回呼網址登記為 `{PUBLIC_WEB_URL}/api/auth/oauth/{line|google}/callback`；自動化測試以模擬的授權伺服器進行，不需要真實憑證。

## 本機 API 與 Web

本機開發需另外提供可連線的 PostgreSQL 16；Compose 的資料庫沒有對主機發佈 port，不能直接把 `.env.example` 的 `postgres` hostname 當成本機連線。以下假設本機資料庫已建立，請換成實際帳密。

```bash
# 終端一：repo 根目錄
export DATABASE_URL='postgresql+asyncpg://ims:your-password@localhost:5432/ims'
export JWT_SECRET='replace-with-a-random-secret-at-least-32-bytes'
export ENVIRONMENT=dev
export MEDIA_DIR="$PWD/media"
export CORS_ORIGINS='["http://localhost:3000"]'
make migrate
cd apps/api
.venv/bin/uvicorn app.main:app --reload --port 8000 --no-access-log
```

API 的 Settings 讀取執行目錄下的 `.env`，不會自動載入 repo 根目錄的 `.env`；上述 shell 環境變數可直接傳給 API。其他整合設定以 `apps/api/app/config.py` 為準。

```bash
# 終端二：repo 根目錄
make gen-types
NEXT_PUBLIC_API_BASE=http://localhost:8000/api make dev
# http://localhost:3000/
```

`make dev` 啟動 Web；API 需在另一個終端執行。API 文件在 `http://localhost:8000/api/docs`。

## Schema 與型別同步

API schema 異動後，在 repo 根目錄執行 `make gen-types`（Windows：`./scripts/ims.ps1 gen-types`）並提交 `packages/api-types/` 的變更；`make up` 與 Web image 建置直接使用已提交的型別。此指令以 `uv run` 匯出 OpenAPI，再執行 `pnpm --filter @ims/api-types gen:types`。資料庫異動需在 `apps/api/alembic/versions/` 新增 migration，並驗證升降版；`make migrate` 對目前 `DATABASE_URL` 執行 `alembic upgrade head`。

## 離線重放引擎同步

修改 `apps/web/lib/offline/engine.ts` 後，在 repo 根目錄執行 `pnpm --filter @ims/web gen:offline-engine`，以 `scripts/build-offline-engine.mjs` 重新產生供 service worker 使用的 `apps/web/public/offline-engine.js`。產物需與原始碼一起提交進版本庫；測試會檢查兩者是否同步。

## 驗證入口

```bash
make test-api
make test-web
make typecheck
make lint
pnpm --filter @ims/web build
make e2e
make audit
```

- `make test` 串接 API 與 Web 單元測試。API 測試使用每個 test 獨立的 in-memory SQLite，不需正式資料庫。
- Phase 52 基線（2026-11-14）：API **1593 passed**；Web **1034 passed（160 檔）**（Node 22 與 Node 24 皆通過）；typecheck 0 error、lint 0 warning。這些數字是當時回報的基線，不代表目前的結果。
- Phase 59 與實測修正合併後（2027-01-02）：API pytest **2150 passed**（後端分支）；Web vitest **209 個檔、1595 個測試通過**；`next build` 通過；Alembic head 為 `0051`，`0050` 與 `0051` 已在 PostgreSQL 16 上以還原的測試資料副本驗證升降版。瀏覽器端到端測試的結果與各 Phase 的指定範圍結果見 [CHANGELOG](../CHANGELOG.md)。
- Phase 52 當時，主代理以 Docker Compose 重建完整 stack（PostgreSQL），Playwright chromium 跑 `tests/offline-edit.spec.ts` 五個情境：離線修改後自動同步（1280px／375px）、API 修改造成衝突後選「用我的版本」、離線刪除後 API 為 `404`、關閉分頁後以 CDP 觸發 `sync` 事件由 service worker 送出。完整 e2e 結果：**104 passed／1 skipped**（Docker Compose 完整 stack，chromium）。
- 背景同步排程尚未實測：測試 Chromium 的 `sync.register` 回報 disabled，僅驗證 `sync` 事件發生後的處理；未驗證恢復連線時瀏覽器自行觸發，也未在真實 Android Chrome 實測。
- e2e 需要已啟動的完整服務與 Playwright 瀏覽器；預設網址為 `http://localhost`，可透過 `E2E_BASE_URL` 覆寫。測試會自行註冊帳號，部分規格會以 SQL 預置前置狀態，必須用 `E2E_COMPOSE_PROJECT` 指定受測的 Compose 專案（`docker-compose.yml` 的名稱固定是 `ims-v2`，和正式部署同名；同一台機器上有正式服務時請用 `docker compose -p <名稱>` 另起一組），未設定時測試會停下來。服務需以 `REGISTRATION_MODE=open` 啟動，並建議設 `SCHEDULER_ENABLED=false`、`BACKUP_ENABLED=false`（CI 的 e2e job 即如此設定）。AI 成功情境另需 dev API 使用 `AI_MODE=stub`，再執行 `E2E_AI_STUB=1 pnpm --filter @ims/web test:e2e --project=ai-stub`。
- `make audit` 會稽核 Python lockfile 與 Node 正式依賴，需要網路；`make lint` 同時執行 API ruff（F＋E9）與 Web ESLint。Web 為 ESLint 10 flat config（`apps/web/eslint.config.mjs`），指令是 `eslint . --max-warnings 0`；樣式為 Tailwind CSS 4（`@tailwindcss/postcss`，設定仍在 `apps/web/tailwind.config.ts`）。
- pre-commit 僅保留空白、檔尾、YAML／JSON／TOML、merge conflict、大檔案與換行格式檢查。

完整 targets 見 `make help` 或 `./scripts/ims.ps1 help`。架構見[系統架構](ARCHITECTURE.md)，排程見[排程與到期提醒](scheduling.md)。

## 部署設定與 CI

Compose 另有 `scheduler`（內建排程，`apps/api/scripts/scheduler.py`）與 `backup`（每日線上備份，`scripts/backup.sh`）兩個常駐服務，以及 `tunnel` profile 的 `cloudflared`。跑 e2e 或需要可重現的資料時，在 `.env` 設 `SCHEDULER_ENABLED=false`、`BACKUP_ENABLED=false`，避免排程器在測試中途執行 job。nginx 有兩個入口（`:80` 直接連線、`:8080` 受信任代理），共用 `nginx/snippets/ims-app.conf`；新增 location 或標頭改那個檔案，兩個入口才會一致。細節見[部署指南](../Deployment_Guide_zh-TW.md)。

Compose 已移除 Redis／worker，API runtime 以非 root 執行，Web 與 nginx 等待 `/api/health/ready` 的 DB 探針通過；`/api/health` 保留純 liveness。API 文件頁與 schema 路由僅在 dev 預設開啟，可用 `API_DOCS_ENABLED=true|false` 覆寫；`make gen-types` 直接匯出 schema，不受關閉影響。

`LOG_FORMAT` 留空時 dev 用 text、非 dev 用 JSON，`LOG_LEVEL` 預設 INFO。請求以 `X-Request-ID` 串接日誌；只接受 `[A-Za-z0-9._-]{1,64}`，不合格重新產生。Access log 不記 query string、body、認證 header 或 cookie，並略過 health 探針。nginx 的 CSP 限制同源外送，Permissions-Policy 允許同源相機；HSTS 只在受信任代理入口 `:8080` 回傳，`:80` 不理會請求帶來的 `X-Forwarded-Proto`。nginx 的 access log 使用 `ims` 格式，只記路徑，不記 query string 與 Referer。詳見[部署指南](../Deployment_Guide_zh-TW.md)。

API CI 以 `uv sync --frozen --extra test` 安裝，執行 ruff、pytest、`pytest evals/ -q`，並用 `DATABASE_URL` 指向 job 的 PostgreSQL，跑 `upgrade head → downgrade -1 → upgrade head`。e2e job 在完整 Compose 跑 chromium（單 worker），再以 `AI_MODE=stub` 重啟 API、`E2E_AI_STUB=1` 跑 ai-stub；失敗保存 test-results 與 compose logs。該 job 複製 `.env.example` 後把 `REGISTRATION_MODE` 改為 `open`、`SCHEDULER_ENABLED` 與 `BACKUP_ENABLED` 改為 `false`。Phase 53–58 對 CI 的修改尚未在 GitHub Actions 上實際執行，不能以 YAML 靜態檢查代替驗證。
