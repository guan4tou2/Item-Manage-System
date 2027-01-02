# 功能詳述（v2）

v1 的「記錄物品放在哪裡」本質沒有變，但 v2 在此之上重建了幾乎所有功能，並新增了 AI、webhook、PWA、雙語等。本文按功能區塊說明具體實作細節與相關 API 路由。

主要的使用方式是瀏覽器：手機與電腦是同一個網站、同一套功能，可安裝成 PWA。LINE 登入、Google 登入、LINE 通知與 LINE 群組機器人是選用的附加功能，各節標示「選用」者不設定也不影響其他功能。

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

### 條碼查商品資料（Phase 25、Phase 57）

- `GET /api/barcodes/{code}` 依序查詢，前一步命中就不往下查：
  1. 自己看得到、仍在使用的物品（同條碼多筆時列出候選）
  2. 家中紀錄：自己刪除過、或已合併到其他物品的同條碼紀錄。帶回名稱、說明、單位、包裝量與分類，並列出家中同名物品；已合併的條碼可直接開啟合併後的物品
  3. 公開資料庫：EAN／UPC 查 Open Food Facts，ISBN 查 Open Library
- 外部查詢自 Phase 25 起即存在；**Phase 57 起預設關閉**，需由部署者設定 `BARCODE_EXTERNAL_LOOKUP_ENABLED=true`。開啟後，條碼與主機的對外 IP 會送到上述兩個服務。關閉時前兩步照常運作，畫面顯示「外部商品查詢未啟用，條碼已保留」
- 外查只接受檢查碼正確的 8、12、13 碼數字與 ISBN-10；店內條碼與自訂編號回 `unsupported`，不送出
- 出站限制：只連 `world.openfoodfacts.org` 與 `openlibrary.org`，僅 https、不跟隨 redirect、回應上限 256 KiB、單階段 3 秒、總時限 6 秒；連續失敗會暫停該來源 1 至 10 分鐘
- 頻率：每人每分鐘 6 次、每日 100 次（只計實際外查）；超過回 `rate_limited`，條碼保留
- 快取（`barcode_lookups` 表）：查到保留 30 天，查無保留 7 天
- 外部回來的名稱、說明只作為新增表單的建議值，儲存前可修改；圖片網址只接受來源網站的圖片主機（`images.openfoodfacts.org`、`static.openfoodfacts.org`、`covers.openlibrary.org`），其餘捨棄。畫面標示資料來源與授權（Open Food Facts 為 Open Database License）
- 限制：Open Food Facts 以食品為主，台灣商品收錄不完整，查無是常見情況；尚未以台灣實際商品測過命中率。沒有串接財政部或商品條碼策進會的資料

### 電子發票 QR 匯入（Phase 56）

- `/scan` 掃到電子發票證明聯的 QR Code 時進入發票流程：先掃左方（發票號碼、日期、金額與前幾個品項），品項未記完時再掃右方；也可選擇只匯入已讀到的品項
- `POST /api/einvoice/parse` 回傳預覽（發票號碼、開立日期、賣方／買方統編、總計、品項、提示），不寫入資料；`POST /api/einvoice/import` 建立待確認草稿（`201`）。兩者都限 writer，唯讀成員回 `403`
- 解析依財政部電子發票證明聯 QR Code 規格（v1.9）：左方前 77 碼為表頭，其後為品項；品名編碼支援 Big5、UTF-8 與 Base64；無法確定編碼時提示品名可能有亂碼
- 匯入結果是 `source='receipt'` 的草稿（`payload.receipt.origin='einvoice'`），沿用 AI 收據的草稿、核對與入庫流程；確認前不會增加庫存。不消耗 AI 配額，也不需要 `GEMINI_API_KEY`
- 同一人重複匯入同一張發票回 `409` 並指向先前的匯入；不同家人各自匯入同一張不會互擋
- 限制：
  - QR Code 只有賣方統編，沒有店名；商店名稱可在匯入前手動填寫
  - 品名是店家自訂的簡稱；兩個 QR Code 容量有限，品項多的發票只記載一部分，畫面會提示實際筆數與差額
  - 折扣、負數金額列只顯示，不建立草稿；數量含小數的品項（秤重商品、油品）以 1 件、單價等於小計帶入
  - 單張最多解析 200 個品項；QR 內容長度上限 4096 字元
  - 只讀紙本證明聯上的 QR Code。載具發票（無紙本）與財政部電子發票平台的查詢 API 都不支援
  - 解析以規格文件與自製範例驗證，尚未掃描真實發票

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
| LINE | `api.line.me/v2/bot/message/push` via httpx；以綁定碼或 LINE 登入連結帳號（見下） |
| Telegram | `api.telegram.org/bot{token}/sendMessage` via httpx |
| Web Push | pywebpush 2.0 + VAPID claims |

