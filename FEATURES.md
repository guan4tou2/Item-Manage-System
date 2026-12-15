# 功能詳述（v2）

v1 的「記錄物品放在哪裡」本質沒有變，但 v2 在此之上重建了幾乎所有功能，並新增了 AI、webhook、PWA、雙語等。本文按功能區塊說明具體實作細節與相關 API 路由。

依使用者任務查需求、功能入口與限制，先看[需求與功能對照](docs/product/requirements-features.md)。高階總覽請看 [README.md](README.md)；逐 phase 變更請看 [CHANGELOG.md](CHANGELOG.md)。

---

## 📦 物品管理

**資料欄位**：`name`（必填）、`description`、`quantity`（預設 1、non-neg 約束）、`min_quantity`（選，用於低庫存警示）、`notes`、`is_favorite`、`image_id`、`category_id`、`location_id`、`warehouse_id`、`tags[]`、`created_at` / `updated_at`、`is_deleted`（soft delete）。

**主要路由**：
- `GET /api/items` — 列表 + 搜尋（`q`、`category_id`、`location_id`、`location_scope`、`warehouse_id`、`tag_ids[]`、`favorite`、`expiry`、`loan`、數量上下限、`sort`、`page`、`per_page`）
- `POST /api/items` / `GET|PATCH|DELETE /api/items/{id}`
- `POST /api/items/{id}/favorite` 切換收藏
- `GET /api/items/trash` 查看本人已刪除物品、`POST /api/items/{id}/restore` 還原原筆資料
- `GET /api/items/{id}/history` 觀看 quantity log + version snapshot 合併時序

### 批次成本（Phase 49）

- 啟用批次管理（`track_batches`）的物品，每個批次可選填 `unit_cost`；未填時退回物品層級的 `cost`（即「預設單價」）
- 估值口徑：未啟用批次維持 `cost × quantity`；啟用批次改為 `Σ 未耗盡批次（quantity × 有效單價）`，未定價批次以 0 計
- `GET /api/stats/value` 的總值、未定價數與三個分布，以及月報／週報期末估值，都使用同一個 valuation 定義；期初估值以目前加權平均單價反推（近似值）
- Web：批次新增／編輯對話框加選填「單位成本」；批次列有成本時顯示單價；物品詳情顯示批次估值小計

---

## 🏷 分類體系

- **分類（Categories）** — `parent_id` 組成分類樹；同一使用者的同層分類名稱唯一
- **位置（Locations）** — `parent_id` 組成任意深度的位置樹，可用樓層 / 房間 / 區域命名；`sort_order` 支援手動排序；可附樓層平面圖並在圖上標示子位置的區域（Phase 47）：`/locations/{id}/plan` 檢視時點區域即可看到該位置（含子孫）的物品；編輯時拖曳畫矩形或用鍵盤調整。區域存於子位置的 `plan_region`（相對父位置圖片的 0–1 矩形），搬移位置或移除圖片時由伺服器自動清除
- **倉庫（Warehouses）** — 跨實體場所隔離，`(owner_id, name)` 唯一
- **標籤（Tags）** — 多對多，同時支援物品間共用
- **自訂欄位（Custom Fields）** — `item_types` 定義某類物品有哪些自訂欄位；`item_templates` 定義預設值組合；每件物品可在 `custom_values` JSON 存值

---

## 📷 QR / 掃碼

### 產生（Phase 13）
- `GET /api/items/{id}/label.png` 直接回 PNG 標籤（QR + 物品名）
- 物品詳細頁「下載標籤」按鈕
- `/items/labels` 列印預覽頁，A4 多格佈局

### 伺服器端標籤 PDF（Phase 41）
- `GET /api/items/labels.pdf?ids=…&start=0`：A4 3×7＝21 張（63.5 × 38.1 mm），每張含 QR（既有深連結）、Code128、名稱（2 行內截斷）、短 id／數量、條碼數字
- `start` 0–20 可跳過前 N 格，重用印過一半的貼紙；`ids` 去重後 1–100 筆；任一筆不可見 → 404（全有全無）
- 內嵌 Noto Sans TC 子集（OFL 1.1），PDF 只嵌實際用到的字形；`reportlab` + `python-barcode`，無系統字型／poppler 相依
- `/items/labels` 頁「下載 PDF」按鈕，檔名 `item-labels-YYYYMMDD.pdf`；既有「列印」保留

