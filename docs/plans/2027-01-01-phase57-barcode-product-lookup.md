# Phase 57：條碼查商品資料（家中紀錄優先、外查加固）

- **狀態**：✅ 實作完成（分支 `swarm/barcode`，未推送）
- **日期**：2027-01-01
- **基線**：`chore/deps-audit-windows-build`；Alembic head `0047`，本期**不新增 migration**（保留給本期的 `0050` 未使用）
- **整合後更新（2027-01-02）**：已併入整合分支，行為沒有改變；`BARCODE_EXTERNAL_LOOKUP_ENABLED=false` 與 `BARCODE_LOOKUP_CONTACT` 已寫入 `.env.example`。外部查詢由「預設開啟」改為「預設關閉」是對既有部署的行為改變，已記入 CHANGELOG 的升級注意。本文其餘內容保留實作當時的紀錄；「文件待補」已整合進 README、FEATURES、CHANGELOG、使用手冊與部署指南，現行行為以那些文件為準。
- **來源**：家庭自架需求「條碼查商品資料」；使用與購買範圍都在台灣

---

## 先講結論：這個功能原本就有一半

Phase 25 已經做了「掃條碼 → 查系統內物品 → 查不到就問 Open Food Facts／Open Library → 帶入新增表單」，含 `barcode_lookups` 快取表（migration `0019`）。本期不是從零開始，而是補上它缺的東西：

| 缺口（Phase 25 現況） | 本期處理 |
|---|---|
| 外查永遠開啟，條碼會無條件送到第三方 | 加開關，**預設關閉** |
| 沒有 User-Agent（Open Food Facts 明確要求） | 送出可辨識的 `AppName/Version (Contact)` |
| 沒有主機白名單、沒有回應大小上限、redirect 未明確禁止 | `barcode_guard`：白名單、256 KiB 上限、不跟隨 redirect、總時限 6 秒 |
| 沒有頻率限制 | 每人與每個外部服務的每分鐘／每日上限，外加斷路器 |
| 外部回傳格式意外（非物件）會變成 500 | 一律 fail-soft |
| 查無結果快取 30 天 | 查無改為 7 天（正快取維持 30 天） |
| 只認「現有物品的條碼」，不認刪除過或已合併的紀錄 | 新增「家中紀錄」步驟 |
| 瀏覽器直接載入第三方圖片 | 不再載入（見 D9） |
| 來源只有名稱，沒有授權標示 | 標示 ODbL 與來源頁連結 |

---

## 目標與範圍

- **做**：掃到系統裡沒有的商品條碼時，依序用「家中已知的資料」與「外部資料庫」給出建議，提供「建立新物品」入口，帶入建議欄位並標明來源。
- **做**：外查可由設定開關；所有出站請求都有白名單、時限、大小上限、頻率限制，外部服務掛掉時不影響掃碼流程。
- **不做**：自動建立物品（使用者一律在表單確認後才儲存）、伺服器端下載外部圖片、把家中資料回寫到 Open Food Facts、價格查詢。

---

## 設計決策

### 查詢順序

- **D1 三步，前兩步只用自家資料**：
  1. **現有物品**（既有）：請求者看得到的物品（自己的＋家庭共用）條碼完全相同 → `local_matches`。
  2. **家中紀錄**（新增，`app/services/barcode_history.py`）：
     - 同條碼的舊物品已被「別名與合併」併入一件**請求者看得到**的現有物品 → 用現有物品的名稱、單位，並指回該物品（`history.merged_into`）。合併規則本來就要求來源與目標條碼相同，但目標的條碼事後可以被清掉或改掉，這時第 1 步會查不到。
     - **自己**刪除過的同條碼物品 → 沿用當時的名稱、描述、單位、包裝數量、分類。刪除紀錄只有擁有者看得到（與回收區一致），其他家庭成員刪除的物品不會出現。
  3. **外部資料庫**（既有，加固）：EAN-8／EAN-13／UPC-A → Open Food Facts；ISBN → Open Library。
