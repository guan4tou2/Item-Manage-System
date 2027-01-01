# Phase 56：電子發票 QR 掃描匯入

- **狀態**：已實作（分支 `swarm/einvoice`，未推送）
- **日期**：2027-01-01
- **基線**：`chore/deps-audit-windows-build`（076c4e9）；Alembic head `0047`
- **整合後更新（2027-01-02）**：已併入整合分支，行為沒有改變；整合後 Alembic head 為 `0049`（本期未新增 migration）。本文其餘內容保留實作當時的紀錄；「文件待補」已整合進 README、FEATURES、CHANGELOG、使用手冊與部署指南，現行行為以那些文件為準。
- **來源**：家庭自架需求——所有採買都在台灣，紙本電子發票證明聯上的兩個 QR Code 已載明發票表頭與品項

## 現況與問題

- 掃描頁（`/scan`）只認得本系統的物品／位置 QR 與商品一維條碼。
- 採買入庫有兩條路：手動新增，或 Phase 33／38／48 的 AI 收據辨識（需 Gemini 金鑰、有配額、辨識結果要人工核對）。
- 電子發票的 QR Code 是結構化資料：字軌號碼、日期、總計、賣方統編、品名／數量／單價都在條碼裡，不需要 AI，也不需要向財政部申請 API 金鑰。

## 目標

1. 掃描發票上的 QR Code 後，正確帶出發票表頭與品項。
2. 使用者看過解析結果並確認後才建立資料；建立的是**待確認草稿**，逐項接受才入庫。
3. 沿用既有的收據草稿／整張收據／人工核對／採買收據品項，不另立一套。
4. 同一張發票匯入第二次要擋下。
5. 不使用 AI、不需任何政府 API 金鑰、不對外連線。

## 規格來源

財政部財政資訊中心《電子發票證明聯一維及二維條碼規格說明》**版本 1.9（民國 111 年 5 月）**，第貳章「二維條碼規格」。
下載自電子發票整合服務平台：`https://www.einvoice.nat.gov.tw/static/ptl/ein_upload/attachments/1575448081679_0.pdf`
（同站 `download/20.pdf` 為較舊的排版）。

規格定義的內容：

| 項目 | 規格 |
|------|------|
| 左方條碼前 77 碼 | 字軌號碼 10、開立日期 7（民國年月日）、隨機碼 4、銷售額 8（十六進位，未稅；無法分離稅項記 `00000000`）、總計額 8（十六進位，含稅）、買方統編 8（消費者為 `00000000`）、賣方統編 8、加密驗證資訊 24（AES＋Base64） |
| 77 碼之後 | 以 `:` 區隔：營業人自行使用區 10 碼（未用為 `**********`）、二維條碼記載完整品目筆數、該張發票交易品目總筆數、中文編碼參數（`0` Big5、`1` UTF-8、`2` Base64、`3` 境外電商 UTF-8）、`品名:數量:單價` 重複、補充說明 |
| 境外電商（參數 3） | 品目前多兩欄各 10 碼：銷售額、總計額（8 碼十六進位整數＋2 碼十六進位小數，例 363.99 → `0000016B63`）；77 碼內的金額記 0 |
| 右方條碼 | 以 `**` 起始，直接接續左方不敷記載的內容 |
| 補充說明 | 折扣、點數折抵等無數量的品目可不記載；品目數是項目數不是數量加總；B2B 發票隨機碼為 4 個空白 |

規格書附三組範例（Big5／UTF-8／Base64），皆已寫成測試。

## 設計決策

### D1：解析只有一份，放在 API（`app/services/einvoice_qr.py`）

- 純函式、無 DB、無網路，`parse(codes) -> ParseOutcome`，任何輸入都不丟例外。
- 放伺服器的理由：建立草稿與去重都在伺服器，金額與品項不能信任前端自行解析的結果；pytest 可直接以規格書範例驗證；將來 LINE Bot 或批次匯入可共用。
- 前端 `lib/scan/einvoice.ts` 只做**分流**（這是不是左／右條碼）與收集兩個條碼的原文，不解析欄位。分流用的正規表示式與伺服器相同，伺服器另驗日期合法性並為最終裁決。

### D2：不新增資料表——`receipt_id` 由發票決定

`receipt_id = uuid5(固定命名空間, "{owner_id}:{字軌號碼}:{民國日期}")`