### 掃描（Phase 15）
- `/scan` 路由 + 全域導航「掃碼」入口
- 掃描元件僅在瀏覽器端動態載入；優先使用原生 `BarcodeDetector`，不支援時退回 `@zxing/browser`，辨識 QR 與常見一維商品條碼
- 偏好後置相機（`facingMode: "environment"`）；本系統物品 QR 可開詳情、位置 QR 可開對應位置清單；同一商品條碼有多筆時顯示候選
- `extractItemIdFromPayload()` 純函式識別：完整 URL、巢狀路徑前綴、裸 UUID、大小寫不敏感、前後空白
- 相機拒權 / 無相機 / 初始化錯誤三種狀態都有繁中文案
- 桌機 fallback：貼 URL、UUID 或關鍵字可搜尋 / 導航

---

## 🤖 AI 辨識（Phase 3）

- `POST /api/ai/suggest-from-image` — 請求 body 帶 `image_id`，回傳物品名稱、描述、分類與標籤建議
- 實作細節：
  - `google-genai` 3.1 SDK；模型由 `GEMINI_MODEL` 設定（預設 `gemini-3.6-flash`）。原本寫死的 `gemini-2.0-flash` 已於 2026-06-01 被 Google 關閉
  - 提示語為繁體中文，限定 JSON 結構輸出
  - `GEMINI_API_KEY` 未設：回 `503 Service Unavailable`
  - 上游 Gemini 錯誤：回 `502 Bad Gateway`，不洩漏內部 trace

### AI 收據辨識與人工核對（Phase 33、38、48）

- `POST /api/ai/receipts` 多頁一次抽取：商家、日期、幣別、總額、品項、折扣、稅、運費；失敗不落地；一次呼叫＝1 次配額
- 金額補齊與對帳四態：相符／差額／無法判斷／舊資料；差額警示**不阻擋接受**
- 人工核對（Phase 48）：群組標頭可「標記為已核對」（附 ≤200 字備註），已核對後不再顯示差額／無法判斷警示；writer 可「取消核對」
- 整張收據頁 `/items/drafts/receipts/{receiptId}`：算術拆解、全部品項行（待處理／已入庫／已捨棄／失敗）與物品連結、第一頁影像。核對紀錄不寫稽核、不進備份

---

## 🤝 借出 / 協作

### 借出（Loans）
- `item_loans` 表含 `borrower_user_id`（系統內部用戶）或 `borrower_label`（外部姓名）二擇一
- 可分借多人。借出量扣除已歸還量為在外數量，總和不能超過庫存。歸還時用 `?quantity=` 指定部分歸還，省略則歸還該筆餘額。
- `POST /api/items/{id}/loans` 開借出，`POST /api/items/{id}/loans/{loan_id}/return` 歸還
- 儀表板自動排序未歸還、計算 `is_overdue`

### 群組（Groups）
- 每件物品透過 `household_id` 指定一個家庭，留空代表私人。舊資料亦預設私人。支援單次邀請連結及 QR、移交擁有權及退出。退出者分享的物品回到私人範圍。
- `GET /api/items` 支援 `owner_scope` 篩選所有可見、本人、私人、家庭，另可指定 `household_id`。分享會揭露位置和家庭提醒，可分別隱藏成本與備註。新物品可設定預設分享範圍，既有物品可批次調整。唯讀邀請可指定加入後的有效時數。
- 群組角色：`admin` / `editor` / `viewer`；擁有者與 admin 可管理成員，editor 可編輯獲授權內容，viewer 僅檢視
- 轉移紀錄：位置 / 倉庫變更進 `item_transfers` 表

### 清單分享唯讀連結（Phase 50）

- 一份清單（旅行／購物／收藏／一般）可產生一條對外唯讀連結 `/share#{token}`，無需登入即可查看
- **連結只顯示一次**：建立後回傳完整 token，之後僅存 SHA-256 雜湊，遺失只能撤銷重建
- **預設不顯示價格**：`budget` 與條目 `price` 預設不揭露，建立時可開啟「顯示價格」
- **效期**：1 天／7 天／30 天／永久，預設 7 天；過期、撤銷、不存在一律回 `404`
- **可撤銷**：擁有者隨時可撤銷；刪除清單時連結一併刪除（FK CASCADE）
- 公開回應為白名單欄位，不含擁有者身分、內部 id、建立／更新時間；非 `http:`/`https:` 的條目 `link` 不渲染成超連結

