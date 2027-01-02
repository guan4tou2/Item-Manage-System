# WS-8 後端：實際操作驗收（real-ops）缺陷修正

分支 `fix/real-ops-backend`（由 `feat/phase53-58-family-deploy` 切出）。只動 `apps/api/**`、文件與 `.env.example`；
沒有動 `apps/web/**`、`packages/api-types/**`、`nginx/**`。

**Migration：新增 `0050_household_taxonomy`（head 由 `0049` 變 `0050`）。** 合併後需要重新產生 api-types。

| 發現 | 狀態 | commit |
| --- | --- | --- |
| RO-03 批次物品多一筆數量 1 | 已修 | `3924baf` |
| RO-02 成員的儀表板是空的 | 已修 | `488ff90` |
| RO-10 超大數字 500、RO-23 空白名稱 | 已修 | `82892d1` |
| RO-01 家庭共用位置／分類／標籤 | 已修（有待決事項） | `f9b727d` |
| RO-07 編輯者不能改、不能借出共享物品 | 已修（規則變更，請擁有者確認） | `f9b727d` |
| RO-04 過期分頁覆蓋 | 物品原本就有、清單補上；位置／分類未做 | `5e669ef` |
| RO-11 通知不會更新 | 已修 | `822076f` |
| RO-12 CSV | 已修 | `845f8ed`、`737a800` |
| RO-06 上傳錯誤、multipart 500 | 已修 | `de8ae74` |
| RO-13／14／16／17／18（WS-3 列的後端缺口） | 已修（錯字與同義詞搜尋除外） | `53c74f0`、`737a800` |
| RO-29 麥克風標頭 | 只回報，未改 | — |
| RO-26 登入鎖定 | 只回報，未改 | — |
| SMTP 隱含 TLS（465） | 已加 | `a959a4b` |

---

## RO-03 批次追蹤物品從建立起就多 1

- **原因**：`POST /api/items` 不認得批次，網頁先建立物品（數量預設 1），再呼叫 `POST /batches {}`，
  後者把「現有數量」併成第一批，於是多出一筆沒有到期日的 1。
- **修正**：`ItemCreate` 新增 `track_batches`、`expiry_date`。`track_batches=true` 且沒送 `quantity` → 數量 0、不建批次；
  有送數量 → 建一筆該數量的批次（可帶 `expiry_date`）。尚未進貨的批次物品不發庫存不足通知。
  新增 `POST /api/items/{id}/batches/enable`（冪等）：把既有物品改成批次追蹤，數量 0 時不產生批次。
- **測試**：`tests/test_ro03_batch_tracked_create.py`（8）。
- **網頁要做**：建立時直接送 `track_batches: true`，使用者沒填數量就不要送 `quantity`；不要再補一個 `POST /batches {}`。
  編輯頁打開「追蹤批次」改呼叫 `/batches/enable`。（WS-3 的 `firstBatchBody()` 若仍走兩段式，第一批帶數量即可，不會再多 1。）

## RO-02 受邀成員的儀表板與統計是空的

- **原因**：`stats_repository` 全部用 `Item.owner_id == 使用者`，物品列表用的是可見範圍（自己的＋家庭分享的）。
- **修正**：統計改用 `household_service.visible_item`。金額類另外排除「別人的、且對檢視者隱藏成本」的物品。
  倉庫仍是個人的，維持只算自己的。
- **改了範圍的端點**（回應欄位不變，只是內容包含家人分享的物品）：
  `GET /api/stats/overview`（`total_items`、`total_quantity`、`low_stock_items`、`active_loans`、`total_categories`、`total_locations` 等）、
  `/api/stats/by-category`、`/by-location`、`/by-tag`、`/recent`、`/low-stock`、`/active-loans`、`/trend`、`/activity`、`/expiry`、
  `/value`（總值與分類／位置分布）。`/by-warehouse` 與倉庫價值不變。
  `/by-location` 的標籤現在是完整路徑；`/by-tag` 以名稱合併各人的同名標籤。
- **測試**：`tests/test_ro02_member_stats.py`（編輯者與檢視者都看得到家庭物品的低庫存、借出、動態；看不到私人物品；隱藏成本不計入）。
- **驗證方式**：以受邀的編輯者與檢視者登入首頁，低庫存、借出明細、動態三區應有家庭資料。

## RO-10、RO-23 輸入界線

- **原因**：整數欄位沒有上限，超過 int32 時資料庫丟錯變 500；名稱沒有去空白。
- **修正**：`app/schemas/types.py`（`INT32_MAX`、`TrimmedStr`、`DbId`、`TagName`）套用到物品、批次、清單、盤點、
  位置、分類、標籤、群組、倉庫、採買、AI 草稿與各路由的查詢參數。`app/errors.py` 另有最後防線：
  資料庫因輸入值不合法（SQLSTATE 22 類）拒絕時回 `422 {"detail":{"code":"value_out_of_range"}}`。
- **契約**：名稱會去頭尾空白；全空白 → 422；數量／門檻／id／頁碼超出範圍 → 422（原本是 500）。
- **測試**：`tests/test_ro10_ro23_input_bounds.py`（31）。

