# WS-3 物品：改版紀錄（Phase 59）

分支 `redesign/ws3-items`。範圍：`/items`、`/items/new`、`/items/[id]`、`/items/[id]/edit`、
`/items/[id]/label`、`/items/labels`、`/items/trash`、`/items/drafts`、`/items/drafts/receipts/[receiptId]`。

截圖在 `output/redesign/ws3/`：54 張改版前、54 張改版後（9 個路由 × 375／768／1280 × 淺色／深色），
另有 50 多張狀態截圖（`-after-<狀態>`，RO 相關的檔名帶 RO 編號）。

## 1. 各路由改了什麼

### `/items` 物品清單（S-05、最差畫面 #3、S-13、§4 第 12–14 列、RO-17、RO-19、RO-36）

- 手機改成 `RowList` 每列 44–45px：名稱、數量、取用 1／補貨 1。390×844 第一畫面從 2 件變成 10 件，
  第一列從 y=454 上移到 y=302（RO-36）。桌面是真的表格，名稱欄可排序，列高壓縮。
- 取用 1／補貨 1 直接在列上：一下完成，結果先反映在畫面，toast 有「復原」。低於安全庫存的列標「低於安全庫存」。
- 頁首只留「新增物品」一個主要按鈕；「用照片或收據新增」「找出重複的物品」「垃圾桶」收進 ⋯ 選單。
- 手機的篩選收在「篩選（n）」按鈕後面；到期切換、總件數、排序放同一列。
- 批次工具列改成固定在底部的一條：移動位置、標籤、分享範圍各自開對話框（原本擠在一列，1280px 時位置選單只剩 56px）。
  移到垃圾桶不跳確認框，toast 可復原。加標籤、移動之後選取會留著，只有移到垃圾桶才清掉（RO-19）。
- 刪除：頁首副標、`items.bulk.selectionHint`、批次刪除確認框、空狀態的說明卡片。
- 新增：有未儲存的新增物品草稿時，清單上方一行提醒「繼續填寫／捨棄」（RO-05）。

### `/items/new`、`/items/[id]/edit` 表單（S-06、最差畫面 #6、§4 第 15–17 列、RO-03、04、05、06、10、20–23）

- 名稱排第一並自動取得焦點；數量有加減鍵；位置、分類、到期日在第一屏。條碼與圖片、庫存與成本、
  描述／標籤／備註、自訂欄位、分享範圍各自收合，有值或有錯誤時自動展開。
- 送出列貼在底部，鍵盤出現時跟著上移（`visualViewport`），toast 顯示在它上方。
- 驗證全部是行內中文訊息加頂端摘要（`ErrorSummary`）：名稱只有空白、數量負數／小數／超過 2147483647、
  全形數字自動轉半形；名稱前後空白會去掉（RO-10、RO-23）。伺服器 422 對應回欄位，500／連不上顯示「沒有儲存」。
- 連點兩下只送一次；送出中按鈕文字不變，加上轉圈與 `aria-busy`。
- **草稿（RO-05）**：每張表單的內容存在這台裝置（localStorage，依使用者、保留兩週）。重新整理、
  點到底部導覽、登入逾時被帶去登入頁之後回來都會還原，並顯示「已還原上次沒儲存的內容。清除並重新填寫」。
  離開時 toast「還沒儲存的內容已保留 · 繼續填寫」；重新整理／關分頁前瀏覽器會先問（`beforeunload`）。
- **照片（RO-06）**：先擋不是圖片的檔案（PDF）；超過 1.5MB 先在裝置上縮到長邊 2000px；仍超過 10MB 才拒絕；
  欄位下寫出格式與 10MB 上限。上傳失敗時表單不讓你照樣存成功，要重選或按「不附照片」。上傳中不能送出。
- **批次追蹤（RO-03）**：新增時有「到期日」欄位，填了就等於開批次追蹤。開了之後數量欄改叫「第一批數量」，
  第一批明確帶這個數字與到期日，不再靠伺服器拿隱藏的預設值。實測 6 → 再進貨 10 = 16。
