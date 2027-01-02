# 文件索引

[繁體中文 README](README.md) · [English README](README_EN.md)

## 使用者

| 我想做什麼 | 文件 |
| --- | --- |
| 查詢介面上的操作步驟 | [使用手冊](User_Manual_zh-TW.md) |
| 用邀請連結加入、用 LINE 或 Google 登入 | [加入與登入](User_Manual_zh-TW.md#加入與登入) |
| 新增物品、取用與補貨、刪除與還原 | [新增物品](User_Manual_zh-TW.md#新增物品) · [取用、補貨與用完](User_Manual_zh-TW.md#取用補貨與用完) · [垃圾桶](User_Manual_zh-TW.md#垃圾桶) |
| 和家人共用物品、位置與分類，各角色能做什麼 | [家人共用](User_Manual_zh-TW.md#家人共用) · [共用位置與分類](User_Manual_zh-TW.md#共用位置與分類) |
| 用 CSV 匯入匯出、備份與還原、離線時能做什麼 | [匯入與匯出](User_Manual_zh-TW.md#匯入與匯出) · [備份與還原](User_Manual_zh-TW.md#備份與還原) · [離線時](User_Manual_zh-TW.md#離線時) |
| 在 LINE 收通知、在家庭 LINE 群組查物品 | [LINE 通知與家庭群組](User_Manual_zh-TW.md#line-通知與家庭群組) |
| 掃電子發票、匯出財產清冊 | [掃描電子發票](User_Manual_zh-TW.md#掃描電子發票) · [匯出財產清冊](User_Manual_zh-TW.md#匯出財產清冊) |
| 瞭解需求對應哪些功能、權限與限制 | [需求與功能對照](docs/product/requirements-features.md) |
| 瞭解從建立物品到更新庫存的操作順序 | [使用者流程](docs/product/user-flows.md) |
| 查詢功能範圍、行為與限制 | [功能詳述](FEATURES.md) |

## 開發、設計與驗收

| 我想做什麼 | 文件 |
| --- | --- |
| 安裝本機環境、執行測試或更新 API 型別 | [開發指南](docs/DEVELOPMENT.md) |
| 瞭解前後端分層、資料流與部署拓撲 | [系統架構](docs/ARCHITECTURE.md) |
| 查找路由、元件、遷移或測試原始碼 | [原始碼目錄](#原始碼目錄) |
| 查詢介面設計原則 | [設計說明](DESIGN.md) |
| 查介面用語（首頁、家人共用、取用、垃圾桶等） | [用語表](docs/design/glossary.md) |
| 查 Phase 59 各頁改了什麼、為什麼這樣改 | [改版筆記](#phase-59-改版筆記2027-01) |
| 逐頁稽核介面是否符合外部 UI／UX 準則 | [UI／UX 準則檢核表](docs/design/ux-guidelines-checklist.md) · [準則對照檢視（2027-01）](docs/design/ux-guidelines-review-2027-01.md) |
| 驗收功能與端到端流程 | [v2 驗收清單](docs/qa/acceptance.md) |
| 查詢 AI 設定、行為與測試模式 | [AI 說明](docs/ai.md) |
| 整合 API 或產生 TypeScript 型別 | [API 規格](#api-規格) |

## 部署與維運

| 我想做什麼 | 文件 |
| --- | --- |
| 部署服務、設定環境變數或診斷服務 | [部署指南](Deployment_Guide_zh-TW.md) |
| 第一次讓家人從外網連線 | [第一次對外上線的順序](Deployment_Guide_zh-TW.md#第一次對外上線的順序) · [Cloudflare Tunnel](Deployment_Guide_zh-TW.md#對外開放cloudflare-tunnel) · [用指令與 API 建立通道](Deployment_Guide_zh-TW.md#不經儀表板用指令與-api-建立通道) |
| 上線後從外部確認設定正確 | [從外部驗證](Deployment_Guide_zh-TW.md#從外部驗證) · [正式環境設定一覽](Deployment_Guide_zh-TW.md#正式環境設定一覽) |
| 設定寄信（含只開連接埠 465 的服務） | [Email（SMTP）](Deployment_Guide_zh-TW.md#emailsmtp) |
| 設定 LINE 登入、Google 登入或 LINE 官方帳號 | [LINE 登入](Deployment_Guide_zh-TW.md#line-登入line-login) · [Google 登入](Deployment_Guide_zh-TW.md#google-登入) · [LINE 官方帳號](Deployment_Guide_zh-TW.md#line-官方帳號messaging-api) |
| 升級、回復或排除安裝問題 | [升級到 Phase 59](Deployment_Guide_zh-TW.md#升級到-phase-59介面改版與實測修正) · [升級與回復（Phase 54–58）](Deployment_Guide_zh-TW.md#升級與回復phase-5458) · [疑難排解](Deployment_Guide_zh-TW.md#疑難排解) |
| 查還沒決定、需要擁有者拍板的事項 | [TODOS.md](TODOS.md#待擁有者決定phase-59-與實測修正) |
| 自動備份、備份家庭資料庫與圖片、還原演練 | [完整服務備份與還原](docs/operations/service-backup.md) |
| 調整內建排程、改用外部 cron、到期提醒或定期報表 | [排程指南](docs/scheduling.md) |
| 設定 AI 服務或找出 AI 請求失敗原因 | [AI 說明](docs/ai.md) |

## 原始碼目錄

| 路徑 | 內容 |
| --- | --- |
| [`apps/web/app/`](apps/web/app) | Next.js App Router 頁面、路由群組與版型 |
| [`apps/web/components/`](apps/web/components) | 功能元件與共用 UI。導覽在 [`shell/`](apps/web/components/shell)，跨頁共用的區塊（載入與錯誤狀態、單列清單、返回連結、可復原提示、錯誤摘要）在 [`common/`](apps/web/components/common)，shadcn/ui 基礎元件在 [`ui/`](apps/web/components/ui) |
| [`apps/web/lib/`](apps/web/lib) · [`apps/web/messages/`](apps/web/messages) | API client、前端共用邏輯與語系字串 |
| [`apps/web/tests/`](apps/web/tests) | Playwright 端到端測試。Vitest 單元與元件測試隨原始碼放置 |
| [`apps/api/app/routes/`](apps/api/app/routes) · [`apps/api/app/schemas/`](apps/api/app/schemas) | FastAPI 路由與請求、回應資料結構 |
| [`apps/api/app/services/`](apps/api/app/services) · [`apps/api/app/repositories/`](apps/api/app/repositories) · [`apps/api/app/models/`](apps/api/app/models) | 業務邏輯、資料存取與 ORM 模型 |
| [`apps/api/alembic/versions/`](apps/api/alembic/versions) · [`apps/api/tests/`](apps/api/tests) · [`apps/api/evals/`](apps/api/evals) | 資料庫遷移、API 測試與 AI 評測 |
| [`packages/api-types/`](packages/api-types) | OpenAPI 匯出、產生器與 TypeScript 型別 |
| [`docker-compose.yml`](docker-compose.yml) · [`nginx/`](nginx) · [`.github/workflows/`](.github/workflows) | 容器服務、反向代理、CI 與發佈 |
| [`Makefile`](Makefile) · [`scripts/ims.ps1`](scripts/ims.ps1) | Linux／macOS 與 Windows 的指令入口，目標名稱相同 |
| [`apps/api/scripts/scheduler.py`](apps/api/scripts/scheduler.py) · [`scripts/backup.sh`](scripts/backup.sh) · [`scripts/service_backup.py`](scripts/service_backup.py) | 內建排程器、每日線上備份、停機備份與還原工具 |
| [`.env.example`](.env.example) | 環境變數範本與說明 |

## API 規格

FastAPI 提供 Swagger UI `/api/docs`、ReDoc `/api/redoc` 與 `/api/openapi.json`。開發環境預設開啟，可用 `API_DOCS_ENABLED` 覆寫。儲存庫也提供 [OpenAPI 匯出](packages/api-types/openapi.json)與[型別產生工具](packages/api-types/README.md)。

## 文件目錄

| 路徑 | 內容 |
| --- | --- |
| 根目錄 | 雙語 README、使用手冊、功能詳述、設計說明、部署指南與變更紀錄 |
| [`docs/`](docs/README.md) | 架構、開發、驗收、AI、排程與 v2 路線圖 |
| [`docs/product/`](docs/product/README.md) | 使用需求與依任務整理的產品流程 |
| [`docs/qa/`](docs/qa/README.md) | v2 驗收與測試準備 |
| [`docs/archive/`](docs/archive/README.md) | 已下線版本文件，含 [v1 歷史驗收清單](docs/archive/v1/acceptance.md) |
| [`docs/design/`](docs/design) | [用語表](docs/design/glossary.md)、UI／UX 準則檢核表與外部準則的對照檢視、Phase 59 改版筆記；現行規範仍以 [DESIGN.md](DESIGN.md) 為準 |
| [`docs/operations/`](docs/operations/service-backup.md) | 整站備份、自動備份與還原演練 |
| [`docs/plans/`](docs/plans/README.md) | 各期實作計畫與舊評估；最近一輪見下表 |
| [`docs/superpowers/`](docs/superpowers/README.md) | v2 重寫期間的設計規格與實作計畫，供追溯使用 |
| [`docs/progress-*.md`](docs/README.md#歷史紀錄) | 分期進度、當時測試基線與已知限制 |

### Phase 53–58 計畫（2027-01）

計畫文件保存當時的設計決策與驗證紀錄，可能與整合後的行為不同；現行行為以[功能詳述](FEATURES.md)、[部署指南](Deployment_Guide_zh-TW.md)與[變更紀錄](CHANGELOG.md)為準。

| Phase | 計畫 |
| --- | --- |
| 53 | [部署架構、內建排程與自動備份](docs/plans/2027-01-01-phase53-deploy-architecture.md) |
| 54 | [邀請制註冊與 LINE／Google 登入](docs/plans/2027-01-01-phase54-oauth-invite.md) |
| 55 | [LINE webhook、綁定碼與家庭 LINE 群組](docs/plans/2027-01-01-phase55-line-webhook-group.md) |
| 56 | [電子發票 QR 掃描匯入](docs/plans/2027-01-01-phase56-einvoice-qr-import.md) |
| 57 | [條碼查商品資料](docs/plans/2027-01-01-phase57-barcode-product-lookup.md) |
| 58 | [財產清冊匯出](docs/plans/2027-01-01-phase58-asset-inventory-export.md) |

### Phase 59 改版筆記（2027-01）

各工作流交接時寫下的紀錄：改了哪些畫面、依據哪一條設計規則、哪些沒有做。筆記是當時的快照，其中幾處已被後續的修正取代（例如家庭共用的位置與分類、編輯者的權限、新建根節點的預設）；現行行為以[功能詳述](FEATURES.md)、[使用手冊](User_Manual_zh-TW.md)與[變更紀錄](CHANGELOG.md)為準。

| 筆記 | 範圍 |
| --- | --- |
| [WS-1](docs/design/redesign-notes/ws1-handoff.md) | 基礎層：外殼、導覽、共用元件、登入後返回 |
| [WS-2](docs/design/redesign-notes/ws2-home.md) | 首頁、我的家、通知 |
| [WS-3](docs/design/redesign-notes/ws3-items.md) | 物品清單、表單、物品頁、垃圾桶 |
| [WS-4](docs/design/redesign-notes/ws4-flows.md) | 掃描、採買、盤點、清單、公開分享 |
| [WS-5](docs/design/redesign-notes/ws5-places-family.md) | 位置、分類與標籤、家人共用 |
| [WS-6](docs/design/redesign-notes/ws6-settings.md) | 設定 |
| [WS-7](docs/design/redesign-notes/ws7-auth-analytics.md) | 登入與公開頁、離線、統計與報表 |
| [WS-8](docs/design/redesign-notes/ws8-backend.md) | 後端：實際操作驗收後的修正、Migration `0050`／`0051`、契約變更 |

版本變更見[變更紀錄](CHANGELOG.md)，v2 實作階段見 [v2 路線圖](docs/v2-roadmap.md)。歷史規格與計畫可能引用當時的路徑。v1 的專案快照保留於 `v1-final` tag。
