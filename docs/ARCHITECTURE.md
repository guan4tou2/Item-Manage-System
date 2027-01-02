# 系統架構（v2）

IMS v2 是 pnpm workspace monorepo。Web 使用 Next.js 16 App Router、React、Tailwind CSS 與 next-intl；API 使用 Python 3.13、FastAPI、Pydantic v2 與 SQLAlchemy async。正式資料庫為 PostgreSQL 16，Alembic migration 目前到 `0056`。

## 程式碼分工

| 路徑 | 責任 |
|------|------|
| `apps/api/app/routes/` | HTTP 路由、認證依賴與請求／回應介面 |
| `apps/api/app/services/` | 物品、通知、AI、排程等業務邏輯 |
| `apps/api/app/repositories/` | 資料存取 |
| `apps/api/app/models/`、`schemas/` | SQLAlchemy model 與 Pydantic schema |
| `apps/api/alembic/` | 資料庫遷移 |
| `apps/web/` | Web 介面、API client、PWA 與前端測試 |
| `packages/api-types/` | OpenAPI 匯出資料與產生的 TypeScript 型別 |
| `apps/api/scripts/scheduler.py` | 內建排程器（`scheduler` 服務） |
| `scripts/backup.sh`、`scripts/service_backup.py` | 每日線上備份（`backup` 服務）與停機備份／還原工具 |
| `scripts/ims.ps1`、`Makefile` | Windows 與 Linux／macOS 的指令入口 |
| `nginx/` | Compose 的 HTTP 入口：`default.conf` 定義兩個 listener，`snippets/ims-app.conf` 為共用設定 |

## Web 介面的結構（Phase 59）

Web 路徑以 `apps/web/` 為起點。設計規則見根目錄的 [DESIGN.md](../DESIGN.md)，介面用語見[用語表](design/glossary.md)，各工作流的交接筆記在 [`design/redesign-notes/`](design/redesign-notes)。

| 部分 | 位置 | 說明 |
|------|------|------|
| 外殼與導覽 | `components/shell/` | `nav-items.ts` 是入口清單的唯一來源；`app-header.tsx` 是桌面頁首（1024px 以上，放不下的入口以量測收進「更多」）；`mobile-bar.tsx` 是手機底部五格；`mobile-nav.tsx` 是左側選單 |
| 共用區塊 | `components/common/` | `block-state.tsx`（載入、空白、錯誤與重試）、`list-row.tsx`（單列清單）、`back-link.tsx`、`undo-toast.ts`（可復原的提示）、`error-summary.tsx`（表單錯誤摘要）、`section-nav.tsx`（同頁分區，狀態寫入網址）、`connection-banner.tsx` 與 `use-auto-retry.ts`（連線橫幅與自動重試）、`chart-colors.ts` |
| 格式 | `lib/format/` | `date.ts`（日期與時間，一律 `Asia/Taipei`）、`quantity.ts`、`currency.ts`、`period.ts` |
| 登入後返回 | `lib/auth/return-path.ts` | 產生與驗證 `/login?next=`，只接受站內路徑 |
| 首頁 | `app/(app)/dashboard/`、`components/dashboard/` | 到期、低庫存、借出中、最近活動各一個區塊；`first-run.tsx` 與 `welcome-setup.tsx` 是全新帳號的畫面 |
| 物品 | `app/(app)/items/`、`components/items/` | `item-form.tsx` 表單、`item-draft.ts` 未儲存內容的保存、`image-upload.tsx` 上傳前檢查與縮圖、`items-table.tsx` 桌面表格 |
| 位置、分類與標籤 | `app/(app)/locations/`、`app/(app)/settings/taxonomy/`、`components/taxonomy/` | `locations-panel.tsx`、`categories-panel.tsx`；`sharing.tsx` 處理家庭共用的標示與錯誤；`/categories` 只轉址 |
| 設定 | `app/(app)/settings/`、`components/settings/` | `settings-nav.ts` 定義六個群組與各頁的權限；管理員頁面以 `admin-only.tsx` 把關 |
| 盤點 | `app/(app)/stocktakes/`、`components/stocktakes/` | `stocktakes-list.tsx` 是清單與開始表單，`stocktake-run.tsx` 是 `/stocktakes/[id]` 的盤點畫面 |
| API client | `lib/api/client.ts` | 讀取請求預設 12 秒逾時；`401` 時換發權杖並重試一次 |

## 家庭功能分工