- **編輯的批次開關（RO-21）**：以前一撥就送出，現在跟其他欄位一樣按「儲存變更」才生效，按取消不會留下變更。
- **兩個分頁同時改（RO-04）**：PATCH 帶 `If-Match`（表單載入時的 `updated_at`），只送改過的欄位。
  412 時不寫入：留著輸入、列出對方改了哪些欄位（原值 → 新值）、可再按一次儲存（改用新的版本號，
  只寫自己改過的欄位）或「放棄我的修改，改用目前的內容」。實測：A 改名、B 改備註，最後兩個都在。
- 條碼查不到時顯示「查不到這個條碼的商品資料，請自行填寫名稱。」（RO-22）。
- 沒設定 AI 時不顯示「用照片或收據新增」與「使用 AI 辨識填入」（RO-20）；位置預設寫「（未指定位置）」。
- 連續新增保留分類與位置（維持原行為）。
- 刪除：`items.form.barcodeHint`、`costHint`、`customFieldsDescription`、`trackBatchesQuantityHint`、
  `batchCostHint`、`items.new.batchEntry.*` 宣傳卡片、每個欄位的圖示。

### `/items/[id]` 物品頁（S-06／S-18、最差畫面 #9、§4 第 18 列、RO-07、13、15、18、28）

- 數量放最大，下面就是取用 1／補貨 1／用完。用完時主要按鈕換成「補貨 1」。復原放在 toast，按鈕列不再跳動。
- 「用完」：一下歸零，可復原（RO-15，原本要 2 下加輸入剩餘數量）。「複製成新物品」帶入分類、位置、單位、
  庫存設定、標籤，不帶條碼、照片、數量（RO-15）。
- 名稱旁直接標：到期、低於安全庫存、借出逾期未還（RO-13）。
- 桌面兩欄：左邊庫存、批次、資料，右邊照片、提醒、分享範圍。只顯示有內容的欄位。
- 「移到垃圾桶」不跳確認框：回清單後 toast 可復原（RO-18），並和「轉移所有權」拉開距離。
- 別人分享的物品（RO-07）：直接寫「你可以取用和補貨；名稱、位置、借出等其他修改要由擁有者處理」，
  不顯示會失敗的編輯、借出、刪除。
- 找不到物品（含掃到沒分享的標籤，RO-28）：說明三種可能原因，給「回到物品清單」。
- 別名與份量、交接、近 30 天使用改成展開才載入的收合列。
- 關閉批次追蹤的確認框寫出物品名稱並用 destructive 樣式（S-11）。

### `/items/trash`

返回連結、`RowList`、共用的載入／錯誤／空白狀態；還原訊息帶物品名稱。

### `/items/[id]/label`、`/items/labels`（S-19）

螢幕上文字最小 12px（列印時縮回貼紙尺寸）；貼紙固定白底黑字，不跟深色模式換色；QR 替代文字翻譯；
沒帶物品進來時說明怎麼選並連到清單；一張都載不到時顯示錯誤與重試。

### `/items/drafts`、`/items/drafts/receipts/[receiptId]`（S-14）

- 標題改成「用照片或收據新增」（跟清單、新增頁的入口同名）；刪掉副標、空狀態提示、上傳區卡片外框。
- 部署沒設定 AI 時只有一行「這個部署沒有設定 AI，無法辨識照片或收據。」，不顯示上傳區；
  既有草稿（例如電子發票匯入的）仍可審核。
- 上傳區主要按鈕排在說明前面，處理中不換字。批量列與收據摘要去掉底色與外框。
- 收據頁：返回連結，找不到與載入失敗分開處理。

## 2. 驗證過的狀態（Playwright 1.66.1，375／390、768、1280，淺色與深色）

實際操作（不是只截圖）：

- 新增：空白送出 → 摘要與欄位錯誤；422 → 對應欄位；500 → 「沒有儲存」；連點 → 只有一筆 POST；
  重新整理 → 還原；點底部導覽 → 提示與清單提醒 → 回表單還原；登入逾時（模擬 401）→ 重新登入 → 清單提醒 → 還原。