---

## 📢 通知（Phase 5 + Phase 7）

### 站內
- `notifications` 表，每用戶個別計數未讀
- `/api/notifications` 列表 + mark-as-read
- 低庫存、借出到期、歡迎訊息、群組邀請

### 外部管道（fail-soft，失敗不影響通知建立）
| 管道 | 實作 |
|------|------|
| Email | fastapi-mail + SMTP |
| LINE | `api.line.me/v2/bot/message/push` via httpx |
| Telegram | `api.telegram.org/bot{token}/sendMessage` via httpx |
| Web Push | pywebpush 2.0 + VAPID claims |

用戶於設定頁綁定後，`deliver_all()` 根據綁定扇出。任何一個管道 HTTP 失敗只會記錄，不會 rollback。

---

## 🗓 定期報表（Phase 31 月報、Phase 42 週報）

- `reports` 表（`UNIQUE(user_id, period)`、JSON 快照）＋ migration 0023／0026；`period` 支援 `YYYY-MM` 與 `YYYY-Www`，`kind` 區分 `monthly`／`weekly`
- `report.monthly`：每月 1 日生成上一個完整月（Asia/Taipei）
- `report.weekly`：每週一生成上一個完整 ISO 週（週一至週日）；`report_weekly_enabled` **預設 false**，需在 `/settings/reports` 開啟「每週摘要」
- 兩者共用 payload：庫存現況、期間動態（新增／刪除／入出庫／借還／逾期）、30 天內到期與已過期、期初／期末估值、熱門分類／位置、`has_activity`
- 冪等：同使用者同期間僅一列；空月／空週仍建列但**不通知**；無可見物品不建列；逐使用者錯誤隔離
- 交付：站內 `report_ready`＋Email（zh-TW／en、fail-soft）；deep link `/reports/{id}`
- `GET /api/reports`（`generated_at DESC`、回傳 `kind`）／`GET /api/reports/{id}`（僅本人；他人 404）
- Web `/reports` 清單混合兩種報表（「週報」徽章＋日期範圍）、詳情依 `kind` 切換文案、空狀態分流；`/settings/reports` 兩個獨立開關
- `GET /api/jobs/{job_name}/status` 的 `thresholds.stale_after_hours`：`expiry-scan` 26h／`report.weekly` 170h／`report.monthly` 770h

---

## 家庭日常

- 首次設定可預覽位置、分類範本及選填的家庭群組。帳號至少 7 天未使用時，儀表板提供回訪摘要與待辦。
- 「庫存整理助手」依本人有效物品檢查失效關聯、數量與批次或借出數不一致、重複條碼、缺位置／分類／照片及尚未或久未盤點。照片檢查涵蓋資料庫關聯，未逐檔檢查媒體內容。
- 物品詳情的上次盤點取符合條件的已完成盤點，分辨線上、離線與舊紀錄時間。一般編輯不刷新盤點日期。
- 新增、詳情、批次分享以 `POST /api/share-preview` 預覽家人能看到的欄位。送出既有物品時檢查版本。