## RO-01 家庭共用的位置、分類、標籤

- **原因**：位置與分類只屬於個人（`owner_id`），成員看不到擁有者建好的樹，只能各建一套。
- **設計（最小、不破壞既有資料）**：
  - `locations`、`categories` 新增可為空的 `household_id`（FK `groups`，`ON DELETE SET NULL`）。**既有資料全部維持私人，沒有自動合併。**
  - 一棵樹只有一個擁有者與一個共用範圍；在根節點設定，整棵樹一起變。
  - 成員看得到共用的樹。家庭的擁有者／管理員／編輯者可以新增子節點、改名、搬移、排序、刪除；
    只有樹的擁有者能改共用範圍。檢視者唯讀。
  - 在共用的樹下新增的節點屬於那棵樹（`owner_id` 是樹的擁有者），不是建立者的私人節點。
  - 物品的位置與分類可以用任何看得到的節點。位置篩選、位置標籤、盤點分工、統計、CSV 匯入、
    設定精靈都改用可見範圍；盤點分工顯示完整路徑。
  - **標籤不加欄位**：標籤仍是個人的。標籤清單另外列出家人共享物品上的標籤（同名合併），篩選以名稱比對。
  - 成員退出家庭、或家庭解散時，該成員共用出去的樹回到私人。
- **契約變更**：
  - `LocationRead`、`CategoryRead` 新增 `owner_id`、`household_id`、`can_edit`。`ItemRead.location` 也帶 `owner_id`、`household_id`。
  - `POST /api/locations`、`/api/categories` 接受 `household_id`（只有根節點；子節點沿用父節點）。
    `PATCH` 根節點可改 `household_id`（`null`＝收回）。
  - 新的錯誤：`403 {code: location_read_only | category_read_only}`、`403 {code: owner_only}`、
    `422 {code: not_root | household_mismatch | cross_tree_move}`、
    `409 {code: in_use_by_members, items: n}`（家人還有物品放在裡面，不能收回共用）、
    `409 {code: duplicate_name, name}`（原本是字串 detail）、刪除時 `409 {code: has_items | has_children}`。
  - `GET /api/locations`、`/tree`、`/api/categories`、`/api/tags` 現在含家庭共用的節點／家人的標籤。
  - 盤點分工的 `location_name` 是完整路徑。
- **測試**：`tests/test_ro01_household_taxonomy.py`（11），`tests/test_ro12_csv_roundtrip.py` 的匯入重用案例。
- **Migration**：`alembic/versions/0050_household_taxonomy.py`，有 downgrade。已用離線模式產生 PostgreSQL SQL 檢查
  （新增欄位、索引、外鍵；downgrade 反向）。**這台機器沒有 Docker，沒有對真的 PostgreSQL 跑過 upgrade → downgrade → upgrade**，
  CI 的 migration 步驟會跑。
- **網頁要做**：位置／分類管理頁顯示「家庭共用」與擁有者，`can_edit=false` 時隱藏編輯控制；
  根節點提供「與家庭共用／收回」；新增根節點時可選共用範圍。
- **待擁有者決定**：
  1. **既有的兩套樹怎麼合併**。目前不會自動合併。選項：(a) 擁有者把自己的根節點設為共用，成員用批次移動把物品搬過去，再刪掉自己的空樹（現在就能做）；
     (b) 做一個「依名稱合併」的端點；(c) 維持現狀。建議 (a)。
  2. **擁有者現有的樹要不要自動共用**。目前要手動在根節點設定。設定精靈新建的根節點會自動與精靈建立的家庭共用。
  3. 新增根節點預設私人還是共用（目前私人）。
  4. 個人備份不含別人擁有的共用樹：成員的備份裡，放在家庭位置的物品帶著位置 id 但沒有位置資料，
     還原時位置會是空的；備份也不記錄 `household_id`，擁有者還原後樹是私人的。這次沒有處理。

## RO-07 編輯者不能修改、不能借出家人分享的物品

- **原因**：`PATCH /api/items/{id}`、借出與歸還都只認擁有者，但 FEATURES 與家庭頁的說明寫「編輯者可新增與修改內容」。
- **修正（規則變更）**：物品所屬家庭的擁有者／管理員／編輯者可以 PATCH 共享物品的內容，並借出、歸還。
  只有擁有者能改：分享範圍 `household_id`、`hide_cost`、`hide_notes`、`warehouse_id`、`image_id`；
  刪除、批次操作、加入最愛、刪除借用紀錄也仍限擁有者。
  對編輯者隱藏的成本與備註，表單送回空值時不會蓋掉擁有者的資料。歷史紀錄記的是實際操作的人；通知仍發給擁有者。
- **契約變更**：`ItemRead.can_edit`；非擁有者改擁有者專屬欄位 → `403 {code: owner_only_fields, fields: [...]}`
  （欄位值沒變則放行，整張表單原樣送回可以儲存）。家庭擁有者 PATCH 成員分享的物品原本是 404，現在是 200
  （`tests/test_household_access.py` 的斷言已跟著改）。檢視者 403，家庭以外的人 404。