| 使用情境 | Web 入口 | API 與資料 |
| --- | --- | --- |
| 首頁、快速輸入與掃描 | `components/home/household-search.tsx`、`quick-record.tsx`、`components/scan/` | `routes/living.py` 查詢候選，確認後沿用 `inventory_service` 或物品版本檢查 |
| 家庭頁、裝置與資產 | `app/(app)/home/`、`components/home/` | `routes/home.py` 處理提醒與食品，`routes/living.py` 處理資產、復原候選與拆箱 |
| 空間範本與回訪 | `components/home/dashboard-tools.tsx`、`components/dashboard/welcome-setup.tsx`、`return-summary.tsx` | `routes/welcome.py`、`welcome_service` 記錄帳號的使用與摘要確認時間 |
| 庫存整理與實盤 | `components/home/inventory-review.tsx`、物品詳情 | `routes/inventory_review.py` 僅列本人有效物品，依已完成的盤點推算最近日期 |
| 家庭分享預覽 | `components/items/share-preview-dialog.tsx` | `routes/share_preview.py` 套用可見欄位規則，預覽不寫入 |
| 更新與系統健康 | `components/pwa/`、`components/settings/operations-panel.tsx` | 更新前查裝置的兩份離線資料。管理員透過 `/api/admin/operations` 讀取 `operations_service` 彙整結果 |
| 家人共用與共同盤點 | `app/(app)/collaboration/`、`components/collaboration/`、`components/stocktakes/` | `household_service` 檢查可見範圍，`stocktake_service` 處理記錄與結算 |
| 採買、退貨與預算 | `app/(app)/shopping/` | `shopping_service` 處理付款與入庫，庫存異動另檢查批次及借出餘額 |
| 分享與備份 | `app/(app)/settings/` | `backup_service`、`backup_import_service` 處理個人備份，完整服務備份見 [維運指南](operations/service-backup.md) |
| 邀請與登入方式 | `app/(auth)/signup/`、`app/(auth)/oauth/`、`settings/invites`、`settings/linked-accounts` | `routes/oauth.py`、`routes/invites.py`；`invite_service`、`oauth_service`、`oauth_providers` |
| LINE 綁定與家庭 LINE 群組 | `components/settings/line-binding-code.tsx`、`components/collaboration/line-group-binding.tsx` | `routes/line_bot.py`；`line_webhook_service` → `line_commands`／`line_binding_service`，`line_group_push` 送摘要，`line_api` 為唯一的 LINE 出站用戶端 |
| 電子發票匯入 | `components/scan/einvoice-panel.tsx` | `routes/einvoice.py`；`einvoice_qr` 純解析、`einvoice_service` 建立收據草稿 |
| 條碼查商品資料 | `components/scan/` | `routes/barcodes.py`；`barcode_history`（家中紀錄）、`barcode_service`（外查與快取）、`barcode_guard`（出站限制與節流） |
| 財產清冊匯出 | `components/asset-export/`（設定 › 匯入與匯出） | `routes/asset_inventory.py`；`asset_inventory_service` 選取與估值、`asset_inventory_pdf` 產生 PDF |

上表的 Web 路徑以 `apps/web/` 為起點，API 路徑以 `apps/api/app/` 為起點。家庭版依序套用 `0039` 共同盤點與分享、`0040` 採買、`0041` 食品、`0042` 資產與借還、`0043` 別名與份量、`0044` 家庭交接、`0045` 分帳與通知時段、`0046` 盤點時間與來源、`0047` 首次設定及回訪狀態。升級前請備份資料庫與媒體，多件借出無法直接降回舊的單筆結構。之後 `0048` 新增 `user_identities`（第三方登入連結）與 `invites`（註冊邀請），`0049` 新增 `line_binding_codes`、`line_group_links`、`line_webhook_events` 並在 `line_user_links` 加上 `verified_at`，`0050` 在 `locations` 與 `categories` 加上 `household_id`（家庭共用的位置與分類樹；既有資料維持私人），`0051` 把根位置／根分類的名稱唯一性拆成「私人」與「共用」兩個範圍（只換索引，不動資料列），`0052` 新增 `item_daily_uses`（每日用量，用來估算用完日），`0053` 在 `item_loans` 與 `item_daily_uses` 加上提醒日期，避免逾期與快用完每天重複通知，`0054` 新增 `item_daily_use_people`（一人一罐：誰在用、每天多少、開封中的還剩多少），並在 `quantity_logs` 加上可為空的 `daily_use_person_id`（替誰開了新的一罐），`0055` 新增 `vouchers`（票券），`0057` 在 `item_transfers` 記下處理當下的名稱，`0056` 在 `api_tokens` 加上 `access`（區分個人存取權杖與 AI 助理的權杖）；電子發票、條碼查詢與財產清冊沒有新增資料表。

### 家庭資料一致性