- **D2 命中就停**：第 1、2 步有結果就不外查（`external_status: "skipped"`）。少送一次條碼給第三方，也少用一次配額。
- **D3 同名提示**：有建議名稱時，另外找出名稱或**別名**（NFKC、不分大小寫、完全相同）與之相同的可見現有物品（最多 3 件）放在 `name_matches`，畫面提示「家中已有同名的物品」，避免重複建立。外部名稱含 `%`、`_`、`\` 時只比對別名鍵，不當成 LIKE 樣式。
- **D4 不外流的欄位**：家中紀錄只帶名稱、描述、單位、包裝數量；分類 id 只在物品屬於請求者本人時才帶（分類是個人的）；成本與備註一律不帶。

### 隱私：外查預設關閉

- **D5 `BARCODE_EXTERNAL_LOOKUP_ENABLED`，預設 `false`**。外查會把「這個家買了什麼」的條碼連同伺服器對外 IP 送給第三方。自架軟體不該在使用者不知情時對外連線；本專案其他對外功能（AI、SMTP、LINE、webhook 內網）也都是明確設定後才啟用。這會改變既有行為（Phase 25 是永遠開啟），升級後要外查必須設定此變數。
- **D6 關閉時的行為**：回 `external_status: "disabled"`，不讀快取、不連外；第 1、2 步照常運作。畫面明講「外部商品查詢未啟用」以及開啟後條碼會送到哪裡。

### 出站防護（`app/services/barcode_guard.py`）

- **D7 條碼驗證在前**：只有通過檢查碼的 EAN-8／UPC-A／EAN-13／ISBN 才會組出網址；另有一道形狀檢查（純數字 8／12／13 位或 ISBN-10）。**店內碼不外查**（GS1 限制流通前綴：EAN-13 的 `02`／`04`／`2x`、UPC-A 的 `2`／`4`、EAN-8 的 `0`／`2`），例如生鮮秤重標籤，公開資料庫不會有。
- **D8 請求限制**：
  - 固定主機白名單 `world.openfoodfacts.org`、`openlibrary.org`，只允許 https；不跟隨 redirect。
  - 逾時 3 秒（逐階段）＋總時限 6 秒；回應上限 256 KiB（先看 `Content-Length`，串流再累計）。
  - 只接受 200 與 404；429／503 視為對方忙碌，立即開斷路器並尊重 `Retry-After`（60–600 秒）。
  - 連續 3 次失敗（60 秒內）開斷路器 60 秒，期間不再送出請求。
- **D9 不碰外部圖片**：伺服器不下載圖片。API 的 `image_url` 只保留白名單圖床（`images.openfoodfacts.org`、`static.openfoodfacts.org`、`covers.openlibrary.org`）的 https 網址，其餘丟棄；前端**不渲染**它——瀏覽器直接取圖會把使用者 IP 交給第三方，而且部署的 CSP（`img-src 'self' data: blob:`）本來就會擋。文字建議已足夠。
- **D10 外部文字清理**：去控制字元、收斂空白、截斷（名稱 200、描述 500）；型別不對的欄位當成空值。React 以文字節點輸出，不會被當成 HTML。
- **D11 頻率限制**（只計「快取沒有、真的要送出」的請求）：
  - 每位使用者：每分鐘 6 次、每日 100 次。
  - 每個外部服務（全站合計）：Open Food Facts 每分鐘 10 次、每日 300 次；Open Library 每分鐘 20 次、每日 500 次。
  - 超過回 `external_status: "rate_limited"`（HTTP 仍是 200），不寫快取。
  - 狀態存在行程記憶體：重啟歸零；目前 compose 是單一 uvicorn worker，若改成多 worker，上限會乘上 worker 數。
- **D12 快取**：沿用 `barcode_lookups`。查到 30 天、查無 7 天（台灣商品在 Open Food Facts 持續有人補登）；外部失敗不寫快取；外部失敗但有過期的「查到」快取時，退回舊資料。

### Open Food Facts 的要求與對應

依官方 API 說明（2027-01-01 查閱 `openfoodfacts.github.io/openfoodfacts-server/api/`）：

| 要求 | 對應 |
|---|---|
| 自訂 User-Agent，格式 `AppName/Version (ContactEmail)` | `ItemManageSystem/2.0 (<BARCODE_LOOKUP_CONTACT>)`；未設定時用專案網址 |
| 讀取商品每個 IP 每分鐘 15 次；大量需求請改用資料下載 | 全站每分鐘 10 次、每日 300 次，加上快取與斷路器 |
| 資料庫採 ODbL、內容採 Database Contents License；須標示出處 | 畫面標示「資料來自 Open Food Facts，依 Open Database License 授權」，附授權條款與來源頁連結 |
| 圖片採 CC BY-SA | 不使用圖片 |
| 建議填寫 API 使用表單 | 未填（見待決事項） |

ODbL 的「相同方式分享」適用於公開散布衍生資料庫；本系統只在家庭內部使用快取，不對外散布。

### 介面

- **D13 改動集中在「查不到現有物品」這一支**：`qr-scanner-view.tsx` 只換了一個元件（`BarcodeExternalCard` → `BarcodeUnknownCard`，兩行）。判斷邏輯在新模組 `lib/scan/barcode-suggestion.ts`，來源標註在 `components/scan/barcode-source-note.tsx`。舊的 `barcode-external-card.tsx` 已由新卡片取代並刪除；`data-testid` 沿用。
- **D14 狀態對照**（DESIGN.md §7.4）：

| 狀態 | 畫面 |
|---|---|
| 家中紀錄（刪除過） | 來源「家中紀錄」＋名稱／單位＋「建立新物品」 |
| 家中紀錄（已合併） | 「這個條碼的物品已經合併到「X」」＋主要按鈕「查看「X」」＋次要「建立新物品」 |
| 外部查到 | 來源＋授權標示＋名稱／描述＋同名物品提示＋「建立新物品」 |
| 外部查無 | 明講 Open Food Facts 對台灣商品收錄不完整＋「建立新物品」（只帶條碼） |
| 連不上／達上限 | 說明＋「重試」＋「建立新物品」 |
| 未啟用 | 說明由伺服器管理者設定＋「建立新物品」 |
| 無對應資料庫 | 說明可能是店內條碼或自訂編號＋「建立新物品」 |

- **D15 一律由使用者確認**：「建立新物品」只是帶著 `?barcode=` 前往新增表單；表單用同一個查詢（命中快取）把建議值填進**空白欄位**，不覆蓋已輸入的內容，使用者按儲存才建立。唯讀成員看得到資訊，看不到建立入口（原本只有「外部查到」這一支有擋，現在每一支都擋）。
- **D16 文案**：新增字串全部在 `barcodeLookup` 命名空間（zh-TW／en），沒有表情符號。

---

## API 變更（`GET /api/barcodes/{code}`）

回應新增（皆為選填，舊用戶端不受影響）：

```json
{
  "external_status": "ok | not_found | unavailable | unsupported | skipped | disabled | rate_limited",
  "external": { "...": "既有欄位", "source_url": "https://world.openfoodfacts.org/product/4710085200016" },
  "history": {
    "name": "醬油", "description": "", "unit": "瓶", "pack_size": 1, "category_id": null,
    "merged_into": { "id": "…", "name": "醬油" }
  },
  "name_matches": [ { "id": "…", "name": "鮮奶", "quantity": 2, "image_id": null, "location_path": "1F / 冰箱" } ]
}
```

---

## 明確不在本期範圍

- 台灣專用的商品資料來源（目前沒有免費的官方條碼資料庫可接；provider 抽象已保留擴充點）。
- 把外部圖片抓回來存成物品照片。
- 管理介面上的開關（目前是環境變數）。
- 跨行程／跨重啟的頻率限制（需要資料表或 Redis）。
- 把家中資料貢獻回 Open Food Facts。

---

## 驗證

### 實際結果

- `apps/api`：`PYTHONUTF8=1 pytest` 跑 9 個相關測試檔（`test_barcode_phase57`、`test_barcode_service`、`test_barcodes_routes`、`test_barcode_models_smoke`、`test_items_barcode`、`test_household_access`、`test_config`、`test_ai_mode`、`test_consolidate`）→ 102 通過、0 失敗（本期新增 46 個案例）；`ruff check .` 通過。**未跑整個 API 測試套件**。
- `apps/web`：`pnpm typecheck`、`pnpm lint` 通過。`pnpm test`（完整，170 檔 1101 案例）跑了兩次，機器同時有其他 worktree 在跑測試：
  - 每次都失敗的只有 `lib/offline/engine-artifact.test.ts`（Windows CRLF 簽出造成，基線就有，與本期無關）。
  - 另有 1–4 個與本期無關的案例在負載下逾時（5 秒上限：`location-select`、`audit-log-panel`、`locations-panel`、`items-list-client`），單獨重跑全數通過。
  - 本期相關的測試（`components/scan`、`lib/scan`、`item-form`、`lib/i18n`、`use-barcode-lookup`）兩次都通過；新增 3 個測試檔，並在 `qr-scanner-view.test.tsx`、`item-form.test.tsx` 各加案例。
- **PostgreSQL 16 冒煙**：以一次性容器 `ims-wt-barcode-pg` 執行 `alembic upgrade head`（到 `0047`），再跑家中紀錄、別名比對（含全形字）、權限（擁有者／家庭成員／外人）與快取期限，結果與 SQLite 一致；容器已移除。
- **一次真實外查**：為確認端點與欄位，手動對 `world.openfoodfacts.org/api/v2/product/3017624010701.json` 送出一次 `curl`（官方文件的範例條碼，非家中資料，使用一般性的 User-Agent）。回 200、無 redirect、欄位與解析邏輯相符、圖片主機為 `images.openfoodfacts.org`。除此之外沒有任何真實外查；測試全部以 `httpx.MockTransport` 攔截。

### 未驗證的部分

- 沒有用瀏覽器實際操作掃描頁（本期規定不開瀏覽器與開發伺服器）；畫面只有元件測試。
- 沒有用真實的台灣商品條碼測過 Open Food Facts 的命中率。
- Open Library 沒有做真實請求。
- Playwright e2e（`apps/web/tests/scan.spec.ts`）未執行；已確認其中沒有用到被改掉的文案。
- 多 worker 部署下的頻率限制行為。

---

## 文件待補

以下檔案本期不能改，請主代理合併時補上。

### `.env.example`（接在 `WEBHOOK_ALLOW_PRIVATE_HOSTS` 之後）

```dotenv
# 條碼外查（Phase 57）：掃到系統裡沒有的商品條碼時，向 Open Food Facts（商品）與
# Open Library（書籍）查詢名稱。開啟後條碼與本機對外 IP 會送到這兩個服務。
# 預設 false；關閉時仍會用家中既有紀錄帶入。
BARCODE_EXTERNAL_LOOKUP_ENABLED=false
# 外查時附在 User-Agent 的聯絡資訊（網址或信箱），Open Food Facts 要求可辨識的使用者。
# 留空則使用專案網址。
BARCODE_LOOKUP_CONTACT=
```

`docker-compose.yml` 不需要改：`api` 服務已用 `env_file: .env`。

### `Deployment_Guide_zh-TW.md`（環境變數表）

| 變數 | 說明 |
|---|---|
| `BARCODE_EXTERNAL_LOOKUP_ENABLED` | 預設 `false`。設為 `true` 後，查不到的商品條碼會送到 Open Food Facts／Open Library 查詢；只連這兩個主機、不跟隨 redirect、有頻率限制與快取 |
| `BARCODE_LOOKUP_CONTACT` | 選填。外查 User-Agent 的聯絡資訊（網址或信箱）；留空使用專案網址 |

另補一句：API 容器需要能對外連 `world.openfoodfacts.org` 與 `openlibrary.org` 的 443 埠；連不上時掃碼流程照常，只是沒有外部建議。

### `FEATURES.md`／`README.md`／`README_EN.md`

- zh-TW：「條碼查商品資料：掃到沒登記過的商品條碼時，先用家中紀錄（刪除過或已合併的同條碼物品）帶入名稱與單位；管理者開啟後再查 Open Food Facts／Open Library。建議值都標明來源，使用者確認後才建立。Open Food Facts 對台灣商品的收錄不完整，查不到是常見情況。」
- en：“Barcode product lookup: for an unregistered product barcode, suggestions come first from household history (deleted or merged items with the same barcode) and, when the administrator enables it, from Open Food Facts / Open Library. Every suggestion shows its source and nothing is created until the user confirms. Open Food Facts covers only part of the products sold in Taiwan.”

### `User_Manual_zh-TW.md`（掃描章節）

- 掃到沒登記過的條碼時，畫面會顯示建議與來源（「家中紀錄」或「Open Food Facts」），按「建立新物品」後在表單確認、修改再儲存。
- 顯示「這個條碼的物品已經合併到「X」」時，通常直接開啟 X 補貨即可，不必另建。
- 顯示「外部商品查詢未啟用」表示管理者沒有開啟外查，這是預設值。
- 商品資料來自 Open Food Facts（ODbL 授權），台灣商品不一定查得到；查不到時請自行填寫名稱。
- 生鮮秤重標籤等店內條碼不會外查。

### `docs/ARCHITECTURE.md`

- 對外連線清單新增：`world.openfoodfacts.org`、`openlibrary.org`（僅在 `BARCODE_EXTERNAL_LOOKUP_ENABLED=true` 時，由 API 容器發出）。
- 新模組：`app/services/barcode_guard.py`（出站防護）、`app/services/barcode_history.py`（家中紀錄）。

### `CHANGELOG.md`

- 新增：條碼查詢的家中紀錄步驟、同名物品提示、來源與授權標示、`disabled`／`rate_limited` 狀態。
- **行為變更**：條碼外查改為預設關閉，需設定 `BARCODE_EXTERNAL_LOOKUP_ENABLED=true` 才會連外。
- 安全：外查加上主機白名單、回應大小上限、不跟隨 redirect、頻率限制、斷路器；不再從瀏覽器載入第三方圖片。

### `DESIGN.md` §7.5 掃碼列（非禁改清單，但未在本期修改以免與 Phase 56 衝突）

- EMPTY 補「外查未啟用 → 說明＋建立新物品」；ERROR 補「達查詢上限 → 說明＋重試」；SUCCESS 補「家中紀錄／同名物品提示」。

---

## 待決事項（給主代理）

1. **User-Agent 的聯絡資訊**：預設是專案的 GitHub 網址。這個部署要不要設 `BARCODE_LOOKUP_CONTACT`（例如家用信箱）由擁有者決定；不設也能用。
2. **Open Food Facts 的 API 使用表單**：官方請使用者填寫，本期未填（需要擁有者本人的聯絡資訊）。
3. **升級行為變更**：既有部署升級後外查會關閉，啟用本部署時請在 `.env` 加上 `BARCODE_EXTERNAL_LOOKUP_ENABLED=true`。
4. **`0050` 未使用**：本期沒有新增 migration，重排鏈時可以略過。
5. **與 Phase 56 的交集**：`qr-scanner-view.tsx` 只改了 import 與一個 JSX 標籤；`qr-scanner-view.test.tsx` 改了一個斷言並新增一個案例；`item-form.tsx` 的條碼帶入區塊有改動。
6. **已刪除的 i18n 用途**：`scan.external.*` 的部分鍵（`bringToNew`、`notFound` 等）不再被使用，依規定沒有移除，之後可以清掉。