- **測試**：`tests/test_ro07_editor_edits_shared_item.py`（6）。
- **請擁有者確認**：這是放寬寫入權限。如果希望共享物品只能由擁有者修改，回復 `f9b727d` 裡 `items_service.update_item`
  與 `loans_service` 的部分即可，其他不受影響。

## RO-04 過期分頁覆蓋別人的儲存

- **現況**：API 早就有檢查，是網頁的編輯表單沒送。
  `PATCH`／`DELETE /api/items/{id}` 帶 `If-Match: <讀到的 updated_at>`；版本不同回
  `412 {"detail":{"code":"item_modified","current": ItemRead}}`；格式錯 422；沒帶＝後寫入者覆蓋。
  PATCH 只寫有送的欄位。庫存調整、批次、借出都會推進 `updated_at`，所以中途有人取用，表單的儲存也會被擋下。
- **這次補的**：`PATCH /api/lists/{id}`、`PATCH /api/lists/{id}/entries/{entry_id}` 接受同樣的標頭
  （`412 {code: list_modified | list_entry_modified}`）。共用邏輯在 `services/versioning.py`。
- **各資源的涵蓋**：物品 ✔（If-Match）；清單與條目 ✔（這次）；採買項目 ✔（既有的 `version`）；
  盤點記錄 ✔（既有的 `base_scanned_at`／`base_updated_at`）；**位置、分類 ✘**——沒有版本欄位，改名是後寫入者覆蓋。
  要做需要加欄位與 migration，影響小，這次沒做。
- **測試**：`tests/test_ro04_stale_writes.py`（4），既有 `tests/test_items_if_match.py`。

## RO-11 通知的生命週期

- **原因**：通知只在跨過門檻時新增，之後沒有任何東西會更新或移除；到期檢查只有每日排程。
- **修正**：
  - 數量回到門檻以上、或門檻被移除／調低：撤下這件物品的庫存不足通知。仍不足但數量變了：更新通知上的數字。
  - 物品進回收站、批次刪除、被合併、永久刪除：移除指向它的通知。還原時若仍不足，補一則站內通知（不重發外部推播）。
  - 建立帶到期日的物品或批次、修改批次到期日、補貨或採購入庫帶到期日：立刻用每日掃描的同一套判級與去重檢查那件物品
    （`expiry_scan.check_item`）。排程之後不會重複通知。
- **沒有改**：只調高門檻不發新通知（既有測試明訂的行為）；d30／d7／d0 的門檻是固定的（報告提到「Thresholds are fixed」，屬功能需求）。
- **既有測試跟著改**：`test_low_stock_refires_after_refill`（補貨後舊通知撤下，再次不足是 1 則不是 2 則）、
  `test_inventory.py` 的一個計數（復原後庫存回到門檻以上，通知為 0）。
- **請擁有者知悉**：「撤下」是刪除那一則通知（通知沒有「已解決」狀態）。若想保留歷史，需要加欄位。
- **測試**：`tests/test_ro11_notification_lifecycle.py`（6）。

## RO-12 物品 CSV

- **修正**：
  - 匯出加 UTF-8 BOM、CRLF；以 `= + - @` 開頭的文字加單引號（匯入時還原）。
  - 欄位：原有欄位順序不變，新增 `unit`、`owner`（在 `is_favorite` 之後）。預設仍是英文欄名（機器穩定）；
    `?lang=zh-TW` 輸出中文欄名；`?scope=visible` 含家人分享的物品（隱藏的成本與備註留空）。
  - 新增 `GET /api/items/import-template.csv[?lang=]`：只有標題列，欄位＝匯出欄位去掉 `id`、`owner`、`created_at`、`updated_at`。
  - 匯入：中英文欄名都收；UTF-8 或 Big5（台灣版 Excel 另存 CSV）；新讀 `unit`、`is_favorite`、`expiry_date`（建立批次）；
    數量 `0` 不再變成 1；略過只有逗號的空白列；長度與整數範圍先驗證（不再 500）；重用家庭共用且可修改的位置與分類。
  - 每個錯誤：`{row, field, code, value, reason}`。`reason` 保留英文說明，不再有 Python 例外文字。
- **錯誤代碼**（已對齊 WS-6 `csv-errors.ts` 的 `fromCode()` 分類）：

  | code | field | WS-6 分類 |
  | --- | --- | --- |
  | `required` | `name` | nameRequired |
  | `missing_column`（row 1） | `name` | missingNameColumn |
  | `invalid_encoding`（row 0） | — | encoding |
  | `currency_mismatch` | `currency` | currency（`reason` 格式不變，幣別仍可用原本的正規表示式取出） |
  | `invalid_integer` | `quantity`、`min_quantity` | integer |
  | `negative` | 同上 | negative |
  | `invalid_cost` | `cost` | cost |
  | `too_large` | 整數欄 | generic |
  | `too_long` | `name`、`barcode`、`unit`、`category_name`、`location_path`、`tag_names`、`warehouse_name` | generic |
  | `invalid_date`、`expiry_needs_quantity` | `expiry_date` | generic |
  | `invalid_boolean` | `is_favorite` | generic |

