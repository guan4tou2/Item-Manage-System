# 文件索引

[繁體中文 README](README.md) · [English README](README_EN.md)

## 使用者

| 我想做什麼 | 文件 |
| --- | --- |
| 查詢介面上的操作步驟 | [使用手冊](User_Manual_zh-TW.md) |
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
| 驗收功能與端到端流程 | [v2 驗收清單](docs/qa/acceptance.md) |
| 查詢 AI 設定、行為與測試模式 | [AI 說明](docs/ai.md) |
| 整合 API 或產生 TypeScript 型別 | [API 規格](#api-規格) |

## 部署與維運

| 我想做什麼 | 文件 |
| --- | --- |
| 部署服務、設定環境變數或診斷服務 | [部署指南](Deployment_Guide_zh-TW.md) |
| 備份家庭資料庫與圖片、還原演練 | [完整服務備份與還原](docs/operations/service-backup.md) |
| 設定外部 cron、到期提醒或定期報表 | [排程指南](docs/scheduling.md) |
| 設定 AI 服務或找出 AI 請求失敗原因 | [AI 說明](docs/ai.md) |

## 原始碼目錄

| 路徑 | 內容 |
| --- | --- |
| [`apps/web/app/`](apps/web/app) | Next.js App Router 頁面、路由群組與版型 |
| [`apps/web/components/`](apps/web/components) | 功能元件與共用 UI |
| [`apps/web/lib/`](apps/web/lib) · [`apps/web/messages/`](apps/web/messages) | API client、前端共用邏輯與語系字串 |
| [`apps/web/tests/`](apps/web/tests) | Playwright 端到端測試。Vitest 單元與元件測試隨原始碼放置 |
| [`apps/api/app/routes/`](apps/api/app/routes) · [`apps/api/app/schemas/`](apps/api/app/schemas) | FastAPI 路由與請求、回應資料結構 |
| [`apps/api/app/services/`](apps/api/app/services) · [`apps/api/app/repositories/`](apps/api/app/repositories) · [`apps/api/app/models/`](apps/api/app/models) | 業務邏輯、資料存取與 ORM 模型 |
| [`apps/api/alembic/versions/`](apps/api/alembic/versions) · [`apps/api/tests/`](apps/api/tests) · [`apps/api/evals/`](apps/api/evals) | 資料庫遷移、API 測試與 AI 評測 |
| [`packages/api-types/`](packages/api-types) | OpenAPI 匯出、產生器與 TypeScript 型別 |
| [`docker-compose.yml`](docker-compose.yml) · [`nginx/`](nginx) · [`.github/workflows/`](.github/workflows) | 容器服務、反向代理、CI 與發佈 |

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
| [`docs/plans/`](docs/plans/README.md) | 各期實作計畫與舊評估 |
| [`docs/superpowers/`](docs/superpowers/README.md) | v2 重寫期間的設計規格與實作計畫，供追溯使用 |
| [`docs/progress-*.md`](docs/README.md#歷史紀錄) | 分期進度、當時測試基線與已知限制 |

版本變更見[變更紀錄](CHANGELOG.md)，v2 實作階段見 [v2 路線圖](docs/v2-roadmap.md)。歷史規格與計畫可能引用當時的路徑。v1 的專案快照保留於 `v1-final` tag。
