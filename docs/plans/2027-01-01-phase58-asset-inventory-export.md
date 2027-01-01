# Phase 58：財產清冊匯出（保險理賠／搬家）

- **狀態**：✅ 實作完成，待主代理整合與瀏覽器驗證
- **日期**：2027-01-01
- **基線**：`chore/deps-audit-windows-build`；Alembic head `0047`，本期**不新增 migration**
- **整合後更新（2027-01-02）**：**D14 的等候行為已改變**：同時最多 2 份 PDF 在產製，額滿時立即回 `503` 與 `Retry-After: 30`，不再等候最多 30 秒（避免請求佔住 worker）。本文其餘內容保留實作當時的紀錄；「文件待補」已整合進 README、FEATURES、CHANGELOG、使用手冊與部署指南，現行行為以那些文件為準。
- **來源**：家庭自架使用情境——火災、淹水、失竊後向保險公司申請理賠，以及搬家清點，都需要一份「家裡有什麼、值多少、憑證在哪」的清冊。系統已存有所需資料（資產檔案、批次成本、照片、位置、保固紀錄），但沒有匯出方式。

---

## 目標與範圍

- **做**：財產清冊 PDF（可列印或寄給保險公司）與同一批列的 CSV。每件物品列出名稱、照片縮圖、分類、位置路徑、數量、品牌／型號、序號、購買日期／金額／商店、保固狀態、估計價值；封面列出製表人／家庭群組、產製時間（Asia/Taipei）、件數、估計價值合計與頁碼。
- **做**：篩選條件——位置（含下層）、分類、最低估計價值、只含已建立資產檔案的物品。
- **做**：設定 › 資料匯出入 的入口與篩選對話框，zh-TW／en。
- **不做**：折舊或市價估算、外幣換算、附件（收據／保固書掃描檔）內嵌、排程寄送、清冊存檔或分享連結、簽章。

---

## 設計決策

### 範圍與權限

- **D1 預設只含本人物品，另可選「含家庭共享物品」**（`scope=mine|visible`）。理由：保單通常以一戶為單位，火災波及的是整個家，只匯出自己名下的物品會漏掉家人登錄的共用家電；但資產檔案是擁有者限定，不能因為匯出就放寬。因此兩種範圍都提供，並把「共享物品能列出哪些欄位」綁死在既有 API 已經公開的範圍。
- **D2 不新增任何讀取面**，逐欄對照既有 API：

  | 欄位 | 來源 | 他人共享物品 |
  |---|---|---|
  | 名稱、分類、位置路徑、數量、單位、擁有者帳號 | `GET /api/items`（`ItemRead`） | 列出 |
  | 照片 | `images_service.get_visible`（圖片擁有者須為物品擁有者） | 列出 |
  | 估計價值 | `ItemRead.cost`／批次 `unit_cost` | `hide_cost` 時不列出、不計入合計 |
  | 保固到期日 | `GET /api/home/records`（`visible_item`） | 列出 |
  | 品牌、型號、序號、購買日期／金額／商店 | `GET /api/living/assets/{item_id}`（`get_owned`） | **一律留白** |

- **D3 資產檔案的讀取條件與 `GET /api/living/assets/{item_id}` 相同**：物品擁有者＝請求者，且 `asset_files.owner_id`＝請求者。物品移轉後前任擁有者留下的列不會被讀到。
- **D4 成本未公開的物品不參與金額篩選**：`min_value` 只比對請求者可讀成本的物品，避免用篩選結果反推 `hide_cost` 的金額。
- **D5 位置與分類篩選沿用物品列表的語意**：位置以請求者自己的位置樹取子孫（他人的節點 → 明確無結果）；分類為完全相符。因此選了位置或分類後，他人共享物品通常不會符合（各人有自己的位置樹與分類）。
- **D6 唯讀家人也可匯出**：純讀取，與既有 CSV 匯出一致。
- **D7 稽核**：每次 PDF／CSV 匯出寫一筆 `asset_inventory.export`（`resource_type=asset_inventory`），`meta` 只記格式、範圍、篩選條件、符合件數、實際列出件數與是否截斷，不記任何物品內容或金額。摘要預覽（只有件數與合計）不記。

### 估值與幣別