- **與 WS-6 的差異**：
  1. `csv-errors.ts` 從舊的 `reason` 用正規表示式取出使用者填的值（`invalid literal for int()…`）。新的 `reason` 是
     `quantity must be a whole number`，取不到；請改讀新欄位 `value`。`CsvRowError` 型別可加上 `value`。
  2. `too_large`、`too_long`、`invalid_date`、`expiry_needs_quantity`、`invalid_boolean` 目前落在 generic，可以各加文案。
  3. `IMPORT_COLUMNS` 用的是舊的 `location_floor`／`location_room`／`location_zone`（匯入仍然接受），少了
     `barcode`、`location_path`、`tag_names`、`unit`、`is_favorite`、`expiry_date`。建議範例檔改用
     `/api/items/import-template.csv` 的欄位（或直接下載它），說明文字也一併更新，這樣匯出檔與範本一致。
  4. 檔案層級的 HTTP 錯誤改為物件：`415 {code: unsupported_media_type, received, allowed}`、`400 {code: empty_file}`、
     `413 {code: file_too_large, max_bytes}`（原本是字串）。
- **API 使用者注意**：匯出檔現在以 BOM 開頭，用 `utf-8-sig` 解碼，否則第一個欄名會是 `\ufeffid`。
  位置名稱裡有 `/` 時，匯回會被拆成兩層（既有限制）。
- **測試**：`tests/test_ro12_csv_roundtrip.py`（8），既有 `test_items_bulk.py`、`test_csv_batches.py`、`test_csv_cost.py`。

## RO-06 上傳錯誤與 multipart 500

- **原因**：(1) 413／415 的 detail 是沒有上限數字的字串。(2) 把二進位內容（照片本身或 multipart）送到只收 JSON 的端點
  （`/api/ai/drafts`、`/api/ai/receipts`、`/api/items`…）時，FastAPI 預設的驗證錯誤處理器把位元組當 UTF-8 解碼，
  丟出 `UnicodeDecodeError` 變成 500。
- **修正**：
  - `POST /api/images`、`/api/living/attachments`：`413 {"detail":{"code":"file_too_large","max_bytes":10485760}}`
    （數字來自 `MAX_IMAGE_BYTES`）、`415 {"detail":{"code":"unsupported_media_type","received":…,"allowed":[…]}}`、
    `400 {"detail":{"code":"empty_file"}}`。已知大小時不先把整個檔案讀進記憶體。
  - 全站 `RequestValidationError` 處理器（`app/errors.py`）：422 的格式不變，`input`／`ctx` 裡不能序列化的值換成描述
    （例如 `<268 bytes>`）。
- **沒有處理**：超過 nginx `client_max_body_size 32m` 的請求仍是 nginx 自己的 HTML 413。可以在 nginx 加 JSON 的 `error_page`，
  但這裡沒辦法跑 `nginx -t`，沒有改。上傳類型只看用戶端宣告的 Content-Type，沒有檢查檔案內容（回應有 `nosniff`）。
- **網頁要做**：413 用 `max_bytes` 顯示「超過 10 MB」；415 顯示可接受的格式。
- **測試**：`tests/test_ro06_upload_errors.py`（11）。

## WS-3 列出的後端缺口

- **RO-14 單一物品的異動紀錄**：`GET /api/items/{id}/quantity-logs`（既有）每列新增 `username`、`delta`、
  `reason_code`（`inventory:use`、`inventory:restock`、`batch:add`、`stocktake`…）、`detail`。家庭成員可讀。
- **RO-16 搜尋**：`q` 另外比對標籤名稱與備註（對檢視者隱藏的備註不參與）。
  **沒做**：錯字容忍（衛生子→衛生紙）需要 `pg_trgm` 之類的擴充與索引；同義詞（鮮乳→鮮奶）可用既有的物品別名功能。
- **RO-17**：`GET /api/items` 新增 `low_stock=true|false`（與儀表板同定義）與排序
  `name_desc`、`updated_desc`、`quantity_asc`、`quantity_desc`。
- **RO-18**：新增 `DELETE /api/items/{id}/permanent` → 204。只有擁有者，且物品必須已在回收站（否則 404）；
  附屬資料由外鍵 cascade 刪除；寫入稽核 `item.purged`。照片檔不刪。沒有「清空回收站」。
- **RO-13**：`ItemRead` 新增 `loans_active`、`loan_due`（最早的預計歸還日）、`loan_overdue`，清單與物品頁都有。
  `GET /api/stats/activity` 每筆新增 `delta`、`reason`（穩定代碼，不含批次 id）、`detail`（借用人、盤點名稱）；`summary` 不變。
- **測試**：`tests/test_ws3_item_list_gaps.py`（5）、`tests/test_ro02_member_stats.py` 的動態案例。

## RO-29 麥克風（只回報，未改）

- 標頭在 `nginx/snippets/ims-app.conf` 第 35 行：
  `add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;`
  Next 設定與 API 都沒有另外設。相機維持 `camera=(self)`。
- 文件（`Deployment_Guide_zh-TW.md` 第 279 行、`docs/ARCHITECTURE.md`）的立場是「只開同源需要的能力」。
  `microphone=(self)` 與 `camera=(self)` 是同一種寫法，標頭層面不違背這個立場。
