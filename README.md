# 🏠 物品管理系統 v2

> **v2 全面重寫已完成**：Next.js 16 + FastAPI + PostgreSQL 16。v1（Flask + Jinja2）已下線，歷史快照保留於 `v1-final` tag。

家庭與小型團隊的物品管理：記錄放在哪裡、誰借走了、什麼快過期、什麼庫存不足。含相機 QR 掃描、AI 辨識、可安裝 PWA、webhook、LINE/Telegram/Email/Web Push 通知。

<div align="center">

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.13+-green.svg)
![FastAPI](https://img.shields.io/badge/FastAPI-0.162.6-009688.svg)
![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-blue.svg)
![Docker](https://img.shields.io/badge/docker-ready-blue.svg)
![API Tests](https://img.shields.io/badge/API%20tests-1672%20passed-brightgreen.svg)
![Web Tests](https://img.shields.io/badge/Web%20tests-1076%20passed-brightgreen.svg)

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

家庭首次使用可在儀表板預覽房間與分類範本。平時從「我的家 → 整理」查找未盤點、缺漏和異常的物品。分享前可預覽家人看得到的資料。操作見[家庭日常](User_Manual_zh-TW.md#家庭日常)，管理員維護見[整站備份](docs/operations/service-backup.md)。

### 物品與組織
- 📦 **物品 CRUD** — 名稱、描述、數量、圖片、備註、標籤、收藏
- 🏷 **分類 / 標籤 / 自訂欄位** — item types + custom fields + templates
- 📍 **位置階層** — 樓層 / 房間 / 區域，支援手動排序與樓層平面圖
- 🏢 **倉庫** — 跨實體場所的隔離（車庫、辦公室、倉儲）
- ⭐ **收藏** — 常用物品快速存取

### 掃碼 / QR
- 🏷 **標籤產生** — 每件物品專屬 QR 標籤（PNG）
- 🖨 **可列印** — A4 多格列印預覽頁
- 📷 **相機掃碼** — `/scan` 頁開啟相機，掃到本系統 QR 自動跳轉物品頁
- 🆔 **裸 UUID fallback** — 掃到 UUID 或 URL 皆可

### AI 輔助
- 🤖 **Gemini 圖像辨識** — 上傳物品照片後一鍵建議名稱 / 描述 / 分類 / 標籤
- 🗣 **繁中提示** — 提示語為繁體中文，結果就是繁中

### 借出 / 流動追蹤
- 🤝 **借出紀錄** — 誰、借什麼、預計何時歸還
- ⏰ **逾期提示** — 儀表板自動標示 is_overdue
- 🔄 **轉移紀錄** — 位置 / 倉庫變更有歷史

### 通知
- 📧 **Email**（SMTP via fastapi-mail）
- 💬 **LINE Messaging API push**
- 📱 **Telegram Bot `sendMessage`**
- 🔔 **Web Push + VAPID**
- ♻️ **Fail-soft** — 任何管道失敗不影響通知建立本身

### 盤點與庫存
- 📋 **批次盤點** — session 掃碼 → 差額套用 → quantity log 自動記錄
- 🚨 **低庫存警示** — `quantity < min_quantity` 自動上儀表板（依 deficit 排序）
- 📊 **數量歷史** — 每次變動記錄 old → new + reason + user
- 📸 **版本快照** — 關鍵變更前自動 snapshot 完整狀態

### Webhooks & 開放 API
- 🔗 **Webhook dispatch** — 用戶自訂 HTTP endpoint 訂閱 `item.created` / `item.updated` / `item.deleted`
- 🔐 **HMAC-SHA256 簽章** — `X-IMS-Signature` header
- 🔑 **Personal Access Tokens** — `ims_pat_` 前綴、SHA-256 雜湊存放
- 🧾 **稽核日誌** — 敏感操作全紀錄

### 儀表板與統計
- 📊 **Overview** — items / quantity / categories / locations / warehouses / low stock / active loans
- 📈 **30 天新增趨勢** — area chart（稠密時間序列）
- 🥧 **分布圖表** — 分類 / 位置 / 倉庫 / 標籤 pie + bar
- 📝 **活動流** — 合併 quantity log、借出、歸還、版本快照

### 資料進出
- 📥 **CSV 批次匯入** — dry-run 預覽、per-row 驗證、失敗原因附列號
- 📤 **CSV 匯出** — 支援 query 篩選的串流輸出
- 💾 **帳號資料備份** — `GET /api/backup/export` 版本化 JSON；圖片檔案須另行備份

### 協作
- 👥 **群組** — 跨用戶分享物品可見性
- 🔒 **群組權限** — admin / editor / viewer；檢視者維持唯讀
- 📜 **稽核** — 誰做了什麼

### 手機 / PWA
- 📱 **安裝到主畫面** — 完整 PWA manifest（Android + iOS）
- ⚡ **Home-screen shortcuts** — 長按 icon 直跳 掃碼 / 新增物品 / 儀表板
- 🌐 **離線頁** — service worker 快取 + fallback
- 🌐 **離線操作** — 開著 App 時可離線新增，也能修改與刪除已經開著的物品；先存在這台裝置，連線後同步，別人改過時會問你要用哪一版
- 🔄 **背景同步** — Chromium 系瀏覽器支援關閉分頁後同步；Safari、Firefox（含 iOS）下次開 App 時同步。離線修改／刪除後留在原頁，背景衝突與失敗下次開 App 查看；瀏覽器恢復連線時自行觸發同步與真實 Android Chrome 尚未實測
- 🎨 **深色模式** — 跟隨系統或手動切換
- 🌍 **i18n** — 繁體中文 + English

---

## 🚀 快速開始

### 本地開發（推薦用 Docker Compose）

```bash
git clone https://github.com/guan4tou2/Item-Manage-System.git
cd Item-Manage-System
cp .env.example .env       # 視需要填入 GEMINI_API_KEY、SMTP 等
make install
make up
# → http://localhost/
```

全新安裝時，從登入頁選「建立帳號」或開啟 `/signup`。[帳號建立方式](docs/DEVELOPMENT.md#建立第一個帳號)也包含 API 用法。若系統尚無管理員，登入後可在「設定」選「成為首位管理員」。

### 本機開發（不使用 Docker）

需要 Python 3.13、Node.js 22、pnpm 9.12.0、uv 與可連線的 PostgreSQL 16。API 與 Web 分別啟動；本機的資料庫連線、API base 與環境變數設定請依[開發指南](docs/DEVELOPMENT.md)。Compose 的 PostgreSQL 沒有對主機發佈 port。

### 必要環境變數

| 變數 | 用途 |
|------|------|
| `DATABASE_URL` | PostgreSQL 連線字串 |
| `JWT_SECRET` | JWT 簽章密鑰 |
| `MEDIA_DIR` | 上傳圖片儲存路徑 |
| `GEMINI_API_KEY` | （選）啟用 AI 辨識 |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` | （選）Email 通知 |
| `LINE_CHANNEL_ACCESS_TOKEN` | （選）LINE 推播 |
| `TELEGRAM_BOT_TOKEN` | （選）Telegram 推播 |
| `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` | （選）Web Push |

常用設定見 [.env.example](.env.example)；完整欄位以 `apps/api/app/config.py` 為準，部署設定見[部署指南](Deployment_Guide_zh-TW.md)。

---

## 🏗 技術架構

| 目錄 | 技術與責任 |
| --- | --- |
| [`apps/api/`](apps/api) | FastAPI、SQLAlchemy、Pydantic 與 Alembic |
| [`apps/web/`](apps/web) | Next.js App Router、shadcn/ui、Tailwind 與 next-intl |
| [`packages/api-types/`](packages/api-types) | 從 OpenAPI 產生 TypeScript 型別 |
| [`nginx/`](nginx) · [`docker-compose.yml`](docker-compose.yml) | HTTP 反向代理與服務編排 |

- **資料庫**：PostgreSQL 16（正式環境）/ SQLite（測試）。跨後端欄位用自訂 `GUID`、`JSONType` decorator 統一抽象
- **驗證**：JWT access token（15 min）+ httpOnly refresh cookie（7 day）
- **遷移**：Alembic（目前在 `0047`）
- **OpenAPI**：FastAPI 自動產生，TS 型別由 `packages/api-types` 每次 regen 同步
- **測試**：pytest-asyncio + FastAPI TestClient（1672 passed）、vitest + jsdom（1076 passed across 169 files）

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
| `/api/auth` | register / login / refresh / logout |
| `/api/items` | CRUD + search + favorites + bulk CSV + labels |
| `/api/categories` · `/api/locations` · `/api/warehouses` · `/api/tags` | 分類體系 |
| `/api/items/{item_id}/loans` | 借出週期 |
| `/api/stats/*` | overview / by-category / by-location / by-warehouse / by-tag / low-stock / active-loans / trend / activity / recent |
| `/api/notifications` | 站內通知 |
| `/api/webhooks` | 自訂 HTTP hooks + HMAC 簽章 |
| `/api/images` | 上傳 / 取得 / 刪除 |
| `/api/ai/suggest-from-image` | Gemini 辨識 |
| `/api/backup/export` | 資料匯出 |
| `/api/admin/*` | 管理員（users 列表、audit log） |

---

## 📚 文件

完整的角色導覽與目錄配置見[文件索引](DOCS_INDEX.md)。

| 你的任務 | 文件 |
| --- | --- |
| 第一次使用或查詢操作步驟 | [使用者流程](docs/product/user-flows.md) · [使用手冊](User_Manual_zh-TW.md) |
| 在本機開發或查找原始碼 | [開發指南](docs/DEVELOPMENT.md) · [原始碼目錄](DOCS_INDEX.md#原始碼目錄) |
| 部署或維護服務 | [部署指南](Deployment_Guide_zh-TW.md) · [排程指南](docs/scheduling.md) |
| 查看英文說明 | [English README](README_EN.md) |

---

## 🧪 測試

```bash
# API
make test-api
# → 1672 passed

# Web
make test-web
# → 1076 passed across 169 files
```

---

Phase 52 e2e：主代理以 Docker Compose 重建的完整 stack（PostgreSQL）跑 Playwright chromium，涵蓋離線修改（1280px／375px）、衝突後選「用我的版本」、離線刪除與關閉分頁後 CDP 觸發 `sync` 五個情境；完整結果：**104 passed／1 skipped**（Docker Compose 完整 stack，chromium）。

## 🛠 貢獻

1. 從 `main` 開分支：`git checkout -b feat/my-thing`
2. 每個 phase 建議在 `.claude/worktrees/<name>` 做 worktree 獨立開發
3. PR 前跑滿兩套測試、regen api-types、typecheck web
4. 訊息格式參考既有 `feat: Phase N — …`

---

## 📜 授權

MIT — 參見 [LICENSE](LICENSE)。