用戶於設定頁綁定後，`deliver_all()` 根據綁定扇出。任何一個管道 HTTP 失敗只會記錄，不會 rollback。

### LINE 官方帳號：綁定碼、家庭群組與指令（Phase 55，選用）

選用的互動管道。站內通知、Web Push 與 Email 不依賴它；群組指令能查的內容在瀏覽器都查得到。需要部署者建立 LINE 官方帳號的 Messaging API channel，並設定 `LINE_CHANNEL_SECRET` 與 `LINE_CHANNEL_ACCESS_TOKEN`；`LINE_BOT_BASIC_ID` 只用來在設定頁顯示加好友連結。設定步驟見[部署指南](Deployment_Guide_zh-TW.md#line-官方帳號messaging-api)。

- **Webhook**：`POST /api/line/webhook`。未設定 channel secret 回 `503`；`X-Line-Signature` 缺少或不符回 `401`；驗證通過一律回 `200`。以 `webhookEventId` 去重（紀錄保留 3 天），單次最多處理 100 個事件
- **個人綁定**：「設定 › 通知管道」的 LINE 卡片產生 8 碼綁定碼（10 分鐘內有效、只能用一次），在與官方帳號的一對一聊天傳送即完成，不必查 user ID。綁定碼若被貼到群組會立即作廢。手動輸入 user ID 的舊方式仍可收通知，但未經驗證，不能在群組下查詢指令
- **LINE 登入自動連結**：用 LINE 登入成功後，若已設定 Messaging API channel、且帳號尚未有經綁定碼驗證的連結，會自動建立通知連結。只有 LINE Login channel 與 Messaging API channel 建在同一個 Provider 底下才成立（不同 Provider 的 user ID 不同）；仍需先把官方帳號加為好友才收得到訊息
- **家庭群組**：把官方帳號邀進 LINE 群組後，由家庭群組的擁有者或管理員在群組頁的「LINE 群組」產生綁定碼，再由已完成個人綁定的成員在該 LINE 群組傳送 `/綁定 綁定碼`。一個家庭群組對應一個 LINE 群組；不支援多人聊天室（room）
- **群組摘要**：工作 `line-group-digest`。每個群組可設每天、每週一或關閉（預設每天 09:00，臺北時間），內容為即將到期、低庫存與待採買，各區塊最多 5 筆。沒有項目不推播；內容與上次相同時約 6.5 天內不重送；送出前先查剩餘額度與群組人數，額度不足就略過並記錄
- **指令**（群組內需以 `/` 或全形 `／` 開頭，或 @官方帳號；一對一聊天可省略）：

  | 指令 | 作用 |
  | --- | --- |
  | `/查 關鍵字` | 物品位置與數量（關鍵字最長 40 字） |
  | `/低庫存` | 低於提醒數量的物品 |
  | `/即將到期` | 7 天內到期，以及過期 14 天內的物品 |
  | `/採買` | 尚未購買的採買項目 |
  | `/說明` | 指令列表 |
  | `/綁定 綁定碼` | 綁定個人帳號或群組 |

  每個指令最多列 10 筆，其餘以「另有 N 項」表示。指令另有同義詞（如 `/找`、`/缺貨`、`/購物清單`）
- **可見範圍**：群組內的查詢與摘要只包含該家庭群組共享的物品，不含私人物品、成本與備註；群組裡每個人都看得到回覆。發話者必須已完成個人綁定且是該家庭群組成員
- **額度**：回覆訊息不計入官方帳號的每月訊息額度；推播以收到訊息的人數計算（群組摘要即群組人數）。免費方案的額度請以 LINE 官方帳號管理後台顯示為準
- **API**：`GET /api/channels/line/binding`、`POST /api/channels/line/binding-code`、`GET|PATCH|DELETE /api/groups/{group_id}/line`、`POST /api/groups/{group_id}/line/binding-code`
- **資料表**（Migration 0049）：`line_binding_codes`、`line_group_links`、`line_webhook_events`，`line_user_links` 新增 `verified_at`
- **限制**：尚未以真實 LINE channel 驗證簽章、回覆、推播與額度錯誤；Rich menu、LIFF、圖片訊息與多個 LINE 群組對應同一家庭都未實作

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
- **資產檔案**　`/api/living/assets/{item_id}` 限物主使用，儲存時比對版號。包含型號、序號、購入資訊、耗材、位置照片標記、附件及維護歷史。事件日誌不會自動變更庫存。資產檔案可彙整成財產清冊匯出（見[財產清冊匯出](#-財產清冊匯出phase-58)）。
- **實際可用量**　`/api/living/availability/{item_id}` 和首頁搜尋列出存放路徑、總量、未歸還量與有效預留扣除後的可用量。寫入會重新檢查庫存。
- **別名與合併**　`/api/consolidate` 比對名稱與條碼，支援別名、份量換算、合併來源查詢與有條件撤銷。不同家庭範圍、單位、位置、批次或有不相容關聯的物品不直接相加。
- **交接**　`/api/handoff` 彙整買入、取用、協尋及歸位。物品預留時數為 1 至 168 小時。指派兒童任務時，依現有成員與權限檢查回報及確認。
- **代墊**　`/api/settlements/{group_id}` 提供家庭收貨事件的分攤、結清及退款後重算。僅可查看本人有權讀取費用的項目。
- **通知時段**　`/api/notifications/schedule` 設定個人時區、安靜時段、每日摘要與接收管道。未讀摘要由 `notification-digest` 工作處理，Compose 部署的內建排程每 15 分鐘檢查一次。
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
- `POST /api/webhooks/process-retries`：處理所有到期重試，回傳 `{processed, succeeded, remaining}`。Compose 部署的內建排程每 5 分鐘執行一次（`SCHEDULER_WEBHOOK_RETRY_MINUTES`）；也可由外部 cron 呼叫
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
- `audit_logs` 記錄的 action（Phase 40 擴充、Phase 44 新增 `auth.logout_all`、Phase 54–58 新增登入方式、邀請、LINE 與匯出）：
  - 認證：`auth.login`（第三方登入時 meta 記 `method`）／`auth.logout_all`／`auth.login_failed`（失敗只記既有帳號，同一帳號 10 分鐘內只記一次；陌生帳號不寫）／`auth.password_reset`／`auth.bootstrap_admin`
  - 第三方登入：`oauth.account_created`／`oauth.linked`／`oauth.unlinked`
  - 邀請：`invite.created`／`invite.used`／`invite.revoked`（只記代碼開頭，不記原文）
  - 物品：`item.deleted`（meta 記名稱）／`item.bulk_deleted`（一次操作 1 列，meta 記 `count` 與 `item_ids`）／`item.restored`
  - 權杖：`token.created`／`token.deleted`（只記 `name`，不記原文或雜湊）
  - 帳號：`user.password_changed`／`user.password_set`／`admin.user.set_active`
  - 群組：`group.member_added`／`group.member_role_changed`／`group.member_removed`
  - LINE：`line.user_linked`／`line.group_bound`／`line.group_unbound`
  - 匯出與備份：`asset_inventory.export`／`backup.import`
  - 通知：`notification.test_delivery`
- `GET /api/admin/audit-logs`：篩選 `action`／`resource_type`／`user_id`／`q`（涵蓋 action／resource_type／resource_id／meta）／`created_from`／`created_to`；**分頁信封** `{items,total,limit,offset,facets}`；`user_email` 由 LEFT JOIN 取得
- `GET /api/admin/audit-logs/export.csv`：套用相同篩選、UTF-8 BOM、上限 10,000 列；公式起首字元會加 `'` 中和（CSV injection）
- `/settings/audit` 查詢台：動作／資源類型下拉（選項來自 facets）、關鍵字 300ms debounce、日期起訖、分頁、`meta` 展開、CSV 匯出；行動版卡片

---

## 🔐 認證與登入防護（Phase 43 + Phase 44 + Phase 54）

### 邀請制註冊（Phase 54）

- `REGISTRATION_MODE` 決定誰能建立帳號：`invite`（預設，所有環境皆然）或 `open`。未設定即為 `invite`；開發或測試要開放註冊須明確設為 `open`
- **第一個帳號**：資料庫沒有任何帳號時，註冊不需要邀請，且該帳號自動成為管理員（稽核 `auth.bootstrap_admin`）。對外開放前請先在區域網路建立自己的帳號，否則第一個連進來的人會成為管理員
- 註冊流程以 PostgreSQL advisory lock（`pg_advisory_xact_lock`）序列化，兩個同時送出的請求不會都被當成「第一個帳號」，邀請的使用次數也不會超用
- 管理員在「設定 › 邀請」建立邀請：有效 1–30 天（預設 7）、可用 1–50 次（預設 1）、可加備註，並可指定建立帳號後加入的家庭群組與角色（可編輯／僅檢視／群組管理員）。連結格式 `{PUBLIC_WEB_URL}/signup#invite=<token>`，**只顯示一次**；資料庫只存 SHA-256 雜湊與 6 碼開頭。可隨時撤銷，已建立的帳號不受影響
- token 放在 URL fragment，不隨頁面請求送出；前端以 POST body 交給 API 驗證，因此不會出現在 nginx 存取紀錄
- `open` 模式下邀請仍可使用，作用只剩指定要加入的家庭群組
- API：`GET /api/auth/options`（註冊模式、是否為第一個帳號、已啟用的登入服務）、`POST /api/auth/invites/check`、`POST /api/auth/register`（選填 `invite_token`；缺少回 `403 invite_required`，失效回 `403 invite_invalid`）、`GET|POST /api/admin/invites`、`DELETE /api/admin/invites/{id}`
- 這裡的邀請是「建立帳號」用的；家庭群組頁既有的「邀請連結／QR」是讓已有帳號的人加入群組，兩者不同

### LINE／Google 登入（Phase 54，選用）

帳號密碼是基本的登入方式，不需要任何外部服務。以下兩種登入由部署者決定是否啟用。

- 兩者都走 OAuth 2.0 授權碼流程（含 PKCE、`state`、`nonce`），以 ID token 確認身分；簽章演算法固定為 Google `RS256`、LINE `HS256`／`ES256`
- 啟用條件：該服務的 ID 與 secret 都有設定（`LINE_LOGIN_CHANNEL_ID`／`LINE_LOGIN_CHANNEL_SECRET`、`GOOGLE_OAUTH_CLIENT_ID`／`GOOGLE_OAUTH_CLIENT_SECRET`），且 `PUBLIC_WEB_URL` 為 https（`ENVIRONMENT=dev` 的 `http://localhost` 例外）。未啟用時登入頁不顯示按鈕
- 回呼網址固定為 `{PUBLIC_WEB_URL}/api/auth/oauth/line/callback` 與 `{PUBLIC_WEB_URL}/api/auth/oauth/google/callback`，需原樣登記在 LINE Developers／Google Cloud Console
- **不以電子郵件自動合併帳號**：外部帳號只會對應到明確連結過的 IMS 帳號。尚未連結的外部帳號在邀請制下必須從邀請連結進入，並在 `/signup/complete` 自行設定帳號與電子郵件；已有 IMS 帳號的人請先用密碼登入，再到「設定 › 登入方式」連結
- 「設定 › 登入方式」（`/settings/linked-accounts`）：查看密碼與各服務的連結狀態、連結或解除連結、為只用外部登入的帳號設定密碼。解除最後一種登入方式會被拒絕（`409 last_login_method`）
- 以外部登入建立的帳號沒有密碼；設定密碼後其他裝置會登出
- API：`POST /api/auth/oauth/{provider}/start`、`GET /api/auth/oauth/{provider}/callback`、`GET /api/auth/oauth/pending`、`POST /api/auth/oauth/complete`、`GET /api/users/me/login-methods`、`POST /api/users/me/identities/{provider}/link`、`DELETE /api/users/me/identities/{provider}`、`POST /api/users/me/initial-password`
- 資料表（Migration 0048）：`user_identities`（provider＋外部 subject 唯一）、`invites`
- OAuth 開始與邀請檢查各有來源 IP 節流，超過回 `429`
- 限制：尚未以真實的 LINE／Google 憑證走完整流程，現有測試以模擬的授權伺服器進行；不支援 Apple、Facebook 等其他服務

### 登入節流與鎖定（Phase 43）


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
- **Proxy 信任邊界**：compose 的 uvicorn 以 `--proxy-headers --forwarded-allow-ips='*'` 取得 nginx 後方真實 IP；API 只 `expose` 對內。nginx 分兩個入口：主機發佈的 `:80` 不信任任何轉送標頭；容器內的 `:8080` 只給 cloudflared，採用 `CF-Connecting-IP` 與 `X-Forwarded-Proto`（Phase 53）。若直接暴露 API 或 `:8080`，來源 IP 可被偽造
- Web 登入表單對 `429` 顯示「嘗試次數過多，請稍後再試」，其餘維持「帳號或密碼錯誤」
- **忘記密碼**：`/forgot-password` 寄送短效單次連結，`/reset-password` 設新密碼並撤銷舊登入階段；需設定 SMTP。寄送有冷卻時間。
- **個人存取權杖不能改電子郵件**：以 `ims_pat_` 權杖呼叫變更電子郵件會回 `403`，必須用登入階段操作（電子郵件是重設密碼的依據）
- **不做**：CAPTCHA／MFA／WebAuthn、密碼註冊與 refresh 的 rate limit、管理員解鎖 UI、Redis 滑動視窗、稽核原始 IP／User-Agent

### Session 撤銷（Phase 44）

- `users.token_version`（Migration 0028，預設 0）；access／refresh token 帶 `ver` claim，`get_current_user` 與 `/api/auth/refresh` 比對，不符 → `401 token revoked`；無 `ver` 的舊 token 視為 0
- `POST /api/users/me/change-password` 同一筆 commit 遞增版本，**重新簽發** `access_token`（回應新增 `access_token`、`token_type`，保留 `success`）並重設 refresh cookie → 目前裝置保持登入、其他裝置失效
- `POST /api/auth/logout-all`（需登入，204）：遞增版本、清 cookie、稽核 `auth.logout_all`；`POST /api/auth/logout` 仍只清目前裝置 cookie（該裝置 access token 最長再活 15 分鐘）
- Web `apiFetch` 遇 `401`（請求帶 token、路徑非 `/auth/*`）時 single-flight 呼叫 `/auth/refresh` 並重試一次；重試後仍 401 才清 store（修正原本 access token 15 分鐘到期即被踢回登入頁）
- 設定 → 密碼頁有「登出所有裝置」區塊（AlertDialog 確認）；改密碼成功會提示其他裝置已登出
- **PAT（`ims_pat_`）不受版本影響**，不因改密碼或登出所有裝置失效
- 認證依賴：JWT 用 `pyjwt`、密碼雜湊用 `argon2-cffi`（既有 `$argon2id$` 雜湊免遷移）；`JWT_SECRET` 建議 ≥32 bytes（`openssl rand -hex 32`）

---

## 🧾 財產清冊匯出（Phase 58）

供保險理賠、搬家或報失時使用。入口在「設定 › 資料匯出入」的「匯出財產清冊」。

- `GET /api/asset-inventory/summary` 先回傳符合條件的件數、估計價值合計、未登錄成本與未公開成本的件數；`GET /api/asset-inventory/export.pdf`／`export.csv` 下載
- 篩選：`scope`（`mine` 只有自己的物品／`visible` 含家庭共享）、`location_id`（含子位置）、`category_id`、`min_value`、`with_asset_file`（只列已建立資產檔案者）、`lang`（`zh-TW`／`en`）
- 自己的物品列出名稱、位置、數量、估計價值、保固，以及資產檔案中的品牌、型號、序號與購買資訊；家人共享的物品只列名稱、位置、數量、保固與對方公開的成本，不含對方的資產檔案
- 估計價值沿用 Phase 49 的估值定義（與 `GET /api/stats/value`、月報相同）；沒有成本、或家人未公開成本的物品不計入合計
- PDF：A4、封面摘要加逐項清單（每頁 8 件、附縮圖、頁碼），字型沿用標籤 PDF 內附的 Noto Sans TC；最多 1000 件（超過時取估計價值最高者）、照片最多 300 張，其餘只列文字
- CSV：UTF-8 BOM，最多 5000 列；儲存格以單引號中和試算表公式
- 同時最多 2 份 PDF 在產生；額滿時立即回 `503` 與 `Retry-After: 30`，不排隊。畫面保留篩選條件並提示稍後再試
- 每次匯出寫入稽核 `asset_inventory.export`（meta 記範圍、篩選與件數）
- 限制：清冊是自行登錄資料的彙整，不是鑑價或保險公司認可的格式；不含收據與保固文件附件的內容；無新增 migration

---

## 📥 CSV 匯入 / 匯出（Phase 14 + Phase 19）

### 匯入
- `POST /api/items/bulk-import` multipart CSV
- Per-row 驗證，失敗不影響成功者
- 支援 `dry_run=true` 預覽：回傳將建立的筆數、會跳過的失敗列號 + 原因
- **關聯 auto-create**：`category_name` / `location_floor` · `location_room` · `location_zone` / `warehouse_name` / `tag_names` 查不到就建立，per-owner 隔離
- `tag_names` 以 `|` 分隔多個 tag，空白與重複會被 dedupe（例：`kitchen|kitchen| |kitchen ` → `kitchen`）
- 欄位對應：`name`（必）、`description`、`barcode`、`quantity`、`min_quantity`、`cost`、`currency`、`category_name`、`location_path`（以 `/` 分層；舊的 `location_floor` · `location_room` · `location_zone` 仍接受）、`warehouse_name`、`tag_names`、`notes`、`is_favorite`、`unit`、`expiry_date`（有值時以批次追蹤建立）
- 欄名中英文都接受；檔案可為 UTF-8（含 BOM）或 Big5（台灣版 Excel 另存 CSV）
- 每個錯誤回 `row`、`field`、`code`、`value`、`reason`；範本 `GET /api/items/import-template.csv`（`?lang=zh-TW` 為中文欄名）
- 家庭共用且可修改的位置與分類會被重用，不另建平行的樹

### 匯出
- `GET /api/items/export.csv` 串流 CSV（`text/csv; charset=utf-8`，含 UTF-8 BOM，Excel 直接開啟不亂碼）
- `?lang=zh-TW` 輸出中文欄名；`?scope=visible` 另含家人分享的物品（隱藏的成本與備註留空）
- 以 `= + - @` 開頭的文字加單引號，避免被試算表當成公式；匯入時還原
- 尊重 query 篩選，同 `GET /api/items` 規則
- `tag_names` 欄位輸出字母排序後、以 `|` 分隔
- 完整 round-trip：export → 新 owner import 會重建所有關聯（見 `test_import_roundtrip_preserves_tags`）

---

## 💾 備份與還原（Phase 9、29）

- **整站自動備份（Phase 53）**：Compose 的 `backup` 服務每日 03:00（Asia/Taipei）線上備份資料庫、媒體檔與 `.env` 到主機的 `BACKUP_DIR`（預設 `./backups`），保留 14 天且一定保留最新一份；格式與 `scripts/service_backup.py` 相容，可用同一支工具驗證與還原。`make backup`／`./scripts/ims.ps1 backup` 立即備份一次，`backup-verify` 驗證最新一份。備份與服務在同一台主機，需自行定期複製到其他裝置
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
- 日期與時間一律以 `Asia/Taipei` 呈現（`lib/i18n/request.ts` 的 `timeZone`），不隨瀏覽器或伺服器的時區改變；使用範圍設定在臺灣

---

## 🧪 測試

家庭版（Migration 0047 為止）在隔離環境的測試紀錄和驗收步驟見[驗收清單](docs/qa/acceptance.md)；Phase 53–58 各自的測試範圍與未驗證項目見 [CHANGELOG.md](CHANGELOG.md)。API 使用 pytest、HTTPX 與 SQLite，整站驗證使用 PostgreSQL 16。Web 元件使用 Vitest 和 Testing Library，瀏覽器流程使用 Playwright。AI 成功路徑採 stub。

---

## ⚙️ 開發流程

1. 使用現有 Python 3.13／uv 與 pnpm lockfile；`make install` 安裝。Windows 沒有 make 時改用 `./scripts/ims.ps1 <目標>`，目標名稱相同。
2. API schema 異動時更新 migration／service／route 與測試，以 `make gen-types` 匯出 OpenAPI 並產生型別。
3. Web 異動補相關測試並跑 typecheck；`make lint` 檢查 API ruff（F＋E9）與 Web ESLint。
4. CI API gate 涵蓋 pytest、golden eval 與 PostgreSQL migration 升降版；e2e job 跑完整 Compose 的 chromium 與 ai-stub。
5. 部署使用非 root images、readiness healthcheck、request id 與結構化日誌、nginx CSP 與只在通道入口回傳的 HSTS；非 dev 預設關閉 API 文件頁。內建 `scheduler` 與 `backup` 服務負責排程與每日備份，對外連線可選用 `cloudflared`（Phase 53）。
6. commit、push、分支與部署依該次工作授權執行。

詳見 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。