- **D8 不另立估值規則**：每件的估計價值直接取 `repositories.valuation.item_value()`（Phase 49 D3：一般物品為成本 × 數量；啟用批次者為未耗盡批次 `數量 × coalesce(批次單價, 物品成本, 0)` 加總），未定價判定取同檔的 `item_unpriced()`，成本可見規則取月報 `valuation_parts` 的 `(owner = 我) OR NOT hide_cost`。`scope=mine` 的合計與 `GET /api/stats/value` 相同（有測試比對）。
- **D9 幣別為使用者偏好幣別**（預設 TWD），金額格式沿用 `report_render.money`；不做換算。資產檔案的購買金額（`purchase_total`，偏好幣別的百分之一）除以 100 後以同一格式呈現。
- **D10 估計價值是登錄的購入成本**，不含折舊；封面以小字說明計算方式，並註明「序號、購買憑證與保固以原始文件為準」。

### 大小、時間與穩定性

- **D11 上限**：PDF 最多 1000 件、300 張照片；CSV 最多 5000 列。超過時保留估計價值最高者，封面與回應標頭（`X-Asset-Inventory-Items`／`X-Asset-Inventory-Listed`）都標明「符合 N 件、列出 M 件」，封面合計仍為全部符合條件的物品，另列已列出部分的小計。
- **D12 縮圖**：原圖縮成最長邊 160px 的 JPEG（品質 72）再嵌入；JPEG 以 `Image.draft` 在解碼階段降採樣。只接受 JPEG／PNG／WEBP／GIF，原圖超過 4000 萬像素、超過 `max_image_bytes`、路徑不在 `MEDIA_DIR` 內、檔案遺失或解碼失敗一律略過並在封面註記張數。縮圖階段總時間預算 20 秒，用完後其餘照片略過。
- **D13 只用 `PIL.Image` 與 `PIL.ImageOps`**，不使用 `PIL.ImageMath`（有未修補的安全公告）。
- **D14 產製與串流**：PDF 在 threadpool 產製，寫入 `SpooledTemporaryFile`（4 MiB 以內留在記憶體），以 64 KiB 區塊串流；CSV 每 200 列輸出一批。同時最多 2 份 PDF 在產製，其餘等候最多 30 秒，逾時回 `503` 與 `Retry-After: 30`。
- **D15 字型與版面**：沿用 Phase 41 內附的 Noto Sans TC 與 CJK 斷行（`label_pdf_service._ensure_font`／`_wrap_text`）。每件固定列高、每頁 8 件，總頁數可預先算出，不需二次排版。
- **D16 CSV**：UTF-8 含 BOM、CRLF；儲存格以單引號中和試算表公式（沿用 `audit_service._csv_cell`）；金額為純數字方便加總；欄名依語系。

### 介面

- **D17 入口放在 設定 › 資料匯出入**（`/settings/data`）頁內，CSV 卡片下方新增「財產清冊」卡片。依 DESIGN.md §7.1「優先使用現有群組或頁內入口承載新功能」，不新增設定首頁入口（整合與資料群組已有多個入口），也不佔用我的家頁首的按鈕列。
- **D18 對話框**：範圍（單選，附各自會列出什麼的說明）、分類、位置、最低估計價值、只含資產檔案；下方即時預覽符合件數與合計；主要按鈕「下載 PDF」、次要「下載 CSV」。
- **D19 狀態**（DESIGN.md §7.4）：
  - 載入：預覽區顯示「正在計算符合的物品…」，保留區塊高度。
  - 空白：說明沒有符合條件的物品並停用下載。
  - 錯誤／重試：預覽失敗在區塊內顯示重試；匯出失敗以 `role="alert"` 顯示並保留所有篩選條件；`503` 另有「目前有其他清冊正在產生」的說法。
  - 送出：按鈕文字改為「正在產生 PDF…」，兩個按鈕與欄位停用，產生期間不可關閉對話框。
  - 部分完成：超過上限時 toast 說明列出幾件、共幾件，預覽區事先提示上限。
  - 驗證：金額欄位不合法時行內提示、`aria-invalid`，不送出請求。

---