- 但要注意：語音搜尋用的是瀏覽器的 Web Speech API（`household-search.tsx`），Chrome 會把錄音送到 Google 的語音服務辨識。
  CSP 的 `connect-src 'self'` 管不到瀏覽器自己的這條連線，所以這是隱私上的決定，不只是標頭。
- **建議**：維持 `microphone=()`（WS-2 已在麥克風不可用時隱藏按鈕）。若要開，把該行改成 `microphone=(self)`，
  並在部署文件註明語音會經過瀏覽器廠商的服務。

## RO-26 登入鎖定（只回報，未改）

- **鎖定的鍵**（`services/login_throttle_service.py`）：兩個互相獨立的計數。
  帳號：以使用者名稱為鍵，**不分來源 IP**——5 次／15 分 → 鎖 15 分，10 次／1 時 → 30 分，15 次／24 時 → 1 時。
  IP：10 次／1 分 → 1 分，30 次／15 分 → 15 分。被鎖時連正確密碼也不驗證。成功登入清除帳號計數。
- **結論**：是的，知道使用者名稱的人可以從任何 IP 每 15 分鐘送 5 次錯誤密碼，讓那個人一直登不進去。
- **`Retry-After`**：429 已經帶了（剩餘秒數），登入、邀請註冊、OAuth 都有；UI 可以直接顯示。沒有需要改的。
- **為什麼沒改鍵**：改成「帳號＋IP」會讓分散來源的暴力猜測每個 IP 都拿到 5 次，等於降低保護。
- **建議的做法（未實作）**：OWASP 的 device cookie——成功登入後發一個簽章的長效 cookie，
  帶著該帳號有效 cookie 的裝置不受帳號層級鎖定影響（另計），其他來源照舊。不降低保護，但要動登入流程與 cookie，需要另外排。
  在那之前的緩解：鎖定只有 15 分鐘；`scripts/reset_password.py` 可由管理者重設；站台是邀請制且在 Cloudflare 後面。

## SMTP 連線加密（`a959a4b`）

- 新設定 `SMTP_SECURITY=auto|starttls|ssl`，預設 `auto`：連接埠 465 用隱含 TLS，其餘用 STARTTLS（既有設定行為不變）。
  兩種都驗證伺服器憑證，不會退回明文。Cloudflare 的 `smtp.mx.cloudflare.net` 設 `SMTP_PORT=465` 即可。
- 文件：`.env.example`、`Deployment_Guide_zh-TW.md`、`README.md`、`README_EN.md`。
- 測試：`tests/test_smtp_security.py`（11）。沒有對真的 SMTP 伺服器寄信。

## 契約變更總表（重新產生 api-types 時會出現）

- **新端點**：`POST /api/items/{id}/batches/enable`、`GET /api/items/import-template.csv`、`DELETE /api/items/{id}/permanent`。
- **新請求欄位／參數**：`ItemCreate.track_batches`、`ItemCreate.expiry_date`；`LocationCreate/Update.household_id`、
  `CategoryCreate/Update.household_id`；`GET /api/items` 的 `low_stock` 與四個新排序；`export.csv` 的 `lang`、`scope`；
  清單與條目 PATCH 的 `If-Match`。
- **新回應欄位**：`ItemRead.can_edit`、`loans_active`、`loan_due`、`loan_overdue`；`ItemRead.location.owner_id／household_id`；
  `LocationRead`／`CategoryRead` 的 `owner_id`、`household_id`、`can_edit`；`QuantityLogRead` 的 `username`、`delta`、
  `reason_code`、`detail`；`ActivityEntry` 的 `delta`、`reason`、`detail`；`BulkImportRowError` 的 `field`、`code`、`value`。
- **狀態碼或 detail 改變**：見各節（RO-01、RO-07、RO-10、RO-06、RO-12、RO-04）。
- **行為改變、格式不變**：統計端點的範圍（RO-02）、`/api/locations`、`/api/categories`、`/api/tags` 的內容（RO-01）、
  搜尋 `q` 的比對範圍、通知會被撤下（RO-11）、CSV 匯出以 BOM 開頭。

## 測試

- 新增的測試檔：`test_ro01_household_taxonomy`、`test_ro02_member_stats`、`test_ro03_batch_tracked_create`、
  `test_ro04_stale_writes`、`test_ro06_upload_errors`、`test_ro07_editor_edits_shared_item`、
  `test_ro10_ro23_input_bounds`、`test_ro11_notification_lifecycle`、`test_ro12_csv_roundtrip`、
  `test_ws3_item_list_gaps`、`test_smtp_security`（共 106 個案例）。
- 完整測試與 ruff 的結果見交付回報。
- **沒有驗證的**：migration `0050` 沒有對真的 PostgreSQL 執行；沒有對 `ims-prodqa` 或任何執行中的服務重現或驗證，
  全部以 pytest（SQLite 記憶體資料庫）確認；永久刪除的 cascade 在測試中以 SQLite 開啟外鍵檢查確認。

## 安全複查後續（第二輪）

獨立安全複查沒有發現重大或高風險問題，列出七項中低風險缺口與兩項額外要求。每項一個 commit，各附修正前失敗、修正後通過的測試。

