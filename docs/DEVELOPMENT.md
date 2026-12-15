# 開發指南（v2）

## 環境與依賴

使用 Python 3.13、uv、Node.js 22、pnpm 9.12.0；整合環境使用 Docker Compose。Python 與 workspace 依賴分別以 `apps/api/uv.lock` 與根目錄 `pnpm-lock.yaml` 為準。

在 repo 根目錄執行：

```bash
make install
cp .env.example .env
# 編輯 .env：資料庫密碼、JWT_SECRET 與所需整合設定
make up
# http://localhost/；API 規格：http://localhost/api/docs
```

`make up` 會先匯出 OpenAPI、產生 api-types，再建置並啟動 Compose。API 容器啟動時自動遷移至 head（目前 `0047`）。停止服務用 `make down`，日誌用 `make logs`。

### 建立第一個帳號

1. 開啟 Web 的 `/login`，選「建立帳號」進入 `/signup`。
2. 填寫電子郵件、帳號與密碼。建立成功後會自動登入並開啟儀表板。日後請用帳號名稱與密碼登入。
3. 若系統尚無管理員，在「設定」選「成為首位管理員」。

也可呼叫 `POST /api/auth/register`，以 JSON 傳送 `email`、`username` 與 `password`。Compose 的 API 走站台 HTTP 入口 `http://localhost/api/auth/register`，獨立執行 API 時使用 `http://localhost:8000/api/auth/register`。登入 API 為 `POST /api/auth/login`，JSON 欄位為 `username` 與 `password`。管理員初始化 API 為 `POST /api/auth/bootstrap-admin`。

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

API schema 異動後，在 repo 根目錄執行 `make gen-types`。此指令使用 `apps/api/.venv/bin/python` 匯出 OpenAPI，再執行 `pnpm --filter @ims/api-types gen:types`。資料庫異動需在 `apps/api/alembic/versions/` 新增 migration，並驗證升降版；`make migrate` 對目前 `DATABASE_URL` 執行 `alembic upgrade head`。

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
- Phase 52 基線（2026-11-14）：API **1593 passed**；Web **1034 passed（160 檔）**（Node 22 與 Node 24 皆通過）；typecheck 0 error、lint 0 warning。沒有新增 migration，Alembic head 仍為 `0033`。這些數字是已回報的基線，不代表每次執行的結果。
- 主代理以 Docker Compose 重建完整 stack（PostgreSQL），Playwright chromium 跑 `tests/offline-edit.spec.ts` 五個情境：離線修改後自動同步（1280px／375px）、API 修改造成衝突後選「用我的版本」、離線刪除後 API 為 `404`、關閉分頁後以 CDP 觸發 `sync` 事件由 service worker 送出。完整 e2e 結果：**104 passed／1 skipped**（Docker Compose 完整 stack，chromium）。
- 背景同步排程尚未實測：測試 Chromium 的 `sync.register` 回報 disabled，僅驗證 `sync` 事件發生後的處理；未驗證恢復連線時瀏覽器自行觸發，也未在真實 Android Chrome 實測。
- e2e 需要已啟動的完整服務與 Playwright 瀏覽器；預設網址為 `http://localhost`，可透過 `E2E_BASE_URL` 覆寫。AI 成功情境另需 dev API 使用 `AI_MODE=stub`，再執行 `E2E_AI_STUB=1 pnpm --filter @ims/web test:e2e --project=ai-stub`。
- `make audit` 會稽核 Python lockfile 與 Node 正式依賴，需要網路；`make lint` 同時執行 API ruff（F＋E9）與 Web ESLint。Web 為 ESLint 10 flat config（`apps/web/eslint.config.mjs`），指令是 `eslint . --max-warnings 0`；樣式為 Tailwind CSS 4（`@tailwindcss/postcss`，設定仍在 `apps/web/tailwind.config.ts`）。
- pre-commit 僅保留空白、檔尾、YAML／JSON／TOML、merge conflict、大檔案與換行格式檢查。

完整 targets 見 `make help`。架構見[系統架構](ARCHITECTURE.md)，排程見[排程與到期提醒](scheduling.md)。

## 部署設定與 CI

Compose 已移除 Redis／worker，API runtime 以非 root 執行，Web 與 nginx 等待 `/api/health/ready` 的 DB 探針通過；`/api/health` 保留純 liveness。API 文件頁與 schema 路由僅在 dev 預設開啟，可用 `API_DOCS_ENABLED=true|false` 覆寫；`make gen-types` 直接匯出 schema，不受關閉影響。

`LOG_FORMAT` 留空時 dev 用 text、非 dev 用 JSON，`LOG_LEVEL` 預設 INFO。請求以 `X-Request-ID` 串接日誌；只接受 `[A-Za-z0-9._-]{1,64}`，不合格重新產生。Access log 不記 query string、body、認證 header 或 cookie，並略過 health 探針。nginx 的 CSP 限制同源外送，Permissions-Policy 允許同源相機；HSTS 僅在前置代理帶入 HTTPS header 時回傳，詳見[部署指南](../Deployment_Guide_zh-TW.md)。

API CI 以 `uv sync --frozen --extra test` 安裝，執行 ruff、pytest、`pytest evals/ -q`，並用 `DATABASE_URL` 指向 job 的 PostgreSQL，跑 `upgrade head → downgrade -1 → upgrade head`。新增 e2e job 在完整 Compose 跑 chromium（單 worker），再以 `AI_MODE=stub` 重啟 API、`E2E_AI_STUB=1` 跑 ai-stub；失敗保存 test-results 與 compose logs。這些部署流程本輪尚未實跑，不能以 YAML 靜態檢查代替驗證。
