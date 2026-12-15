# Item-Manage-System

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. When in doubt, invoke the skill.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Ship/deploy/PR → invoke /ship or /land-and-deploy
- Save progress → invoke /context-save
- Resume context → invoke /context-restore

## Design system

- 任何 UI 或視覺變更前先讀根目錄 [DESIGN.md](DESIGN.md)。它是產品設計脈絡、視覺規則、元件、互動狀態與無障礙驗收的唯一現行規範。
- 設計 token 實作位於 [globals.css](apps/web/app/globals.css) 與 [tailwind.config.ts](apps/web/tailwind.config.ts)。元件使用語意 token。

### 前端護欄

- 禁止裝飾用紫色漸層、固定三張功能卡片、眉標文字、脈衝圖示、發光文字與介面文案中的表情符號。
- 禁止為每個欄位塞入 Lucide 圖示、虛構主視覺儀表板、大段文字牆，以及用 Sarah Chen、Marcus Chen 等假名字填充畫面。保留使用者真實輸入。
- 修改前依 [DESIGN.md §7.1](DESIGN.md#71-導覽與版面) 確定主要任務，優先沿用專案現有 shadcn/ui 元件與語意色。參考外站時記錄採用的具體原則，不複製整頁或直接執行來源不明的安裝腳本。
- 修改後用瀏覽器操作受影響流程，按 [DESIGN.md §9](DESIGN.md#9-使用檢查) 核對正常、空白、錯誤、重試、慢速、鍵盤與手機狀態。保存去識別化截圖，修正後用相同條件重測。