| # | 問題 | 修正 | 測試 |
| --- | --- | --- | --- |
| 1 | CSV 匯出的 `barcode` 沒有中和公式 | `csv_service._safe_row`：寫入前整列統一處理，任何文字儲存格都不會以 `= + - @ Tab CR` 開頭；新增欄位不必另外記得 | `test_ro12_csv_roundtrip::test_no_exported_text_cell_can_start_a_formula`（逐欄檢查三種匯出參數，並確認匯回還原） |
| 2 | 被移除的成員用私人物品卡住共用的樹、持續看到名稱 | `household_service.detach_lost_taxonomy`：物品擁有者已經看不到的位置／分類從物品上解除。移除成員、自行退出、家庭解散時呼叫（兩個方向都處理：離開的人收回自己的樹後，留下的人掛在上面的物品也解除）。限時成員到期沒有事件，所以擁有者取消共用／刪除前先解除失效連結，每日排程（`expiry_scan.scan`）也收尾一次 | `test_ro01_household_taxonomy` 的四個 `hold` 案例 |
| 3 | `tag_ids` 可用別人的標籤 id 反查名稱 | 名稱展開只認查詢者自己的標籤，或掛在他看得到的物品上的標籤 | `test_tag_filter_does_not_reveal_other_households_tag_names` |
| 4 | `export.csv?scope=visible` 帶出家人的倉庫名稱 | 不是自己的物品，`warehouse_name` 留空 | `test_visible_export_hides_other_members_warehouse_names` |
| 5 | 編輯者可刪任何共用分類 | 共用分類：還有物品（不論是誰的）或子分類 → 409 `has_items`／`has_children`，回報的 `items` 只含呼叫者看得到的數量；共用的根分類只有樹的擁有者或家庭的擁有者／管理員能刪，否則 403 `owner_or_admin_only`。私人分類的刪除行為不變 | `test_shared_category_delete_is_guarded`、`test_private_category_delete_is_unchanged` |
| 6 | 改共用根節點的名稱可探測擁有者的私人根名稱 | 重複檢查改為只看節點所屬的範圍（私人 → 擁有者的私人根；共用 → 同一家庭的根），唯一索引同步拆開（**migration `0051`**）。家庭解散／成員離開時收回的根若與私人根同名，名稱後加「 (2)」，資料都保留 | `test_renaming_a_shared_root_does_not_probe_the_owners_private_names`、`test_dissolving_keeps_both_roots_when_names_collide` |
| 7 | CSV 匯入沒有列數上限 | `csv_service.MAX_IMPORT_ROWS = 5000`（不含標題與空白列）；超過時整個檔案拒收，回 `errors: [{row: 0, code: "too_many_rows", value: "5000"}]`、`created_count: 0`（HTTP 仍是 200，與其他整檔錯誤一致）。上限內每 `IMPORT_BATCH_ROWS = 500` 列送出一次 | `test_import_refuses_files_over_the_row_cap` |
| — | 登入的使用者名稱可與 OAuth／邀請的節流鍵相撞 | 未登入流程改用 `login_throttle_service.source_key()`，雜湊前的命名空間是 `source:`，登入是 `account:`，兩者不可能相同。登入鎖定的鍵不變。部署當下進行中的邀請／OAuth 失敗計數會歸零（舊鍵的紀錄 24 小時內自動清除） | `test_login_throttle_service` 新增 5 個案例 |

### Migration `0051`（`apps/api/alembic/versions/0051_scoped_root_names.py`）

- upgrade：`uq_{locations,categories}_owner_root_name` 改為只管私人的根（`parent_id IS NULL AND household_id IS NULL`），
  新增 `uq_{locations,categories}_shared_root_name`（`owner_id, household_id, name`，共用的根）。兩條都比舊的寬鬆，
  既有資料一定滿足；不搬動、不改名任何資料列。
- downgrade：還原成舊的單一索引。若已經有同一擁有者的同名根節點（一個私人、一個共用），除了 id 最小的以外
  名稱後加「 #id」，資料列與其下的樹都保留。
- **沒有對真的 PostgreSQL 執行**（這台機器沒有）；以 `alembic upgrade 0050:0051 --sql` 與 downgrade 的離線 SQL 檢查過，
  模型上的索引定義由 SQLite 測試資料庫實際建立並通過測試。合併前請在 PostgreSQL 上跑一次 upgrade、downgrade、upgrade。

### 新建的根節點預設與家庭共用

- **開關在一個地方**：`apps/api/app/config.py` 的 `Settings.share_new_roots_with_household`（預設 `True`），
  環境變數 `SHARE_NEW_ROOTS_WITH_HOUSEHOLD=false` 即可關掉（`.env.example` 有說明）。判斷邏輯集中在
  `household_service.default_household_for_new_root`。
- 行為：`POST /api/locations`、`POST /api/categories` 建立根節點、而且請求**沒有帶** `household_id` 欄位時，
  呼叫者若是家庭的擁有者或管理員，新節點共用給那個家庭。一般成員（編輯者／檢視者）維持私人。
  明確帶 `household_id: null` 仍然是私人；帶某個家庭 id 仍然是共用給它。子節點一律跟著父節點。