- 照片：PDF → 訊息且沒送出；11.9MB PNG → 縮小後上傳成功（201）；失敗後存檔被擋。
- 清單：取用 1 → 復原；補貨 1；批次移到垃圾桶 → 復原。
- 物品頁：取用／補貨／用完 → 復原；自訂調整；請求失敗 → 訊息與重試；移到垃圾桶 → 復原；404；500 → 重試。
- 編輯：兩個分頁衝突（412）與再存一次；批次開關撥了按取消（沒有任何請求）／按儲存（才送出）。
- 垃圾桶還原；草稿上傳真的圖片 → 產生草稿 → 丟棄；AI 未設定（攔截 `/ai/status`）；
  空帳號（qa_empty）；檢視者（qa_member）；超長名稱與備註沒有橫向捲動；桌面 Tab 順序。

## 3. 手機點擊數

| 任務 | 改版前（實測報告） | 改版後 |
| --- | --- | --- |
| 新增一件（名稱、分類、位置、數量） | 9 下 + 5 次輸入 | 約 7 下 + 2 次輸入；只填名稱是 2 下 + 1 次輸入 |
| 新增有到期日的物品 | 12 下 | 同上再加 1 次日期輸入（同一頁） |
| 取用 1（從清單） | 搜尋 + 2 下 | 列上 1 下 |
| 用完 | 2 下 + 1 次輸入 | 1 下 |
| 編輯後儲存 | 編輯 + 儲存 2 下 | 相同 |
| 刪除與復原 | 4 下 | 1 下刪除、1 下復原 |

改版後的數字是照操作腳本數的，不是實測報告那種計數器。

## 4. 需要擁有者決定

1. **離開未儲存的表單**：現在是「內容留著 + 離開後提示可一步回去」，沒有擋住離開的確認框（只有重新整理／
   關分頁時瀏覽器會問）。理由是內容不會不見。如果要在點導覽時也先問一次，可以再加。
2. **登入逾時後回到表單**：重新登入後落在儀表板，草稿在「物品」清單上方提醒。要直接回到原頁需要
   登入流程帶回原網址（見 §5 給 WS-1 的請求）。
3. **分享給家人時的預覽步驟**（RO-20，多 2 下）：保留。這一步是確認家人會看到成本、備註等內容。
4. **批次加標籤預設是「加入」**（原本是取代全部標籤）。
5. `/items/labels` 與 `/locations/labels` 是否合併成一個列印頁。
6. 移到垃圾桶沒有帶 `If-Match`：可復原，而且物品頁的數量一直在變，帶了容易誤判成衝突。

## 5. 給其他工作流的請求

- **WS-1／FOUNDATION**：`app/(app)/layout.tsx` 轉去登入頁時帶 `?next=`，登入後回原頁（RO-05 的另一半）。
  登入表單在 hydration 完成前送出會變成原生 GET，帳密進網址（觀察到的問題）。
  `BlockEmpty` 不接受 `data-testid` 等屬性，目前外面多包一層。
- **WS-2／協作元件**：`ItemHandoff`、`AssetPanel`、`Reminders`、`LoanCard` 需要沒有卡片外框的模式
  （物品頁目前用選擇器拿掉或維持卡片）。`LoanCard` 的「新增借出」是頁面上第二個主要按鈕、預計歸還日是原始 ISO 字串、
  過去的日期沒有提醒（RO-13 剩下的部分）。`home.sharedBy` 已經沒有人用。
- **WS-8／後端**（這一輪沒有改 `apps/api`，multipart 驗證失敗回 500 的問題也沒有動，留給 WS-8）：
  - RO-14：沒有單一物品的異動紀錄端點（`/inventory/activity` 是全家最近 20 筆），物品頁做不出「誰在什麼時候拿了什麼」。
  - RO-16：搜尋只比對名稱與描述，標籤、備註、錯字、同義詞都要後端支援。
  - RO-17：清單 API 沒有「低於安全庫存」篩選，排序只有名稱／加入時間／到期日，數量欄不能排序。
  - RO-18：沒有永久刪除的端點，垃圾桶只能還原。
  - RO-13：清單 API 沒有借出資訊，清單上標不出逾期。
  - RO-07：編輯者能不能改別人分享的物品，規則由後端決定；畫面目前照現況說明。
- `pwa.update.description`：沒有任何 WS-3 的檔案使用，沒有動。

## 6. 範圍外但動到的檔案

