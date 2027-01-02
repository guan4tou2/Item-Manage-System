# docs 目錄

完整導覽、使用手冊、部署指南與原始碼位置見[文件索引](../DOCS_INDEX.md)。

## 分類原則

| 目錄 | 放置內容 | 現行依據 |
| --- | --- | --- |
| [`product/`](product/README.md) | 使用者需求、功能對照、角色、端到端操作路徑 | [需求與功能對照](product/requirements-features.md) · [使用者流程](product/user-flows.md) |
| [`qa/`](qa/README.md) | 需要操作驗證的情境與檢查清單 | [v2 驗收清單](qa/acceptance.md) |
| [`operations/`](operations/service-backup.md) | 家庭服務備份、自動排程與還原演練 | [完整服務備份與還原](operations/service-backup.md) |
| [`design/`](design/ux-guidelines-checklist.md) | [用語表](design/glossary.md)、UI／UX 準則檢核表與外部準則對照、[Phase 59 改版筆記](design/redesign-notes) | 現行規範以根目錄 [DESIGN.md](../DESIGN.md) 為準；介面用語以用語表為準 |
| [`plans/`](plans/README.md) | 依日期或 Phase 保存的實作計畫 | 僅供追溯，不作現行操作說明 |
| [`superpowers/`](superpowers/README.md) | v2 重寫時的規格與計畫 | 僅供追溯；現行 UI 規則以根目錄 [DESIGN.md](../DESIGN.md) 為準 |
| [`archive/`](archive/README.md) | 已下線版本的原始文件 | 僅供歷史查詢 |

架構、開發、AI 與排程等跨職能指南暫留 `docs/` 根目錄，保留既有連結。`progress-*.md` 與 `v2-roadmap.md` 是當時的進度快照，不應用來推斷本次測試結果。新增文件先判斷讀者與用途，再放入上述類別；根目錄只保留跨類別入口與指南。

## 產品、開發與維運

| 主題 | 文件 |
| --- | --- |
| 產品需求與操作 | [需求與功能對照](product/requirements-features.md) · [使用者流程](product/user-flows.md) |
| 系統與程式碼 | [系統架構](ARCHITECTURE.md) · [開發指南](DEVELOPMENT.md) |
| 功能檢查 | [v2 驗收清單](qa/acceptance.md) |
| 服務設定 | [AI 說明](ai.md) · [排程指南](scheduling.md) · [完整備份與還原](operations/service-backup.md) |

## 歷史紀錄

- [v1 歷史驗收清單](archive/v1/acceptance.md)保留 v1 的路由與操作方式。
- [v2 路線圖](v2-roadmap.md)記錄子專案、各 Phase 與當時的驗證基線。
- [階段計畫](plans)保留實作計畫與評估。v2 重寫時的文件另見[設計規格](superpowers/specs)與[實作計畫](superpowers/plans)。

| Phase | 進度紀錄 |
| --- | --- |
| 22–34 | [2026-10-19](progress-2026-10-19.md) |
| 35–39 | [2026-10-22](progress-2026-10-22.md) |
| 40–43 | [2026-10-23](progress-2026-10-23.md) |
| 44 | [2026-11-14](progress-2026-11-14.md) |
| 45–46 | [2026-11-14，續](progress-2026-11-14-b.md) |
| 47–52 | [2026-11-14，續二](progress-2026-11-14-c.md) |