- 呼叫者同時擁有／管理好幾個家庭時不猜，維持私人。
- 不改動既有資料列（沒有 migration）。
- **沒有套用的地方**：CSV 匯入自動建立的根位置／根分類仍然是私人；新手設定（welcome setup）本來就由精靈明確指定。
- 前端注意：「私人」選項要明確送 `household_id: null`；省略欄位的話，擁有者／管理員會得到共用的節點。

### 這一輪的契約變更

- `DELETE /api/categories/{id}`：新增 409 `{code: has_items|has_children, items, children}` 與 403 `{code: owner_or_admin_only}`（只有共用的分類）。
- `POST /api/items/import.csv`：新的錯誤代碼 `too_many_rows`（`row: 0`、`value` 是上限）。
- `POST /api/locations`、`POST /api/categories`：省略 `household_id` 時的預設值改變（見上）。schema 不變。
- `PATCH`／`POST` 根位置、根分類：`duplicate_name` 不再因為擁有者的私人同名根節點而出現。
- `GET /api/items/export.csv?scope=visible`：別人物品的 `warehouse_name` 是空的；`barcode` 以公式字元開頭時前面多一個 `'`（匯入時還原）。
- 成員離開後，他的物品的 `location_id`／`category_id` 可能變成 `null`（物品本身不變）。
- request／response schema 沒有新增或移除欄位，api-types 不需要重新產生。

### 這一輪的測試結果

- 完整測試（程式碼狀態 `6102630`）：**2150 passed**（26 分 57 秒），比上一輪多 29 個案例；`ruff check .` 全部通過。
- 因為預設共用而改寫的既有測試：只有 `test_ro01_household_taxonomy` 裡「擁有者的私人樹」改成明確送 `household_id: null`。
- **沒有驗證的**：migration `0051` 沒有對真的 PostgreSQL 執行（只有離線 SQL）；沒有對 `ims-prodqa` 或任何執行中的服務驗證。
- 沒有處理、複查也沒有列出的一點：`DELETE /api/locations/{id}` 的 409 `items` 是所有人的物品總數（含呼叫者看不到的），
  分類這一輪已改成只回報看得到的數量，兩者目前不一致。

---

## 第三輪：round2 的 N-01、N-02、N-05

沒有新的 migration（head 仍是 `0051`）。回應多了欄位，合併後需要重新產生 api-types。

| 發現 | 狀態 | commit |
| --- | --- | --- |
| N-01 CSV 匯入重複建立物品 | 已修 | `d599546` |
| N-02 取代還原把名稱改成「(2)」 | 已修 | `ddb9f78`、`9d13fe3` |
| N-05 一筆舊資料擋住整份還原 | 已修 | `09eecf6` |

### N-01 CSV 匯入

- `POST /api/items/bulk-import?dry_run=true`：同一段解析與驗證，不寫入任何資料（不建立位置、分類、標籤、倉庫）。不帶參數時與以前相同。
- 回應新增 `would_create`、`skipped_existing`、`skipped_rows: [{row, code, name}]`（最多 50 列，`skipped_existing` 是總數）。
  `created_count` 在預覽時是 0，實際匯入時等於 `would_create`。
- 判斷順序（在驗證之前；略過的列不會再報錯）：
  1. 沒有編號，或編號不是 UUID（自己編的 1、2、3）→ 新物品。這時不看擁有者欄。
  2. 編號是自己的物品（含回收站）→ `already_exists`。
  3. 編號是看得到的家人物品 → `not_yours`（同時符合兩種代碼，取比較具體的）。
  4. 編號看不到：擁有者欄寫著別的名稱 → `not_yours`；否則當新物品，配發新的編號。
     不存在、別人的私人物品、別人回收站裡的物品，三者回應相同。擁有者欄只和自己的使用者名稱比對，不查有沒有這個人。
- **行為改變**：把 A 的匯出檔匯入 B 的帳號，現在全部是 `not_yours`（契約如此）。要搬到另一個帳號，用 JSON 備份，
  或先刪掉「編號」欄。改過使用者名稱、又把物品永久刪除的人，舊匯出檔的那些列也會是 `not_yours`。
- 測試：`tests/test_n01_csv_reimport.py`（6）。既有的匯回測試改用 `tests/csv_helpers.as_new`（拿掉編號與擁有者欄）。

### N-02 取代還原刪除什麼

**刪除**（只限匯入者自己的）：物品（含回收站）與其附屬資料（批次、借出、歷程、版本、別名、合併紀錄、家庭提醒、庫存異動、
自訂欄位值、標籤關聯、盤點項目；交接、轉移、資產紀錄等由外鍵 cascade）、位置、分類、標籤、倉庫、物品類型、自訂欄位、
範本、清單（分享連結隨清單消失）、私人盤點、Webhook、通知偏好、個人採買與預算、沒有其他成員的家庭（含其採買、預算、盤點）。

**不刪除**：稽核、API token、圖片、通知、外部管道綁定、他加入別人家庭的成員資格、別人的任何列，以及下面這些「別人還在用的列」
（`app/services/backup_retention.py`）：