`lib/offline/steps.ts`、`lib/offline/submission.test.ts`：`firstBatchBody()` 讓第一批帶上數量與到期日
（線上與離線重放共用）。

## 7. 訊息鍵

- 新增 107 個，都在 `items.*`，另有 `ai.drafts.notConfigured`、`inventory.actions.useAll`。
  主要群組：`items.list.*`（排序、選取、草稿提醒、取用／補貨結果）、`items.bulk.*`（對話框）、
  `items.form.*`（區段、驗證、草稿、照片、第一批）、`items.edit.conflict.*`、`items.detail.*`、`items.labels.*`。
- 刪除 57 個：`living.continueHint`、`ai.drafts.subtitle`、`ai.drafts.queue.retry`、`ai.drafts.empty.hint`、
  `ai.drafts.bulk.discarding`、`ai.receipts.extractingHint`、`ai.receipts.review.description`、
  `ai.receipts.detail.back`、`ai.receipts.detail.retry`、`ai.ask.description`、`ai.ask.thinking`、
  `items.trash.back`、`items.trash.restoring`、`items.new.batchEntry.title／description／cta／badgeLoading`、
  `items.list.hideFilters／cleared／consumedOne／expandBatches／collapseBatches`、
  `items.bulk.selectionHint／tagsPlaceholder／selectLocation／confirmDeleteTitle／confirmDeleteBody／confirmDelete`、
  `items.labels.summary／backToItems`、
  `items.form.barcodeHint／barcodeLookupAria／costHint／templateApplied／customFieldsDescription／uploadImageFirst／noImage／trackBatchesQuantityHint／trackBatchesEnabled／saving／batchCostHint`、
  `items.detail.confirmDelete／confirmDeleteBody／deleted／savingTemplate／customFieldsLoading／noCustomValues`、
  `items.batches.addDescription／emptyHint／retry`、`items.toast.deleted`、`inventory.actions.undo`、
  `household.sharedHint／privateHint`、`familyPlus.sharingPrivacy`、`consolidate.measureHint`、`sharePreview.description`。
- 29 個說明文字裡刻意留下的：`ai.drafts.upload.hint`（縮短成上限）、`ai.receipts.hint`（同一次採購要一起選，
  不然會變成多張收據）、`ai.receipts.review.note`（是欄位標籤）、`items.form.trackBatchesHint`、
  `trackBatchesLockedHint`（說明去哪裡關）、`consolidate.snapshot.description`（是欄位標籤）、
  `consolidate.rescaleHint`、`barcodeLookup.history.mergedIntro`（是事實陳述）。

## 8. 使用手冊要更新的行為

- 刪除物品 = 移到垃圾桶，不再確認，可立即復原；垃圾桶可還原。
- 清單每一列可以直接取用 1／補貨 1；物品頁多了「用完」與「複製成新物品」。
- 新增物品可以直接填到期日（會建立第一批）；開批次追蹤時數量就是第一批。
- 沒存完的表單會留在這台裝置兩週，回來自動還原，可清除。
- 照片上限 10MB，較大的會先縮小；PDF 等非圖片會被拒絕並說明。
- 兩個人同時改同一件物品時，後存的人會看到對方改了什麼，再決定要不要存。
- 編輯時的批次追蹤開關要按「儲存變更」才生效。
- 批次加標籤預設是加入而不是取代；批次操作後選取會留著。
- 沒設定 AI 的部署看不到照片／收據新增的入口，草稿頁只有一行說明。

## 9. 沒有驗證到的

- `apps/web/tests` 的 e2e 規格已依新文案更新（11 個檔案），但沒有執行：它們要自己的環境並會註冊帳號，
  不能對共用的 QA 環境跑。
- 「別人分享的物品」那一行說明（RO-07）只有單元層級與程式邏輯檢查；QA 帳號裡沒有編輯者看別人物品的組合。
- 真實手機上的鍵盤位移、相機選檔、iOS Safari 的 `beforeunload`（iOS 多半不顯示）沒有實機測。
- 在裝置上縮圖只在 Chromium 驗證；不支援 `createImageBitmap` 的瀏覽器會退回原檔並受 10MB 檢查把關。
- 列印輸出只看了螢幕版面，沒有實際列印。