- `routes/consolidate.py` 和 `services/consolidate_service.py` 處理同品項合併、撤銷及精確換算。原資料保留來源關聯。清單與首頁透過 `repositories/item_aliases_repository.py` 比對別名。
- `routes/handoff.py` 和 `services/handoff_service.py` 用物品目前的擁有者、家庭及有效期限判斷預留。首頁一次查詢一頁的借出與預留量。寫入沿用物品鎖，重新檢查可用量。
- `routes/home.py` 在同一次交易中完成保養、扣除物主選定的關聯耗材與建立下次提醒。獨立的清單與私人提醒可在同一次建立流程中保存。
- `routes/settlement.py` 對應 `services/settlement_service.py`，分帳使用採買收貨事件。退款更新應付餘額，結清記錄保留。
- `services/household_service.py` 是家庭可見範圍與權限的集中處：`visible_item` 決定物品能否被看見，`default_household_for_item` 決定新物品沒指定時給誰看（跟著位置走，表單、照片、收據、發票、CSV 與 API 都用它），`default_household_for_new_root` 決定新建的根位置／根分類是否預設共用（開關 `SHARE_NEW_ROOTS_WITH_HOUSEHOLD`），`detach_lost_taxonomy` 在成員離開、到期或家庭解散後，把物品從擁有者已經看不到的位置與分類解除。位置與分類的共用範圍存在根節點的 `household_id`，子節點沿用。
- 物品的 `PATCH`／`DELETE` 以 `If-Match`（`updated_at`）檢查版本，不符回 `412` 並附目前內容；Web 的編輯表單只送改過的欄位。位置與分類沒有版本欄位，改名是後寫入者覆蓋。
- `services/notification_schedule_service.py` 管理通知時段與未讀摘要，由內建排程的 `notification-digest` 定期執行。Web 分別位於 `components/home/`、`components/items/`、採買及通知設定頁。

## 請求與資料流

```text
區域網路／本機 ──────────────► nginx :80   ─┐
外網 → Cloudflare → cloudflared ► nginx :8080 ─┼─ /api/* → API :8000 → PostgreSQL
                                                 └─ 其他   → Web :3000
scheduler ──（jobs_service.run_job）──► PostgreSQL
backup ──（pg_dump＋media volume）──► 主機 BACKUP_DIR
```

| 服務 | 說明 |
|------|------|
| `nginx` | 唯一發佈主機 port 的服務（`HTTP_BIND:HTTP_PORT` → 容器 `:80`） |
| `web`、`api`、`postgres` | 只在 Compose 內部網路 |
| `scheduler` | 與 API 同一個映像，執行 `scripts/scheduler.py`；不對外提供連線 |
| `backup` | `postgres:16-alpine`，執行 `scripts/backup.sh`；只連資料庫並掛載 `media` volume 與主機的 `BACKUP_DIR`，不需要 Docker socket |
| `cloudflared` | 選用（profile `tunnel`）；主動連出到 Cloudflare，把請求轉給 `nginx:8080` |

### 信任邊界

nginx 有兩個 listener，能連到哪一個就是信任邊界：

- **`:80`**（主機發佈）：給區域網路與本機。不信任請求帶來的任何轉送標頭，以實際連線位址覆寫 `X-Forwarded-For`，不回傳 HSTS。
- **`:8080`**（只在 Compose 網路內，不發佈）：只給 `cloudflared`。以 `CF-Connecting-IP` 還原訪客位址，告訴後端協定是 `https`，並回傳 HSTS。

不在同一個 port 以來源網段區分，是因為主機發佈的 port 進來的連線在 Docker Desktop 等環境下與 `cloudflared` 同網段，無法可靠分辨。API 的 uvicorn 信任 proxy headers，因此 API 與 `:8080` 都不可直接暴露到不受信任的網路。`TUNNEL_TOKEN` 只傳給 `cloudflared`，Compose 對 API 與排程器把它清空。

### 對外連線

出站（由 API 或排程器發起）：

| 目的地 | 用途 | 啟用條件 |
|--------|------|----------|
| `api.line.me` | LINE 推播、回覆、額度查詢、群組資訊；LINE 登入換發 token 與公鑰 | 設定 Messaging API 或 LINE Login |
| `access.line.me` | LINE 登入授權頁（使用者的瀏覽器前往） | 設定 LINE Login |
| `accounts.google.com`、`oauth2.googleapis.com`、`www.googleapis.com` | Google 登入授權、換發 token 與公鑰 | 設定 Google OAuth |
| `world.openfoodfacts.org`、`openlibrary.org` | 條碼查商品資料 | `BARCODE_EXTERNAL_LOOKUP_ENABLED=true` |
| Gemini API 或 Cloudflare Workers AI | AI 辨識 | 設定 `GEMINI_API_KEY`，或 `CLOUDFLARE_AI_ACCOUNT_ID` 與 `CLOUDFLARE_AI_API_TOKEN` |
| SMTP、`api.telegram.org`、Web Push 端點 | 通知 | 各自設定後 |
| 使用者自訂的 webhook 網址 | Webhook 投遞 | 預設只允許公網位址 |

入站（外部服務主動呼叫）：