- 同一人同一張發票永遠得到同一個 `receipt_id`，用既有索引 `ix_ai_draft_items_owner_receipt` 就能查出是否匯入過，**不需要 migration**（保留的 `0051` 未使用）。
- 鍵含開立日期：字軌號碼會跨年度重複使用。
- 鍵含 `owner_id`：`ai_receipt_reviews` 以 `receipt_id` 為主鍵，且草稿僅本人可見。
- 並行保護：PostgreSQL 以 `pg_advisory_xact_lock` 序列化同一張發票的匯入；SQLite 為單寫入者。

### D3：重複的定義

- 該 `receipt_id` 下有任何**非丟棄**的草稿（含已接受）→ 重複：`/parse` 回 `duplicate_receipt_id`，`/import` 回 409 `einvoice_duplicate`。
- 全部丟棄＝使用者放棄了上次匯入（例如第一次只掃到左方條碼）→ 允許重新匯入；舊的丟棄列與該收據的人工核對會先刪除，避免新舊列混在同一張收據。

### D4：匯入結果就是收據草稿

- `AiDraftItem(source='receipt', status='ready', image_id=None)`，`payload.receipt`／`payload.receipt_item` 與 AI 收據同形狀。
- `ReceiptSnapshot` 純新增三個選填欄位：`origin='einvoice'`、`invoice_number`、`seller_tax_id`。舊資料缺鍵為 `None`。
- 因此下列全部沿用、零改動：`GET /api/ai/drafts`、`POST /api/ai/drafts/{id}/accept`、`/discard`、`GET /api/ai/receipts/{id}`、`PUT/DELETE .../review`、採買 `receipt_draft_id`（`ShoppingEvent.receipt_id` 連回這張發票）。
- 不扣 AI 配額、未設 `GEMINI_API_KEY` 也能用。

### D5：品目如何變成草稿

| 條碼上的品目 | 處理 |
|--------------|------|
| 數量為正整數 | 數量、單價照記，小計＝數量 × 單價 |
| 數量含小數（秤重品、油品） | 以 1 件入庫，單價＝小計 |
| 數量 ≤ 0 或單價為負（折扣、折抵） | 不建立草稿；金額合計為收據層級 `discount` |
| 品名空白 | 以「字軌號碼 #序號」代替 |
| 超過 50 列（同 AI 收據上限） | 只建立前 50 列，`truncated=true` |

對帳沿用 `receipt_balance.compute_balance`。品項若為未稅價（合計等於銷售額，常見於 B2B）→ 差額記為 `tax`。

### D6：端點

| 端點 | 說明 |
|------|------|
| `POST /api/einvoice/parse` | body `{codes: [1–2 個字串]}`，順序不拘。回 `EinvoicePreview`，不寫入。 |
| `POST /api/einvoice/import` | body 另可帶 `merchant`（≤100 字，選填）。201 回 `ReceiptCreateResponse`（與 AI 收據相同）。 |

錯誤：422 `einvoice_invalid`／`einvoice_left_required`／`einvoice_no_items`；409 `einvoice_duplicate`。兩者皆掛 `WriterGuardRoute`（viewer 403）。

### D7：店名

條碼只有賣方統編，沒有店名。預覽時可選填「商店名稱」，寫入快照的 `merchant`（採買的店家欄位會帶入）。未填時收據標頭顯示「統編 12345678」。

### D8：掃描流程

1. 掃到左方或右方條碼（順序不拘）→ 出現「電子發票」面板。
2. 先掃到右方 → 請使用者掃左方。
3. 掃到左方 → 呼叫 `/parse`。若條碼記載的品項都在左方 → 直接顯示預覽；否則提示繼續掃右方，相機自動重啟。可選「只匯入已讀到的品項」。
4. 預覽：發票號碼、開立日期、賣方統編、買方統編（若有）、總計、品項（數量 × 單價、小計）、提醒（品項不完整、金額不符、品名可能亂碼）。
5. 按「匯入 N 個品項為草稿」→ 建立草稿並跳到草稿佇列；在那裡逐項確認入庫。
6. 已匯入過 → 顯示「這張發票已經匯入過」與既有收據連結，不提供匯入。

### D9：與 Phase 57（一維條碼查商品）的邊界

`qr-scanner-view.tsx` 只動五處、共約 15 行：兩個 import、一個 hook、`handleDecoded` 最前面的一個分支、`reset()` 內一行、JSX 一個區塊。條碼 lookup 分支未動。其餘邏輯都在新檔。

### D10：既有收據元件的小幅調整

- `receipt-group-header.tsx`：`origin='einvoice'` 時以「電子發票 AB-12345678」取代頁數；無店名時顯示統編。
- `receipt-detail.tsx`：電子發票沒有照片，以說明文字取代「圖片無法顯示」。
- `draft-card.tsx`：品名不是 AI 產生，改用文字來源標籤「電子發票」取代 `AiMark`（DESIGN.md §7.2：外部資料使用文字來源標籤）。