- **取用與補貨**　`/api/inventory` 記錄基本單位、整包換算、補滿、耗損及撤銷。跨過最低門檻才觸發通知。各位置彙總限制為同條碼、同單位的可見項目。私有且未追蹤批次的條碼物品可分裝。儀表板提供近 30 天取用與耗損統計、家庭動態。
- **採買**　`/shopping` 使用 `/api/shopping`。同一範圍與物品僅保留一筆進行中需求，支援認領、暫緩、部分購買及分次入庫。購買與收貨分開，重送使用相同請求識別碼。
- **我的家**　`/home` 使用 `/api/home/records` 顯示開封、保固、保養、待歸位與遺失提醒。提醒權限跟隨物品。到期透過 `expiry-scan` 向擁有者發送一次摘要。生活清單有九種範本，支援防災包人數、搬家箱號、換季標籤與私人週期檢查。保養選擇連動耗材時，庫存與提醒會一起寫入。
- **採買明細**　未建檔需求可先記名稱與單位，收貨才建物品。可記商店、實付、部分退貨、退款和月預算。AI 收據草稿可綁定明細，避免同一品項再次建檔。
- **食品**　開封餘量可連結批次，追蹤常溫、冷藏及冷凍歷史。今日優先、每月浪費與料理建議在 `/home?tab=food`，料理比對採本機規則。有指派的提醒允許受指派者回報。
- **家庭盤點**　線上依位置指派，分區進度每 4 秒更新。同一件被他人先記錄時要重新核對。個人離線盤點另行準備。
- **搜尋與整理**　`/api/living/search` 查可見物品、私人位置、住所、清單、家庭及成員。`/api/living/review` 列出可嘗試復原的異動、已刪、久未異動及低庫存項目。`/api/living/unpack/{location_id}` 僅移動來源直屬的自有物品。
- **資產檔案**　`/api/living/assets/{item_id}` 限物主使用，儲存時比對版號。包含型號、序號、購入資訊、耗材、位置照片標記、附件及維護歷史。事件日誌不會自動變更庫存。
- **實際可用量**　`/api/living/availability/{item_id}` 和首頁搜尋列出存放路徑、總量、未歸還量與有效預留扣除後的可用量。寫入會重新檢查庫存。
- **別名與合併**　`/api/consolidate` 比對名稱與條碼，支援別名、份量換算、合併來源查詢與有條件撤銷。不同家庭範圍、單位、位置、批次或有不相容關聯的物品不直接相加。
- **交接**　`/api/handoff` 彙整買入、取用、協尋及歸位。物品預留時數為 1 至 168 小時。指派兒童任務時，依現有成員與權限檢查回報及確認。
- **代墊**　`/api/settlements/{group_id}` 提供家庭收貨事件的分攤、結清及退款後重算。僅可查看本人有權讀取費用的項目。
- **通知時段**　`/api/notifications/schedule` 設定個人時區、安靜時段、每日摘要與接收管道。未讀摘要由 `notification-digest` 工作處理。
- **離線**　可在「我的家」儲存自己的搜尋副本，離線盤點另行準備。同步檢查當時庫存、物品版本及最近一次掃描時間，衝突保留在裝置。

## 📋 盤點與庫存（Phase 6）

- 每張盤點單存於 `stocktakes`。`POST /api/stocktakes/{id}/scan` 會在 `stocktake_items` 記錄掃描當時的帳面庫存及實際清點數量，重掃同一物品即可更新這筆紀錄。
- `POST /api/stocktakes/{id}/complete` 把「實際清點數量 − 掃描當時帳面庫存」加到目前庫存，保留掃描後的進出貨。結算會一次提交整張單的庫存、批次、數量紀錄與完成狀態。
- 對於有盤點差異的物品，如果物品已失效、差額會使庫存低於零，或另一張單在掃描後已調整該物品，結算會回傳 `409` 及物品 ID，整張單維持開啟。重疊盤點可重新清點並記錄該物品後再結算。

---

## 📊 儀表板與統計（Phase 4 + Phase 12）

### Overview（`GET /api/stats/overview`）
總計：items、quantity、categories、locations、tags、warehouses、low_stock_items、active_loans。

### 分布（pie / bar）
- `/api/stats/by-category` · `/by-location` · `/by-warehouse` · `/by-tag`

### 時間序列
- `/api/stats/trend?days=30` — 每日新增物品數（稠密，沒有當天也回 0）

### 警示
- `/api/stats/low-stock` — `quantity < min_quantity`，依 deficit 降序
- `/api/stats/active-loans` — 未歸還借出，含 `is_overdue` 旗標

### 活動流
- `/api/stats/activity` — 合併 `quantity_logs` / `item_loans` 開借出 + 歸還 / `item_versions` 快照，依時間倒序

---

## 🔗 Webhooks（Phase 10 + Phase 21 + Phase 44）

- 用戶於設定頁新增 HTTP endpoint + 選擇訂閱事件
- 支援事件包含 `item.created`、`item.updated`、`item.deleted` 與 `inventory.low`。庫存從門檻以上降至門檻以下時，低庫存事件會帶出 `id`、`quantity` 與 `minimum`。
- 派送時機：`items_service.create_item / update_item / delete_item` 主交易 commit 後
- HMAC-SHA256 簽章於 `X-IMS-Signature` header（計算方式 `HMAC(secret, body_bytes)`，hex digest）
- `webhook_deliveries` 表記錄每次派送 `status_code`、`response_excerpt`（前 500 字元）、`attempt`、`next_retry_at`
- Fail-soft：HTTP 失敗不 rollback 主交易，只在 delivery 表留下錯誤狀態