## 端點

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/asset-inventory/summary` | 件數、估計價值合計、未定價與未公開成本件數、各上限 |
| GET | `/api/asset-inventory/export.pdf` | A4 PDF；`Content-Disposition: attachment; filename="asset-inventory-YYYYMMDD.pdf"` |
| GET | `/api/asset-inventory/export.csv` | 同一批列的 CSV |

共同查詢參數：`scope`（`mine`｜`visible`，預設 `mine`）、`location_id`、`category_id`、`min_value`（≥ 0）、`with_asset_file`（布林）。兩個匯出端點另接受 `lang`（`zh-TW`｜`en`，省略時取使用者語言偏好）。回應皆為 `Cache-Control: private, no-store`。

---

## 明確不在本期範圍

- 折舊、重置成本或市價估算；外幣換算。
- 把收據／保固書附件嵌入 PDF，或打包成 ZIP。
- 家庭群組層級的「代表全家」匯出（目前是「我看得到的」）；指定單一群組的篩選。
- 背景工作產製與完成通知（目前為同步產製，靠上限控制時間）。
- 備份匯出（`GET /api/backup/export`）與物品 CSV 匯出目前沒有稽核紀錄，本期未更動。

---

## 實作結果

### 變更檔案

- `apps/api/app/services/asset_inventory_service.py`：查詢、權限口徑、列組裝、CSV、稽核 meta。
- `apps/api/app/services/asset_inventory_pdf.py`：縮圖與 PDF 版面。
- `apps/api/app/routes/asset_inventory.py`、`apps/api/app/schemas/asset_inventory.py`：三個端點與摘要 schema。
- `apps/api/app/main.py`：新增一行 import 與一行 `include_router`。
- `apps/api/tests/test_asset_inventory.py`：19 個測試。
- `apps/web/lib/api/asset-export.ts`（＋測試）、`apps/web/components/asset-export/asset-export-dialog.tsx`、`asset-export-panel.tsx`（＋測試）。
- `apps/web/app/(app)/settings/data/page.tsx`：掛上入口卡片。
- `apps/web/messages/zh-TW.json`、`en.json`：新增頂層命名空間 `assetExport`（附加在檔尾，未更動既有鍵）。

### 驗證

- `PYTHONUTF8=1 pytest tests/test_asset_inventory.py`：19 passed。涵蓋未登入 401、預設範圍不含他人與已刪除物品、`scope=visible` 只多出共享物品且不含擁有者限定欄位與未公開成本、退出群組後共享物品消失、前任擁有者的資產檔案不被讀取、四種篩選與組合、合計與 `/api/stats/value` 一致（含批次）、CSV 欄位與公式中和、語系、PDF 以 pypdfium2 抽出中文文字與頁碼、縮圖嵌入與壞圖／缺檔略過、照片上限、列數上限、同時產製上限 503、稽核內容。
- `ruff check .`：通過。
- 拋棄式 PostgreSQL 16（容器 `ims-wt-export-pg`，用完即刪）：以 `Base.metadata.create_all` 建表後，手動跑過本人／家庭範圍、四種篩選、批次估值、PDF 與 CSV 產製，結果與 SQLite 相同。這是一次性腳本，不在測試套件內。
- Web：新增 14 個 vitest（API client 5、對話框與入口 9）全數通過；`pnpm typecheck`、`pnpm lint` 通過。完整 `pnpm test` 共 1092 個，唯一穩定失敗的是既有的 `lib/offline/engine-artifact.test.ts`（Windows 換行，與本期無關）；六個代理同時執行時另有 2–3 個既有測試因 5 秒逾時而不穩定（`location-select`、`audit-log-panel`、`items-list-client`），單獨重跑皆通過。

### 未驗證的部分

- **版面沒有經過人工審閱或實際列印**；僅由代理檢視以合成資料產生的樣本頁面影像。
- **沒有在瀏覽器操作過對話框**（本期規定不開瀏覽器與開發伺服器）；DESIGN.md §9 的鍵盤、手機寬度、慢速網路檢查待主代理整合後執行。
- 自動化測試只跑 SQLite；PostgreSQL 僅有上述一次性的手動確認，沒有經過 Alembic 建出的正式 schema。
- 沒有量測 1000 件／300 張照片的實際產製時間與記憶體用量。
- 內附字型是否涵蓋使用者輸入的所有字元未逐一驗證；缺字會顯示為缺字方框，不會中斷匯出。

---

## 文件待補

以下文字供主代理整合時寫入共用文件（本分支未更動這些檔案）。

### FEATURES.md／README.md（功能清單）

> **財產清冊匯出**：在「設定 › 資料匯出入」把物品整理成一份 PDF 或 CSV，供保險理賠或搬家使用。每件物品列出照片、分類、位置、數量、品牌型號、序號、購買日期／金額／商店、保固狀態與估計價值，封面附件數與估計價值合計。可依位置、分類、最低估計價值或「只含資產檔案」篩選；可選擇只匯出自己的物品，或連同家庭共享物品一起匯出（共享物品不含對方的資產檔案與未公開的成本）。

### README_EN.md

> **Property inventory export**: Settings › Data import/export produces a PDF or CSV inventory for insurance claims or moving. Each item lists its photo, category, location, quantity, brand and model, serial number, purchase date, price and store, warranty status and estimated value, with a cover page showing the item count and total. Filter by location, category, minimum value or "only items with an asset file", and choose between your own items or your own plus household-shared items (shared items never include the owner's asset file or a hidden cost).

### User_Manual_zh-TW.md（建議放在「資料匯出入」章節之後）

> #### 匯出財產清冊
>
> 1. 進入「設定 › 資料匯出入」，在「財產清冊」卡片按「匯出財產清冊」。
> 2. 選擇範圍：「只有我的物品」會帶出你在資產檔案填寫的品牌、型號、序號與購買資訊；「我的物品與家庭共享物品」另外列出家人共享給家庭群組的物品，但只有名稱、位置、數量、保固與對方公開的成本。
> 3. 視需要選擇分類、位置（包含底下所有層級）、最低估計價值，或勾選「只列出已建立資產檔案的物品」。下方會顯示符合的件數與估計價值合計。
> 4. 按「下載 PDF」取得可列印的清冊，或按「下載 CSV」用試算表開啟。
>
> 注意事項：
>
> - 估計價值是你登錄的成本乘以數量（啟用批次的物品依各批次單價加總），不含折舊。沒有填成本的物品不計入合計，封面會註明件數。
> - PDF 一份最多 1000 件、300 張照片，CSV 最多 5000 列；超過時保留估計價值最高的物品並在封面註明，請用位置或分類分批匯出。
> - 每次匯出都會留下稽核紀錄（只記篩選條件與件數）。
> - 清冊含序號與購買資訊，寄出前請確認收件對象。

### docs/ARCHITECTURE.md

> - `routes/asset_inventory.py` → `services/asset_inventory_service.py`（查詢與權限口徑）→ `services/asset_inventory_pdf.py`（reportlab 版面與 Pillow 縮圖）。估值共用 `repositories/valuation.py`，字型共用 `services/label_pdf_service.py`。PDF 在 threadpool 產製後串流；同時最多 2 份。

### CHANGELOG.md

> - 新增財產清冊匯出（PDF／CSV）：`GET /api/asset-inventory/summary`、`export.pdf`、`export.csv`，入口在「設定 › 資料匯出入」。匯出會寫入稽核（`asset_inventory.export`）。

### DOCS_INDEX.md

> - `docs/plans/2027-01-01-phase58-asset-inventory-export.md`：Phase 58 財產清冊匯出

### 其他建議（需主代理決定）

- `apps/web/messages/*.json` 的 `settings.index.pages.data.description` 目前是「以 CSV 批次匯入與匯出物品」，設定搜尋以此比對；建議改為「以 CSV 批次匯入與匯出物品，匯出財產清冊」（en：`Import and export items as CSV, export a property inventory`），否則在設定頁搜尋「財產清冊」找不到入口。本分支依規定未更動既有鍵。
- 若前端與 API 不同源，CORS 需把 `Content-Disposition`、`X-Asset-Inventory-Items`、`X-Asset-Inventory-Listed` 加入 `expose_headers`；目前經 nginx 同源，不受影響。
- `.env.example`、`docker-compose.yml`、nginx：本期沒有新增設定。PDF 產製時間受上限控制，但若 nginx 的 `proxy_read_timeout` 低於 60 秒，建議確認大量照片的匯出不會被中斷。