### D11：介面狀態（DESIGN.md §7.4）

| 狀態 | 行為 |
|------|------|
| 載入 | 「解析發票中…」（`role=status`） |
| 錯誤 | 格式不符：說明＋取消，不給無效的重試；網路／伺服器錯誤：重試＋取消 |
| 匯入失敗 | 保留預覽與已填的店名，行內錯誤，可再按一次 |
| 部分完成 | 品項不完整時列出「只記載 N 個中的 M 個」 |
| 重複 | 既有收據連結＋「掃描下一張」 |
| 唯讀成員 | 403 → 「唯讀成員無法匯入發票」 |

## 解析器涵蓋範圍與已知限制

涵蓋：左右條碼任意順序、只有左方、右方為空（`**`）、欄位被切在左右之間、Big5／UTF-8／Base64／境外電商、Base64 的兩種實務變體（整段串接後才解碼、只有品名欄位編碼）、小數數量、負單價、品名含冒號（至多兩個）、補充說明、筆數欄位缺漏或為 0、BOM 與行尾、B2B 空白隨機碼、長度與品目數上限、3000 組隨機變異輸入不丟例外。

限制：

1. **品名是營業人印在條碼裡的字**，常是 POS 簡稱或被截短，不等於商品全名；需在草稿中修正。
2. **條碼容量有限**：營業人只記載放得下的品目（「記載完整品目筆數」可小於「交易品目總筆數」）。此時掃完兩個條碼仍不完整，介面會提示對照紙本。
3. **營業人可省略**：折扣／點數折抵等無數量的品目、店名（條碼沒有此欄位）、稅額分離（銷售額記 0）。
4. **Big5 品名取決於掃描引擎**：瀏覽器回傳的是已解碼的字串。被當成 Latin-1 的情形可無損還原；被誤判為 Shift_JIS 等則無法還原，且無法可靠偵測（只有出現 U+FFFD 時會提示）。
5. **不驗證加密驗證資訊**：需要營業人金鑰，消費端無從驗證；本功能只把條碼當作資料來源，不做真偽判斷。
6. 掃到 A 發票的左方與 B 發票的右方無法察覺（右方條碼不含發票識別）。
7. 去重以「本人」為範圍：家人各自掃同一張紙本發票不會互相擋下。

## 明確不在本期範圍

- 財政部電子發票 API（載具、手機條碼、雲端發票歸戶）——需申請 AppID／API Key。
- 統編 → 店名對照（商工登記開放資料）。
- 一維條碼（Code 39，兌獎用）與對獎。
- 手動貼上條碼文字匯入。
- 家庭成員之間的跨人去重。

## 驗證

| 項目 | 結果 |
|------|------|
| `pytest tests/test_einvoice_qr.py tests/test_einvoice_api.py`（`PYTHONUTF8=1`） | 72 passed（解析器 50、端點 22） |
| 連同既有收據／草稿／採買／OpenAPI 測試一起跑 | 192 passed |
| `ruff check .` | 通過 |
| Web `pnpm test`（新增 5 檔 43 項） | 1120 passed、1 failed——`lib/offline/engine-artifact.test.ts`，Windows CRLF 檢出造成的既有失敗（基線 1077／1078），與本期無關 |
| Web `typecheck`、`lint` | 通過 |
| PostgreSQL 16（拋棄式容器 `ims-wt-einvoice-pg`，已移除） | `alembic upgrade head` 後：6 個並行匯入恰 1 個成功、5 個 409；丟棄後重新匯入得到 3 列 `ready` |

測試資料全部依規格書組出（含規格書的三組範例），另有一項把規格書範例印成 QR 影像再以 zxing-cpp 解碼的往返測試。

## 未驗證項目

- **沒有掃描任何真實發票。** 各家 POS 的實際輸出（品名編碼、筆數欄位、右方條碼的接續方式、折扣列的寫法）只依規格書與常見變體推定。
- 沒有以瀏覽器實機操作相機流程（本分支不得啟動 dev server／瀏覽器）；DESIGN.md §9 的瀏覽器核對與截圖待合併後補做，尤其是手機上相機重啟讀取第二個條碼的體感，以及兩個條碼同時入鏡時引擎回傳哪一個。
- 瀏覽器原生 `BarcodeDetector` 與 `@zxing/browser` 對 Big5 條碼回傳的字串未實測。
- `packages/api-types` 只在本機重新產生以通過型別檢查，**未提交**；合併後需由主線重新產生。

## 文件待補

以下文字請併入共用文件（本分支不得修改這些檔案）。