### 重試政策（Phase 21）
- 最多 5 次總嘗試（初次 dispatch + 4 次重試），失敗後 backoff 為 30s → 2min → 8min → 30min
- 成功條件：2xx status code。其餘（含網路錯誤）皆視為失敗並排程下一次
- 每次重試產生新的 delivery row（保留完整歷史），前一筆的 `next_retry_at` 清為 NULL
- `POST /api/webhooks/process-retries`：外部 scheduler/cron 觸發，處理所有到期重試；回傳 `{processed, succeeded, remaining}`
- `POST /api/webhooks/{id}/deliveries/{delivery_id}/retry`：擁有者手動重試單筆（繞過 backoff）
- 純函式 `is_success(status_code)`、`backoff_after(attempt)` 可直接單元測試

### 出站 URL 防護（Phase 44）
- **寫入時**（不做 DNS）：只收 http／https、必須有 host、拒絕 userinfo、IP 字面值須為全域位址、拒絕 `localhost`／`*.localhost`／`*.local`／`*.internal` 與十進位／八進位／十六進位／省略段 IPv4 寫法 → `422`（`detail[].msg` 含 `webhook_url_not_allowed`）
- **送出時**（每次投遞含重試）：解析 DNS，所有結果都須為全域位址（含 IPv4-mapped IPv6；封鎖 `::/96`、NAT64、6to4、Teredo）；被擋 → 不發請求，記失敗 delivery（`status_code=NULL`、excerpt `error: destination not allowed`）
- **釘 IP**：連到已驗證的 IP，`Host` 與 TLS SNI／憑證驗證仍用原 hostname；不跟隨 redirect、不讀環境 proxy；最多試 3 個位址
- `WEBHOOK_ALLOW_PRIVATE_HOSTS`（預設 `false`）：自架把 webhook 指向 LAN 服務時由營運者開啟；仍只允許 http／https、不跟隨 redirect
- 既有指向內網的 webhook 不刪除，下一次投遞被擋並留下失敗紀錄
- Web Push 訂閱 endpoint 同樣套用（要求 https、送出前檢查、禁止 redirect）；無法釘 IP，對 DNS rebinding 只有降低

---

## 🔑 API Tokens + 稽核（Phase 1；查詢台 Phase 39）

- Personal Access Tokens 前綴 `ims_pat_`，SHA-256 雜湊存放
- 原始 token 只在建立當下出現一次
- `audit_logs` 目前記錄 **13 種 action**（Phase 40 擴充、Phase 44 新增 `auth.logout_all`）：
  - 認證：`auth.login`／`auth.logout_all`／`auth.login_failed`（失敗只記既有帳號，同一帳號 10 分鐘內只記一次；陌生帳號不寫）
  - 物品：`item.deleted`（meta 記名稱）／`item.bulk_deleted`（一次操作 1 列，meta 記 `count` 與 `item_ids`）
  - 權杖：`token.created`／`token.deleted`（只記 `name`，不記原文或雜湊）
  - 帳號：`user.password_changed`／`admin.user.set_active`
  - 群組：`group.member_added`／`group.member_role_changed`／`group.member_removed`
  - 備份：`backup.import`
- `GET /api/admin/audit-logs`：篩選 `action`／`resource_type`／`user_id`／`q`（涵蓋 action／resource_type／resource_id／meta）／`created_from`／`created_to`；**分頁信封** `{items,total,limit,offset,facets}`；`user_email` 由 LEFT JOIN 取得
- `GET /api/admin/audit-logs/export.csv`：套用相同篩選、UTF-8 BOM、上限 10,000 列；公式起首字元會加 `'` 中和（CSV injection）
- `/settings/audit` 查詢台：動作／資源類型下拉（選項來自 facets）、關鍵字 300ms debounce、日期起訖、分頁、`meta` 展開、CSV 匯出；行動版卡片

---

## 🔐 認證與登入防護（Phase 43 + Phase 44）