- `POST /api/line/webhook`：LINE 平台送來的事件，以 `X-Line-Signature`（channel secret 的 HMAC-SHA256）驗證，沒有使用者登入狀態。
- `GET /api/auth/oauth/{provider}/callback`：使用者的瀏覽器從 LINE／Google 導回，帶授權碼與 `state`。nginx 的 access log 不記 query string，授權碼不會留在日誌。

電子發票 QR 的解析完全在伺服器本機進行，不呼叫財政部或其他外部服務。

API 啟動時執行 `alembic upgrade head`。PostgreSQL 與圖片分別使用 `pgdata`、`media` named volumes；圖片在 API 容器內的 `MEDIA_DIR=/app/media`。API 以 uid 10001、Web 以 node 執行；API 依 uv.lock 多階段建置，media 需可寫。

## 認證與整合

- JWT access token 預設 15 分鐘，httpOnly refresh cookie 預設 7 天；session 版本用於改密碼與登出所有裝置的撤銷。
- 註冊由 `REGISTRATION_MODE` 控制，預設 `invite`；空資料庫的第一個帳號不需邀請並成為管理員。註冊以 PostgreSQL advisory lock 序列化。
- LINE／Google 登入走 OAuth 2.0 授權碼流程（PKCE、`state`、`nonce`）。流程狀態不落資料庫；外部身分存於 `user_identities`，只對應到明確連結過的帳號，不以電子郵件合併。LINE 登入成功後會視情況建立 LINE 通知連結（`line_binding_service.link_from_line_login`），前提是 LINE Login 與 Messaging API 兩個 channel 同屬一個 Provider。
- Personal Access Token 用於 API 整合與外部排程；權限隨所屬使用者，但不能變更帳號的電子郵件。
- 通知可透過 SMTP、LINE、Telegram 與 Web Push 發送；設定集中於 `apps/api/app/config.py`。
- Webhook 預設限制公網目的地；內網例外由 `WEBHOOK_ALLOW_PRIVATE_HOSTS` 明確開啟。
- AI 預設使用 `AI_MODE=live`；需要其中一家供應商的憑證。`stub` 僅允許在 `ENVIRONMENT=dev` 使用。

## 排程與 API 規格

Compose 的 `scheduler` 服務執行 `apps/api/scripts/scheduler.py`，在 Asia/Taipei 定時呼叫 `jobs_service.run_job`：每日到期掃描、每週與每月報表、個人未讀摘要（`notification-digest`）、家庭 LINE 群組摘要（`line-group-digest`）與 webhook 重送。是否已執行以 `job_runs` 判斷，重啟或停機後會補跑最近一個錯過的時段。管理員 job 端點仍保留，可改用外部 cron。Compose 已移除未使用的 worker 與 Redis。排程設定見[排程與到期提醒](scheduling.md)。

FastAPI 僅在 dev 預設提供 `/api/docs`、`/api/redoc` 與 `/api/openapi.json`，`API_DOCS_ENABLED` 可覆寫；直接呼叫 `app.openapi()` 不受影響。`make gen-types` 先執行 API 的 OpenAPI 匯出程式，再產生 `packages/api-types/src/index.ts`。產生的型別提交在版本庫，Web image 建置直接使用；改動 API schema 後需重新產生並提交。

v1（Flask／Jinja2）已從目前工作樹下線，歷史快照保留於 `v1-final` tag。開發流程見[開發指南](DEVELOPMENT.md)，部署見[部署指南](../Deployment_Guide_zh-TW.md)。

## 部署與可觀測

- `/api/health` 為 liveness；`/api/health/ready` 對 DB 執行 `SELECT 1`，以 200／503 表示 ready／unavailable，不洩漏例外。Compose 的 Web／nginx 等待 API healthy。
- `LOG_FORMAT=json|text`（dev 預設 text，其餘 json）、`LOG_LEVEL=INFO`；標準 logging handler 可重複設定，保留宿主與 pytest handler。
- 純 ASGI middleware 以 contextvars 傳遞 request id 並回傳 `X-Request-ID`，不緩衝串流；access log 不含 query string 與本文，略過 `/api/health*`。uvicorn 關閉自身 access log。
- nginx 統一送出 CSP、Permissions-Policy 與既有安全標頭，HSTS 只在受信任代理入口 `:8080` 回傳。access log 使用 `ims` 格式，只記路徑，不記 query string 與 Referer。CSP 允許同源與必要 inline script／style，access token 依 D12 保留 localStorage。
- CI API gate 包含 ruff（F＋E9）、pytest、golden eval、PostgreSQL migration 升降版；e2e job 以完整 Compose 驗證 chromium 與 ai-stub，失敗保存 trace 與服務日誌。實際 CI／部署驗證狀態見 [本輪進度](progress-2026-11-14-b.md)。