### FEATURES.md／README.md（功能清單）

> **電子發票 QR 掃描匯入**：在掃描頁對準紙本電子發票證明聯上的兩個 QR Code，即可帶出發票號碼、日期、賣方統編、總計與品項（數量、單價），確認後匯入為待確認草稿，再逐項入庫。不使用 AI，也不需要財政部 API 金鑰；同一張發票不會重複匯入。

### README_EN.md

> **Taiwan e-invoice QR import**: scan the two QR codes on a printed e-invoice to read the invoice number, date, seller tax ID, total and line items, review them, and import them as drafts. No AI and no government API key required; the same invoice cannot be imported twice.

### User_Manual_zh-TW.md（掃描章節新增一節）

> #### 掃描電子發票
>
> 1. 開啟「掃碼」，將相機對準發票上的 QR Code（左右各一個，先掃哪一個都可以）。
> 2. 畫面出現「電子發票」後，依提示再掃另一個 QR Code。若品項都記在左方條碼，會直接顯示內容。
> 3. 核對發票號碼、日期、總計與品項。條碼沒有店名，可自行填寫「商店名稱」。
> 4. 按「匯入 N 個品項為草稿」。系統會帶你到草稿佇列，逐項確認名稱、分類、位置後才會加入物品。
> 5. 若顯示「這張發票已經匯入過」，可點連結查看先前匯入的內容。
>
> 注意事項：
> - 品名是店家印在條碼裡的簡稱，可能被截短，請在草稿中修正。
> - 品項很多時，店家可能只把一部分記在條碼裡；畫面會提示還有幾項需要對照紙本補上。
> - 折扣不會變成物品，只會記在收據的折扣金額。
> - 秤重商品（數量有小數）以 1 件入庫，金額為該列小計。
> - 只有載具、沒有紙本的雲端發票無法用此方式匯入。

### docs/ARCHITECTURE.md

> - `app/services/einvoice_qr.py`：電子發票二維條碼解析（純函式，依財政部規格 1.9 版）。
> - `app/services/einvoice_service.py`、`app/routes/einvoice.py`：`POST /api/einvoice/parse`、`/import`。匯入產生 `source='receipt'` 的草稿，`payload.receipt.origin='einvoice'`；`receipt_id` 為 UUIDv5（本人＋字軌號碼＋開立日期），以此去重，無新資料表。

### CHANGELOG.md

> - 新增：電子發票 QR 掃描匯入（Phase 56）。掃描頁可辨識電子發票證明聯的左右 QR Code，預覽後匯入為收據草稿；重複匯入會被擋下。

### DOCS_INDEX.md

> - `docs/plans/2027-01-01-phase56-einvoice-qr-import.md` — Phase 56 電子發票 QR 掃描匯入

### DESIGN.md §7.5（功能狀態細節，新增一列）

> | 電子發票匯入 | 「解析發票中…」 | 條碼未記載可入庫品項 → 說明並建議改用收據辨識或手動新增 | 格式不符：說明＋取消；連線失敗：重試 | 建立草稿後前往草稿佇列並提示筆數 | 品項不完整／金額不符時列出提醒，仍可匯入 |

### 環境變數／部署

無新增環境變數、無 migration、無新相依套件。

## 實作結果

新增：

- API：`app/services/einvoice_qr.py`、`app/services/einvoice_service.py`、`app/routes/einvoice.py`、`app/schemas/einvoice.py`
- API 測試：`tests/einvoice_fixtures.py`、`tests/test_einvoice_qr.py`、`tests/test_einvoice_api.py`
- Web：`lib/scan/einvoice.ts`、`lib/api/einvoice.ts`、`lib/hooks/use-einvoice.ts`、`components/scan/einvoice-panel.tsx`
- Web 測試：`lib/scan/einvoice.test.ts`、`lib/scan/einvoice-fixtures.ts`、`lib/api/einvoice.test.ts`、`components/scan/einvoice-panel.test.tsx`、`components/scan/qr-scanner-view.einvoice.test.tsx`、`components/ai/einvoice-origin.test.tsx`

修改（皆為小幅、純新增）：

- `app/main.py`（註冊 router）、`app/schemas/ai.py`（`ReceiptSnapshot` 三個選填欄位）
- `components/scan/qr-scanner-view.tsx`、`app/(app)/scan/page.tsx`
- `components/ai/receipt-group-header.tsx`、`receipt-detail.tsx`、`draft-card.tsx`
- `messages/zh-TW.json`、`messages/en.json`（新增頂層 `einvoice`，40 個鍵）

未使用：Alembic `0051`、新環境變數、新相依套件。