- `POST /api/auth/login` 只對**失敗**計數；成功登入不新增紀錄，並清除該帳號的失敗列
- **帳號分級鎖定**（`username.strip()` 精確比對；未知帳號也照樣計數，避免帳號列舉）：
  - 5 次／15 分鐘 → 鎖 15 分鐘
  - 10 次／1 小時 → 鎖 30 分鐘
  - 15 次／24 小時 → 鎖 1 小時
- **來源 IP 分級鎖定**（`request.client.host`）：
  - 10 次／1 分鐘 → 鎖 1 分鐘
  - 30 次／15 分鐘 → 鎖 15 分鐘
  - 成功登入**不**清除 IP 計數（避免用已知密碼反覆重置）
- 被鎖時回 `429 too many login attempts`＋`Retry-After: <seconds>`；不執行密碼驗證。既有／未知帳號、帳號／IP 鎖定對外一致；既有錯誤仍為 `401 invalid credentials`
- 被封鎖的請求**不再寫入**，避免攻擊者持續延長受害者鎖定
- `login_attempts`（Migration 0027）：每次失敗寫 account／ip 兩列；`key_hash = HMAC-SHA256(jwt_secret, "kind:value")`，不保存原始名稱或 IP；每次失敗清理 24 小時前紀錄
- 未知帳號仍對固定 dummy Argon2 hash 驗一次密碼，降低 timing 帳號列舉
- 節流查詢／寫入／重置失敗採 fail-soft（log warning＋rollback），不讓登入變成 500
- **Proxy 信任邊界**：compose 的 uvicorn 以 `--proxy-headers --forwarded-allow-ips='*'` 取得 nginx 後方真實 IP；API 只 `expose` 對內。若直接暴露 API，必須移除此旗標或限制 proxy IP，否則來源 IP 可被偽造
- Web 登入表單對 `429` 顯示「嘗試次數過多，請稍後再試」，其餘維持「帳號或密碼錯誤」
- **忘記密碼**：`/forgot-password` 寄送短效單次連結，`/reset-password` 設新密碼並撤銷舊登入階段；需設定 SMTP。寄送有冷卻時間。
- **不做**：CAPTCHA／MFA／WebAuthn、註冊／refresh rate limit、管理員解鎖 UI、Redis 滑動視窗、稽核原始 IP／User-Agent

### Session 撤銷（Phase 44）

- `users.token_version`（Migration 0028，預設 0）；access／refresh token 帶 `ver` claim，`get_current_user` 與 `/api/auth/refresh` 比對，不符 → `401 token revoked`；無 `ver` 的舊 token 視為 0
- `POST /api/users/me/change-password` 同一筆 commit 遞增版本，**重新簽發** `access_token`（回應新增 `access_token`、`token_type`，保留 `success`）並重設 refresh cookie → 目前裝置保持登入、其他裝置失效
- `POST /api/auth/logout-all`（需登入，204）：遞增版本、清 cookie、稽核 `auth.logout_all`；`POST /api/auth/logout` 仍只清目前裝置 cookie（該裝置 access token 最長再活 15 分鐘）
- Web `apiFetch` 遇 `401`（請求帶 token、路徑非 `/auth/*`）時 single-flight 呼叫 `/auth/refresh` 並重試一次；重試後仍 401 才清 store（修正原本 access token 15 分鐘到期即被踢回登入頁）
- 設定 → 密碼頁有「登出所有裝置」區塊（AlertDialog 確認）；改密碼成功會提示其他裝置已登出
- **PAT（`ims_pat_`）不受版本影響**，不因改密碼或登出所有裝置失效
- 認證依賴：JWT 用 `pyjwt`、密碼雜湊用 `argon2-cffi`（既有 `$argon2id$` 雜湊免遷移）；`JWT_SECRET` 建議 ≥32 bytes（`openssl rand -hex 32`）

---

## 📥 CSV 匯入 / 匯出（Phase 14 + Phase 19）

### 匯入
- `POST /api/items/bulk-import` multipart CSV
- Per-row 驗證，失敗不影響成功者
- 支援 `dry_run=true` 預覽：回傳將建立的筆數、會跳過的失敗列號 + 原因
- **關聯 auto-create**：`category_name` / `location_floor` · `location_room` · `location_zone` / `warehouse_name` / `tag_names` 查不到就建立，per-owner 隔離
- `tag_names` 以 `|` 分隔多個 tag，空白與重複會被 dedupe（例：`kitchen|kitchen| |kitchen ` → `kitchen`）
- 欄位對應：`name`（必）、`description`、`quantity`、`min_quantity`、`notes`、`category_name`、`location_floor` · `location_room` · `location_zone`、`warehouse_name`、`tag_names`