| 情況 | 處理 |
| --- | --- |
| 匯入者的樹與家庭共用 | 依路徑名稱與備份對應，就地更新（id、`household_id`、平面圖不變）。摘要算在 `reused` |
| 共用的節點不在備份中，裡面有家人的物品（含他們的回收站）或未完成的交接 | 該節點與其上層保留，警告列出路徑。家人的物品不移動 |
| 共用的節點不在備份中，沒有家人的東西 | 刪除 |
| 同名的一個私人根與一個共用根 | 以備份裡的 id 分辨，私人的不會併進共用的樹。id 對不上時（備份來自更早的還原之前）先對應共用的 |
| 轉移出去的物品還掛著他的標籤、倉庫、自訂欄位 | 保留那一列並沿用；備份裡沒有的會警告 |
| 他擁有的家庭有其他成員（或別人開的盤點） | 家庭、成員、共同採買、預算、家庭盤點都不動；備份裡同名的沿用 |
| 家人擁有的樹 | 完全不碰 |
| 家人的物品掛著他早已不共用的位置（舊連結） | 位置清空（與外鍵 `SET NULL`、`detach_lost_taxonomy` 一致），不改 `updated_at` |

- **名稱與備份完全相同，唯一的例外**是上表保留下來的列。選擇保留而不是拒絕：拒絕的話，只要家人在備份之後用過新位置，
  擁有者就再也不能還原，而保留不會動到任何人的資料。
- **拒絕的情況**：套用前鎖住自己的共用列並重查一次；若預覽之後家人才把東西放進即將刪除的地方、或剛加入家庭，
  回 `409 {"detail": {"code": "shared_data_changed"}}`，沒有任何變更。重新預覽即可。
- **摘要會提醒、但沒有解決**：備份不含物品的 `household_id`，所以還原後匯入者自己的物品都變成私人，家人暫時看不到。
  原本只屬於單人家庭的共用樹也會變成私人。成員的備份裡，放在別人位置上的物品還原後位置是空的（既有限制，有警告）。
- 順帶修正：「只新增」匯回有同名家庭的備份原本是 500（唯一鍵），現在沿用；補在共用節點底下的子節點跟著共用。
- 測試：`tests/test_n02_replace_keeps_names.py`（10，開啟 SQLite 外鍵檢查）。`test_backup_import` 裡「B 對 A 群組的成員資格一併清除」
  改成保留——原本的設計會刪掉別人的成員資格與共同採買。

### N-05 備份一定還原得回來

- 空白名稱補上「未命名物品／位置／分類／標籤／倉庫／清單…」，與檔案裡的名稱重複時加序號；同一份檔案每次結果相同。
  列在回應的 `placeholders: [{entity, index, name}]`（`index` 從 0 起算，最多 100 筆），警告裡有總數。「只新增」也適用。
  API 的新增與修改仍拒絕空白名稱。
- 另外檢查了驗證規則與系統實際會產生的資料，下列原本也會擋住還原：
  盤點裡後來刪除的物品（略過那一項）；別人轉移來的自訂欄位值（匯出時帶上欄位定義，舊備份則略過該值）；
  未歸還數量超過庫存的舊借出、期限早於開封日或剩餘量超過庫存的開封紀錄（照原樣還原）；單一物品超過 50 個標籤（上限改為 1000）。
- 真正不合格的列：取代模式全部中止，在刪除之前一次列出。`errors[]` 新增 `code`（`required`、`blank`、`wrong_type`、`too_long`、
  `too_many`、`out_of_range`、`invalid_date`、`invalid_reference`、`duplicate`、`invalid`）與 `field`；`message` 不變，
  `errors` 仍最多 100 筆、`errors_total` 是總數。所屬物品不合格的附屬列算 `skipped`，不重複報錯。
- 原本寫入時才由資料庫拒絕（500）的情況改成事先回報：超出 int4、清單類型、日期順序、欄位類型、重複的盤點項目、NUL 字元。
- 測試：`tests/test_n05_legacy_backup_restores.py`（5）。

### 前端要接的

- CSV：預覽後確認；`already_exists`／`not_yours` 兩種文案。
- 備份：409 `shared_data_changed`（請重新預覽）；`placeholders`；錯誤列的 `index` 從 0 起算。

### 沒有驗證的

- 已於 2027-01-02 補測：在拋棄式 PostgreSQL 16（由 migration 建到 `0051`）上，N-01、N-02、N-05 與 `test_backup_import` 共 51 項通過。
  「清空途中家人把物品放進即將刪除的位置」也實測過：對方的寫入會等到還原結束；還原失敗回滾時，對方照常存入。
- 還原成功時，對方那一次新增會因位置已不存在而收到 500（不會留下任何資料）。機率很低，尚未改成看得懂的錯誤。

### 第三輪的測試結果

- 完整測試（程式碼狀態 `9d13fe3`，分兩份同時跑）：收集 2171，2169 passed、2 failed。兩個失敗都在 `test_backup_import`：
  舊測試拿「空白名稱」當不合格的列，N-05 之後它可以還原。改用缺少名稱的列（仍是錯誤），斷言不變；
  該檔案單獨重跑 30 passed。之後只改了測試與文件，沒有再跑一次完整測試。`ruff check .` 通過。
