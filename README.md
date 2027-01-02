# 🏠 物品管理系統 v2

> **v2 全面重寫已完成**：Next.js 16 + FastAPI + PostgreSQL 16。v1（Flask + Jinja2）已下線，歷史快照保留於 `v1-final` tag。

家庭與小型團隊的物品管理：記錄放在哪裡、誰借走了、什麼快過期、什麼庫存不足。主要在瀏覽器使用，手機與電腦是同一個網址、功能相同，版面各自設計（桌面是頁首導覽與表格，手機是底部五格導覽與單列清單），可安裝成 PWA。含相機 QR 掃描、電子發票匯入、AI 辨識、webhook 與站內／Web Push／Email 通知。以 Docker Compose 自架，可選用 Cloudflare Tunnel 讓家人從外面連線；註冊採邀請制。LINE 與 Google 登入、LINE／Telegram 通知與 LINE 群組機器人都是選用的附加功能，不設定也能完整使用。

<div align="center">

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.13+-green.svg)
![FastAPI](https://img.shields.io/badge/FastAPI-0.168.4-009688.svg)
![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-blue.svg)
![Docker](https://img.shields.io/badge/docker-ready-blue.svg)

[功能](#-核心功能) •
[快速開始](#-快速開始) •
[架構](#-技術架構) •
[API](#-api) •
[文件](#-文件) •
[變更紀錄](CHANGELOG.md) •
[授權](#-授權)

[English](README_EN.md)

</div>

---

## ✨ 核心功能

依使用任務查看功能入口、權限及限制，見[需求與功能對照](docs/product/requirements-features.md)。

家庭首次使用可在首頁的「設定家庭空間」預覽位置與分類範本。平時從「我的家 → 整理」查找未盤點、缺漏和異常的物品。分享前可預覽家人看得到的資料。操作見[使用手冊](User_Manual_zh-TW.md)，管理員維護見[整站備份](docs/operations/service-backup.md)。

### 介面與導覽
- **首頁** — 登入後的第一頁，只列要處理的事：到期、低庫存、借出中、提醒與最近活動；統計數字在「統計」
- **桌面** — 頁首直接列出首頁、物品、掃描、採買、我的家、統計、票券、盤點、位置、清單、家人共用；放不下的收進「更多」
- **手機** — 底部五格：首頁、物品、掃描、採買、我的家；其餘從左上角的選單進入
- **復原取代確認** — 取用、補貨、移到垃圾桶等可反悔的動作做完後提供「復原」；不可復原的動作才跳確認
- **設定** — 分成帳號、通知、家庭成員、資料、選用的連線、進階六組

### 物品與組織
- 📦 **物品** — 名稱、描述、數量、圖片、備註、標籤、最愛；清單每列可直接取用 1 或補貨 1；沒儲存的表單內容保留在裝置上
- 🗑 **垃圾桶** — 刪除可還原；確認後可永久刪除
- 🏷 **分類 / 標籤 / 自訂欄位** — 分類樹與標籤在「設定 › 分類與標籤」管理；另有 item types、custom fields、templates
- 📍 **位置階層** — 任意層數，輸入「廚房/冰箱/冷凍層」一次建立多層；支援排序、搬移與樓層平面圖
- 👪 **家庭共用的位置與分類** — 把最上層設為共用後，全家使用同一棵樹；能編輯的家人新建的最上層預設共用，自己房間這類地方取消勾選就是私人；既有資料不會自動共用或合併
- 🏢 **倉庫** — 跨實體場所的隔離（車庫、辦公室、倉儲）
- ⭐ **收藏** — 常用物品快速存取

### 掃描 / QR
- 🏷 **標籤產生** — 每件物品專屬 QR 標籤（PNG）
- 🖨 **可列印** — A4 多格列印預覽頁
- 📷 **相機掃描** — `/scan` 頁開啟相機；掃到家裡的物品時在同一頁顯示數量，可直接取用或補貨，也可以整包計算
- ⌨️ **不用相機也能用** — 輸入條碼、物品 ID 或關鍵字；桌面可接 USB 條碼掃描器
- 🧾 **電子發票 QR 匯入** — 掃描電子發票證明聯左右兩個 QR Code，品項匯入為待確認草稿；只支援紙本證明聯，品項多時 QR 只記載一部分
- 🔎 **條碼查商品資料** — 掃到家中沒有的條碼時，先用家中紀錄帶入；外部查詢（Open Food Facts／Open Library）預設關閉，台灣商品收錄不完整

### AI 輔助
- 🤖 **圖像辨識** — 上傳物品照片後一鍵建議名稱 / 描述 / 分類 / 標籤；可用 Gemini 或 Cloudflare Workers AI
- 📷 **拍照建立房間** — 拍一張房間照片，列出櫃子與抽屜，確認後建立位置並標在照片上
- 🗣 **繁中提示** — 提示語為繁體中文，結果就是繁中

### 借出 / 流動追蹤
- 🤝 **借出紀錄** — 誰、借什麼、預計何時歸還
- ⏰ **逾期提示** — 首頁、物品清單與物品頁標示逾期未還
- 🔄 **轉移紀錄** — 位置 / 倉庫變更有歷史

### 通知
- 📧 **Email**（SMTP via fastapi-mail）
- 💬 **LINE 官方帳號**（選用）— 推播通知；用綁定碼或 LINE 登入連結帳號；可加入家庭 LINE 群組推播摘要，並以 `/查`、`/低庫存`、`/即將到期`、`/採買` 查詢（群組內所有人都看得到回覆）
- 📱 **Telegram Bot `sendMessage`**
- 🔔 **Web Push + VAPID**
- ♻️ **Fail-soft** — 任何管道失敗不影響通知建立本身

### 盤點與庫存
- 📋 **盤點** — 一列一件、依位置分組，數量相同按「相同」、不同才改數字；完成時套用差額並寫入數量紀錄
- 🧺 **批次與到期** — 新增時填到期日即分批管理；到期前 30 天、7 天、當天提醒
- 👆 **常取用** — 首頁列出家裡常用的物品，按一下就記錄平常的用量，可以馬上復原
- 👪 **看位置決定誰看得到** — 放在共用位置的物品全家看得到，放在自己房間的只有自己；還沒選位置的先讓家人看到並提醒補上
- 💊 **每日用量** — 保健品、飼料填每天用多少，粗估哪一天用完；一人一瓶時分別估算，還剩幾瓶備用也看得到；兩週內會用完的列在首頁與補貨建議，剩 7 天時通知
- 🚨 **低庫存警示** — `quantity < min_quantity` 列在首頁（依缺少的數量排序）；補足後通知自動撤下
- 👪 **提醒家人** — 共用物品的低庫存、到期、快用完與借出逾期會通知每位家人，各自可以關掉
- 📊 **數量歷史** — 每次變動記錄 old → new + reason + user
- 📸 **版本快照** — 關鍵變更前自動 snapshot 完整狀態

### Webhooks & 開放 API
- 🔗 **Webhook dispatch** — 用戶自訂 HTTP endpoint 訂閱 `item.created` / `item.updated` / `item.deleted`
- 🔐 **HMAC-SHA256 簽章** — `X-IMS-Signature` header
- 🔑 **Personal Access Tokens** — `ims_pat_` 前綴、SHA-256 雜湊存放
- 🤖 **AI 助理連接（MCP）** — 家人可以在 Muse 等 AI 助理裡查東西、記錄用掉與補貨；專用權杖、可限唯讀、不能刪除
- 🧾 **稽核日誌** — 敏感操作全紀錄

### 首頁與統計
- 🏠 **首頁** — 到期、低庫存、借出中、提醒與最近活動
- 📊 **統計** — 庫存估值、近 30 天新增，以及依分類 / 位置 / 標籤 / 倉庫的數量表；包含家人共用的物品
- 🗓 **報表** — 每週與每月自動產生
- 📝 **最近活動** — 合併取用、補貨、借出、歸還與修改，以中文句子呈現

### 資料進出
- 📥 **CSV 批次匯入** — 中英文欄名、UTF-8 或 Big5；逐列驗證，失敗原因附列號與欄位；可下載範例檔
- 📤 **CSV 匯出** — 含 UTF-8 BOM，Excel 直接開啟不亂碼；可包含家人共用的物品
- 💾 **帳號資料備份** — `GET /api/backup/export` 版本化 JSON；圖片檔案須另行備份
- 🧾 **財產清冊匯出** — 物品、照片、型號序號、購買資訊與估計價值匯出為 PDF（最多 1000 件）或 CSV（最多 5000 列），供保險理賠或搬家使用

### 帳號與登入
- ✉️ **邀請制註冊** — 預設只有持管理員邀請連結的人能建立帳號；全新安裝的第一個帳號成為管理員
- 🔑 **帳號密碼登入** — 基本的登入方式，不需要任何外部服務
- 🔐 **LINE／Google 登入** — 選用；需自行申請憑證並有 HTTPS 網址。不以電子郵件自動合併帳號
- 🛡 **登入防護** — 失敗節流與鎖定、登出所有裝置、忘記密碼（需 SMTP）

### 部署與維運
- 🐳 **Docker Compose** — 部署主機只需要 Docker；Windows 用 `scripts/ims.ps1`，Linux／macOS 用 `make`
- 🌐 **Cloudflare Tunnel** — 選用；不需開放連入 port、固定 IP 或自備憑證
- ⏱ **內建排程** — 到期提醒、週報／月報、每日摘要、LINE 群組摘要與 webhook 重送，不需要主機 cron
- 💽 **每日自動備份** — 資料庫、圖片與 `.env` 備份到主機目錄，保留 14 天；異地保存需自行安排

### 家人共用
- 👥 **家庭群組** — 把物品、位置與分類分享給家人；物品預設私人
- 🔒 **角色** — 擁有者、管理員、編輯者、檢視者。編輯者可修改、換照片、管理批次、取用、補貨、借出與歸還家人共用的物品；管理員另可刪除、還原與調整其他人的角色；檢視者唯讀
- 🎟️ **票券** — 折價券、超商禮券、會員卡：上傳截圖或照片就讀出條碼，家人打開就能出示；標示已使用後全家都看得到，到期前會提醒
- ✍️ **兩人同時編輯** — 後儲存的人不會蓋掉對方的修改，畫面列出對方改了哪些欄位
- 📜 **稽核** — 誰做了什麼

### 手機 / PWA
- 📱 **安裝到主畫面** — 完整 PWA manifest（Android + iOS）
- ⚡ **Home-screen shortcuts** — 長按 icon 直跳掃描 / 新增物品 / 首頁
- 🌐 **離線頁** — service worker 快取 + fallback
- 🌐 **離線操作** — 開著 App 時可離線新增，也能修改與刪除已經開著的物品；先存在這台裝置，連線後同步，別人改過時會問你要用哪一版。取用、補貨、採買與開啟新頁面需要連線
- 🔄 **背景同步** — Chromium 系瀏覽器支援關閉分頁後同步；Safari、Firefox（含 iOS）下次開 App 時同步。離線修改／刪除後留在原頁，背景衝突與失敗下次開 App 查看；瀏覽器恢復連線時自行觸發同步與真實 Android Chrome 尚未實測
- 🎨 **深色模式** — 跟隨系統或手動切換
- 🌍 **i18n** — 繁體中文 + English；日期與時間一律以臺北時間顯示

---

## 🚀 快速開始

### 用 Docker Compose 啟動（推薦）

只需要 Docker（含 Compose v2），不需要本機的 Python 或 Node.js。

Linux／macOS：

```bash
git clone https://github.com/guan4tou2/Item-Manage-System.git
cd Item-Manage-System
cp .env.example .env       # 換掉 POSTGRES_PASSWORD 與 JWT_SECRET，其餘視需要填寫
make up
# → http://localhost/
```

Windows（PowerShell）：

```powershell
git clone https://github.com/guan4tou2/Item-Manage-System.git
cd Item-Manage-System
Copy-Item .env.example .env
./scripts/ims.ps1 up
```

`make help`／`./scripts/ims.ps1 help` 列出全部指令（`up-tunnel`、`down`、`ps`、`logs`、`backup`、`backup-verify` 等）。

**啟動後先建立自己的帳號。** 開啟 `http://localhost/` 會到登入頁；站台還沒有任何帳號時，登入頁有「建立第一個帳號」，也可以直接開啟 `/signup`。註冊預設為邀請制，資料庫裡的第一個帳號不需要邀請並成為管理員；之後的家人由管理員在「設定 › 邀請」產生連結加入。請在對外開放之前完成這一步。登入後進入「首頁」（`/dashboard`）。

到這裡就能用手機或電腦的瀏覽器完整使用，不需要 LINE 或 Google 的任何設定。要讓家人從外面連線，依[部署指南](Deployment_Guide_zh-TW.md#第一次對外上線的順序)的順序設定；LINE 登入、Google 登入與 LINE 官方帳號列在同一節的[選用附加功能](Deployment_Guide_zh-TW.md#選用的附加功能)。對外連線與這些附加功能尚未以真實的通道與憑證驗證，詳見該指南的[說明](Deployment_Guide_zh-TW.md#尚未實機驗證的部分)。

開發者另需 `make install` 安裝測試與前端依賴，見[開發指南](docs/DEVELOPMENT.md)。

### 本機開發（不使用 Docker）

需要 Python 3.13、Node.js 22、pnpm 9.12.0、uv 與可連線的 PostgreSQL 16。API 與 Web 分別啟動；本機的資料庫連線、API base 與環境變數設定請依[開發指南](docs/DEVELOPMENT.md)。Compose 的 PostgreSQL 沒有對主機發佈 port。

### 主要環境變數

| 變數 | 用途 |
|------|------|
| `DATABASE_URL`、`POSTGRES_PASSWORD` | PostgreSQL 連線字串與密碼 |
| `JWT_SECRET` | JWT 簽章密鑰 |
| `ENVIRONMENT`、`PUBLIC_WEB_URL`、`CORS_ORIGINS` | 對外上線時設為 `production` 與實際的 HTTPS 網址 |
| `REGISTRATION_MODE` | `invite`（預設）或 `open` |
| `TUNNEL_TOKEN`、`HTTP_BIND` | （選）Cloudflare Tunnel |
| `LINE_LOGIN_CHANNEL_ID` / `_SECRET`、`GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | （選）LINE／Google 登入 |
| `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN` | （選）LINE 官方帳號 webhook 與推播 |
| `BARCODE_EXTERNAL_LOOKUP_ENABLED` | （選）條碼外部查詢，預設關閉 |
| `SCHEDULER_*`、`BACKUP_*` | 內建排程與自動備份，預設啟用 |
| `GEMINI_API_KEY` | （選）用 Gemini 啟用 AI 辨識 |
| `CLOUDFLARE_AI_ACCOUNT_ID`、`CLOUDFLARE_AI_API_TOKEN` | （選）改用 Cloudflare Workers AI 啟用 AI 辨識 |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` | （選）Email 通知與密碼重設 |
| `SMTP_PORT` / `SMTP_SECURITY` | （選）預設 587 與 `auto`：465 用隱含 TLS，其餘用 STARTTLS；可指定 `starttls`、`ssl` |
| `TELEGRAM_BOT_TOKEN` | （選）Telegram 推播 |
| `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` | （選）Web Push |

完整清單與說明見 [.env.example](.env.example) 與[部署指南](Deployment_Guide_zh-TW.md#環境設定)；API 設定以 `apps/api/app/config.py` 為準。

---

## 🏗 技術架構

| 目錄 | 技術與責任 |
| --- | --- |
| [`apps/api/`](apps/api) | FastAPI、SQLAlchemy、Pydantic 與 Alembic |
| [`apps/web/`](apps/web) | Next.js App Router、shadcn/ui、Tailwind 與 next-intl |
| [`packages/api-types/`](packages/api-types) | 從 OpenAPI 產生 TypeScript 型別 |
| [`nginx/`](nginx) · [`docker-compose.yml`](docker-compose.yml) | HTTP 反向代理與服務編排（含 `scheduler`、`backup` 與選用的 `cloudflared`） |

- **資料庫**：PostgreSQL 16（正式環境）/ SQLite（測試）。跨後端欄位用自訂 `GUID`、`JSONType` decorator 統一抽象
- **驗證**：JWT access token（15 min）+ httpOnly refresh cookie（7 day）；選用 LINE／Google OAuth 登入
- **遷移**：Alembic（目前在 `0057`）
- **OpenAPI**：FastAPI 自動產生，TS 型別由 `packages/api-types` 每次 regen 同步
- **測試**：pytest-asyncio + FastAPI TestClient、vitest + jsdom、Playwright；各版本的結果記錄在 [CHANGELOG](CHANGELOG.md)

---

## 🔌 API

完整規格由 FastAPI 自動產生：

- 開發：http://localhost:8000/api/docs （Swagger UI）
- OpenAPI JSON：http://localhost:8000/api/openapi.json
- Repo：[`packages/api-types/openapi.json`](packages/api-types/openapi.json)

文件頁與 `/api/openapi.json` 僅 dev 預設開啟，`API_DOCS_ENABLED` 可覆寫；非 dev 預設關閉。`make gen-types` 的離線 schema 匯出不受影響。部署包含 DB readiness、request id／結構化日誌與 nginx CSP，詳見[部署指南](Deployment_Guide_zh-TW.md)。

主要路由家族：

| 前綴 | 說明 |
|------|------|
| `/api/auth` | register / login / refresh / logout、邀請檢查、LINE／Google OAuth |
| `/api/items` | CRUD + search + favorites + bulk CSV + labels + 垃圾桶與永久刪除 + 數量紀錄 |
| `/api/inventory` · `/api/shopping` · `/api/stocktakes` · `/api/lists` | 取用與補貨、採買、盤點、清單 |
| `/api/groups` | 家庭群組、成員、邀請與加入 |
| `/api/categories` · `/api/locations` · `/api/warehouses` · `/api/tags` | 分類體系 |
| `/api/items/{item_id}/loans` | 借出週期 |
| `/api/stats/*` | overview / by-category / by-location / by-warehouse / by-tag / low-stock / active-loans / trend / activity / recent |
| `/api/notifications` | 站內通知 |
| `/api/webhooks` | 自訂 HTTP hooks + HMAC 簽章 |
| `/api/images` | 上傳 / 取得 / 刪除 |
| `/api/ai/suggest-from-image` | 物品照片辨識 |
| `/api/ai/room-photo` | 房間照片辨識收納位置 |
| `/api/barcodes/{code}` · `/api/einvoice` | 條碼查詢、電子發票 QR 解析與匯入 |
| `/api/line/webhook` · `/api/groups/{id}/line` | LINE 官方帳號 webhook、家庭 LINE 群組 |
| `/api/asset-inventory` | 財產清冊 PDF／CSV |
| `/api/backup/export` | 資料匯出 |
| `/api/admin/*` | 管理員（users 列表、audit log、邀請） |

---

## 📚 文件

完整的角色導覽與目錄配置見[文件索引](DOCS_INDEX.md)。

| 你的任務 | 文件 |
| --- | --- |
| 第一次使用或查詢操作步驟 | [使用者流程](docs/product/user-flows.md) · [使用手冊](User_Manual_zh-TW.md) |
| 在本機開發或查找原始碼 | [開發指南](docs/DEVELOPMENT.md) · [原始碼目錄](DOCS_INDEX.md#原始碼目錄) |
| 部署、對外上線或維護服務 | [部署指南](Deployment_Guide_zh-TW.md) · [排程指南](docs/scheduling.md) · [備份與還原](docs/operations/service-backup.md) |
| 查各功能的細節與限制 | [功能詳述](FEATURES.md) · [變更紀錄](CHANGELOG.md) |
| 查看英文說明 | [English README](README_EN.md) |

---

## 🧪 測試

```bash
make test-api    # API（pytest）
make test-web    # Web（Vitest）
```

Windows 用 `./scripts/ims.ps1 test-api`、`./scripts/ims.ps1 test-web`。各 Phase 回報的測試結果記錄在 [CHANGELOG](CHANGELOG.md)；README 不再重複列出會過時的數字。

---

## 🛠 貢獻

1. 從 `main` 開分支：`git checkout -b feat/my-thing`
2. 每個 phase 建議在 `.claude/worktrees/<name>` 做 worktree 獨立開發
3. PR 前跑滿兩套測試、regen api-types、typecheck web
4. 訊息格式參考既有 `feat: Phase N — …`

---

## 📜 授權

MIT — 參見 [LICENSE](LICENSE)。