### 匯出
- `GET /api/items/export.csv` 串流 CSV（`text/csv; charset=utf-8`）
- 尊重 query 篩選，同 `GET /api/items` 規則
- `tag_names` 欄位輸出字母排序後、以 `|` 分隔
- 完整 round-trip：export → 新 owner import 會重建所有關聯（見 `test_import_roundtrip_preserves_tags`）

---

## 💾 備份與還原（Phase 9、29）

- 管理員可從「設定 → 系統健康」查看 `GET /api/admin/operations` 的整站備份與還原紀錄、排程最近狀態、24 小時站內通知數、自己的提醒測試結果及媒體磁碟用量。詳見[備份指南](docs/operations/service-backup.md)。

- `GET /api/backup/export` — 匯出目前帳號的 JSON 資料；目前 `format_version: 6`
- 涵蓋物品與批次、分類、位置、標籤、倉庫、自訂結構、借出、數量及版本紀錄、清單、盤點、Webhook、通知偏好與擁有的群組。物品的單位、包裝量、補滿目標、家庭物品紀錄與個人採買、預算、部分歸還、使用中物品的別名、份量換算與資產文字紀錄一併備份。還原時物品屬於匯入帳號的私人庫存，群組只保留名稱
- 不含圖片與 PDF、照片標記、共同盤點、家庭身份與分帳、交接、通知時段、合併封存歷史、AI 草稿、庫存異動撤銷資料、稽核紀錄與 API 權杖；匯出資料不能單獨視為服務與媒體檔案的完整災難復原備份
- `POST /api/backup/import` 支援先以 `dry_run=true` 預覽，再選只新增或取代模式；取代模式需輸入確認字串
- `datetime` 正規化為 ISO-8601，`UUID` 正規化為字串

---

## 📱 PWA（Phase 16）

### Manifest
- `id: "/dashboard"`、`scope: "/"`、`display: standalone`、`orientation: portrait`
- `lang: "zh-Hant"`、`categories: ["productivity", "utilities"]`
- `shortcuts[]`：長按 home-screen icon 跳 `/scan`、`/items/new`、`/dashboard`
- `purpose: any` 與 `purpose: maskable` 分開宣告

### iOS
- `apple-mobile-web-app-capable: true`、status bar 樣式、多尺寸 apple-touch-icon
- `format-detection.telephone: false`

### Service Worker
- 每次建置用 `/sw-version.js` 區分 `ims-v5-<release>` 快取，安裝時預存 `/offline` 及其靜態資源。
- 設定頁可手動檢查更新，前景連線時每小時自動檢查。確認更新前重新讀取該帳號在此裝置的物品佇列和離線盤點，保留延後選項。
- `/_next/static/*` cache-first
- Navigate 請求 network-first → fallback cache → `/offline`
- `/scan` 排除在 navigate cache 外（相機頁離線無用）

### 離線新增／編輯／刪除與背景同步（Phase 51–52）

- 已開著 App 時斷線仍可新增物品；資料先存在裝置上的 IndexedDB 佇列（`ims-offline`／`pending-items`），連線後自動同步
- 同步時機：`online` 事件、App 載入、登入成功後、使用者按「立即同步」；single-flight 逐筆依建立順序送出
- 冪等重送：每筆新增佇列項目以 `crypto.randomUUID()` 作為 `Idempotency-Key`，`POST /api/items` 同 key 重送回 `200` 且不會重複建立；伺服器端以 `idempotency_keys` 表（Migration 0033）在同一交易內記錄
- 失敗處置：網路層失敗會在下次同步時重試；`401` 暫停等重新登入；`412` 進入 `conflict`；刪除遇 `404` 視為完成，修改遇 `404` 標為失敗；其他確定性 4xx 標為 `failed`，新增／修改可編輯後重送或捨棄；`5xx` 連續 5 次後標為失敗
- 離線時也能修改與刪除已經開著的物品；儲存修改後留在編輯表單，顯示「有尚未同步的修改」；刪除後留在詳情頁，顯示「已排入刪除」。離線時不導頁，避免 Next.js 換頁抓取資料失敗
- API 版本檢查：`PATCH`／`DELETE /api/items/{item_id}` 支援選填 `If-Match`（物品的 `updated_at`）；不符回 `412`，`detail = {"code":"item_modified","current": ItemRead}`；格式錯誤 `422`，沒帶標頭行為不變；`update_item` 每次成功都推進 `updated_at`。
- 佇列新增 `update`／`delete` 與 `conflict`；同一物品只留一筆，保留最早版本。待同步區塊顯示動作種類；別人改過時會問你要用哪一版，可「查看目前內容」「用我的版本」（或「仍要刪除」）／「捨棄」。刪除遇 `404` 視為完成，修改遇 `404` 標為失敗
- 頁面與 service worker 共用 `lib/offline/engine.ts`；`scripts/build-offline-engine.mjs` 產生 `public/offline-engine.js`，產物提交進版本庫並以測試檢查同步
- 背景同步：Chromium 系瀏覽器的 `sync` 事件（tag `ims-offline-sync`）經 Web Locks 取得同步鎖，以 httpOnly refresh cookie 換 access token，只處理 token `sub` 與擁有者相同的項目；完成後 `postMessage` 通知開著的頁面。Safari、Firefox（含 iOS）維持下次開啟 App 時同步；衝突與失敗不發系統通知，下次開 App 在待同步區塊查看
- 限制：只能離線編輯／刪除已經開著的物品；不做欄位合併、離線批次操作／收藏／batch／清單／圖片上傳／AI。離線時編輯表單停用圖片上傳、AI 與啟用批次追蹤；已上傳的 `image_id` 保留；從未開過 App 的離線啟動不保證可用
- 離線盤點：在 `/stocktakes` 連線時先儲存物品快照，可在同裝置離線記錄實際數量；重新連線後手動同步。API 以快照中的 `expected_quantity` 檢查庫存基準，若已變更則回 `409 stocktake_baseline_changed` 並保留本地記錄供重新清點。未同步前不可結算盤點；完成結算仍須連線。
- 物品的版本檢查與寫入在同一交易持鎖執行。同一版號送出兩筆修改時，只有一筆會成功。批次編輯標籤也會推進版號。獨立儲存的自訂欄位值仍有自己的寫入流程，物品版號僅涵蓋會更新 `items.updated_at` 的異動。
- 背景同步驗證範圍：已在關閉分頁後以 CDP 觸發 `sync` 事件驗證 service worker 送出；測試 Chromium 的排程停用，未實測恢復連線時瀏覽器自行觸發 `sync`，也未在真實 Android Chrome 實測

---

## 🌍 i18n（Phase 2）

- next-intl 處理訊息字典
- `messages/zh-TW.json` / `messages/en.json`
- Cookie `ims_locale` 存偏好（由 `lib/i18n/request.ts` 在伺服器端讀取並注入到 server components）
- 設定頁提供切換，透過 `/api/users/me/preferences` 同步到後端

---

## 🧪 測試

家庭版 0047 在隔離環境的測試紀錄和驗收步驟見[驗收清單](docs/qa/acceptance.md)。API 使用 pytest、HTTPX 與 SQLite，整站驗證使用 PostgreSQL 16。Web 元件使用 Vitest 和 Testing Library，瀏覽器流程使用 Playwright。AI 成功路徑採 stub。

---

## ⚙️ 開發流程

1. 使用現有 Python 3.13／uv 與 pnpm lockfile；`make install` 安裝。
2. API schema 異動時更新 migration／service／route 與測試，以 `make gen-types` 匯出 OpenAPI 並產生型別。
3. Web 異動補相關測試並跑 typecheck；`make lint` 檢查 API ruff（F＋E9）與 Web ESLint。
4. CI API gate 涵蓋 pytest、golden eval 與 PostgreSQL migration 升降版；e2e job 跑完整 Compose 的 chromium 與 ai-stub。
5. 部署使用非 root images、readiness healthcheck、request id 與結構化日誌、nginx CSP／條件式 HSTS；非 dev 預設關閉 API 文件頁。
6. commit、push、分支與部署依該次工作授權執行。

詳見 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。
