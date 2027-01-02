# Phase 55：LINE webhook、綁定碼與家庭 LINE 群組

- **狀態**：✅ 實作完成（`swarm/line`，待主代理整合）
- **日期**：2027-01-01
- **基線**：`chore/deps-audit-windows-build`；Alembic head `0047`，本期新增 **`0049`**（`down_revision = "0047"`，由主代理重新串接）
- **整合後更新（2027-01-02）**：Migration `0049` 的 `down_revision` 已改為 `0048`。`line-group-digest` 由 Phase 53 的內建排程每 15 分鐘執行（`SCHEDULER_DIGEST_MINUTES`），不需要另外設定 cron；外部 cron 仍可使用。用 LINE 登入（Phase 54）成功後，若已設定 Messaging API channel 且帳號沒有經綁定碼驗證的連結，會自動建立通知連結，前提是 LINE Login 與 Messaging API 兩個 channel 同屬一個 Provider。`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_BOT_BASIC_ID` 已寫入 `.env.example`。本文其餘內容保留實作當時的紀錄；「文件待補」已整合進 README、FEATURES、CHANGELOG、使用手冊與部署指南，現行行為以那些文件為準。
- **來源**：家庭自架需求——把 LINE 官方帳號加入家人的 LINE 群組，在群組收推播並下指令查詢

---

## 目標與範圍

原本的 LINE 支援只有「使用者自己貼上 LINE userId → 伺服器對個人 push」。本期補上：

- **做**：LINE Messaging API webhook（簽章驗證、重送去重、失敗不回非 2xx）。
- **做**：個人綁定免貼 ID——在設定頁產生短效綁定碼，到 LINE 一對一聊天傳給 bot。
- **做**：家庭群組綁定——管理員在 IMS 群組頁產生群組綁定碼，已綁定的成員在 LINE 群組傳送；bot 被移出群組或在網頁解除時解除綁定。
- **做**：群組摘要推播（每群可設定每日／每週／關閉與時間）。
- **做**：群組內查詢指令（reply API，不計額度）。
- **不做**：把個人通知逐則轉送到群組、群組內的寫入指令（扣庫存、加採買）、Flex Message／圖文選單、多人聊天室（room）、LINE Login（Phase 54）。

---

## 官方文件查證（2027-01-01 讀取 developers.line.biz）

| 主題 | 文件結論 | 本期對應 |
|---|---|---|
| 簽章 | `x-line-signature` ＝ base64(HMAC-SHA256(channel secret, **原始 body**))；標頭名稱不分大小寫；body 不可先解析或重新序列化 | 先讀 raw bytes 驗章再 `json.loads`；`hmac.compare_digest` |
| 驗證請求 | LINE 可能送 `events: []` 確認連線 | 簽章正確即回 200 |
| 重送 | 未回 2xx 且後台開啟重送時會重送；也可能因網路重複投遞。重送事件除 `deliveryContext.isRedelivery` 外完全相同（`webhookEventId`、reply token 不變）；順序可能與發生順序不同 | `line_webhook_events` 以 `webhookEventId` 去重；簽章通過後一律回 200 |
| 處理方式 | 建議非同步處理事件 | 資料庫工作在請求內完成，對 LINE 的 reply 呼叫丟 background task |
| reply token | 單次有效、收到後 1 分鐘內使用 | 立即送出，不保存 |
| `mode: standby` | bot 不應送訊息 | 除 `leave` 外不處理、不回覆 |
| 群組事件 | `join`（可回覆）、`leave`（無 reply token）；訊息事件的 `source.userId` 不一定存在 | 沒有 userId 視同未綁定 |
| 提及 bot | `message.mention.mentionees[].isSelf == true`；`index`／`length` 以 UTF-16 計 | 用於呼叫慣例，並從文字中移除 |
| 計費 | **reply 不計額度；push 計入**。以「收到的人數」計：對 5 人聊天室 push 一次＝5 則，與 message object 數無關 | 群組只送摘要、送出前檢查額度 |
| 額度 API | `GET /v2/bot/message/quota`、`/quota/consumption`；`GET /v2/bot/group/{id}/members/count`、`/summary` | 額度守門、顯示群組名稱 |
| 文字上限 | 5000（UTF-16） | 自行收斂在 2000 字內 |

**臺灣方案額度**：官方開發者文件只連到 tw.linebiz.com（頁面為動態載入，無法機器讀取）。第三方整理一致指出輕用量方案 0 元、每月 **200 則**、不可加購；中用量 3,000 則；高用量 6,000 則可加購。方案金額各來源不一致，未採信。**請以 LINE 官方帳號後台顯示為準。** 以 200 則估算：4 人群組每日摘要＝約 120 則／月，6 人＝180 則，7 人以上每日推播就會超額——因此有下述 D14–D16。個人 LINE 通知（既有 `deliver_line`）與群組摘要共用同一個額度。

---

## 設計決策

### Webhook

- **D1 路徑**：`POST /api/line/webhook`（無登入，`include_in_schema=False`）。nginx 既有 `/api/` 反向代理即可，對外網址為 `https://<網域>/api/line/webhook`。
- **D2 回應碼**：未設定 `LINE_CHANNEL_SECRET` → `503`；body 超過 1 MiB → `413`；簽章缺漏或不符 → `401`（不解析內容）；簽章正確 → **一律 `200`**，包含內容無法解析與處理失敗。
- **D3 失敗隔離**：逐事件 try／rollback；單一事件失敗不影響同批其他事件。
- **D4 去重**：`webhookEventId` 寫入 `line_webhook_events`（主鍵衝突即略過）。先登記再處理＝同一事件最多處理一次。紀錄保留 3 天，於下次 webhook 時順手清除。
- **D5 不記錄內容**：log 只記事件類型與錯誤類別，不記訊息文字、綁定碼或 userId。

### 綁定碼

- **D6 格式**：8 碼、32 字元字母表（去除 `0/O/1/I`），顯示為 `XXXX-XXXX`；**10 分鐘有效、單次使用**；資料庫只存 SHA-256 摘要；同一對象（帳號或群組）重新產生會作廢舊碼。輸入不分大小寫、容許空白與連字號。
- **D7 原子消耗**：`UPDATE … WHERE used_at IS NULL AND expires_at > now RETURNING`，並發只會有一方成功；消耗與連結在同一個 transaction 提交。
- **D8 個人綁定**：一對一聊天傳「綁定碼」或「綁定 綁定碼」→ 連結並標記 `verified_at`。
- **D9 已驗證連結**：`line_user_links.verified_at`。手動貼上 ID（既有 `PUT /api/channels/line`，保留）不會被驗證；換 ID 會清除驗證。**群組指令與群組綁定只認已驗證連結**——手動貼上不能證明持有該 LINE 帳號。一個 LINE 帳號只對應一個 IMS 帳號：以綁定碼連結時會移除其他帳號上同一個 LINE userId。
- **D10 整合點**：`line_binding_service.link_line_user(session, *, user_id, line_user_id, verified=True)`。Phase 54 取得 LINE Login 的 userId 後可直接呼叫。注意 LINE Login 與 Messaging API 的 userId 只在兩個 channel 屬於**同一個 provider** 時相同。
- **D11 群組綁定**：`/綁定 綁定碼` 必須在 LINE 群組內、由「已驗證連結且為該家庭群組有效成員」的人傳送（任何角色皆可，碼本身只有擁有者／管理員能產生）。檢查順序先身分後綁定碼，未綁定的人無法試探群組碼是否有效；不符資格時不消耗綁定碼。
- **D12 誤貼保護**：個人綁定碼被貼到群組＝已曝光，立即作廢並提示重新產生。群組綁定碼傳到一對一聊天只提示、不作廢。
- **D13 解除**：`leave` 事件、網頁 `DELETE /api/groups/{id}/line`（擁有者／管理員）、刪除家庭群組（FK cascade）。重新綁定會取代任一方既有的綁定（兩邊各自唯一）。網頁解除後 bot 仍留在 LINE 群組，需在 LINE 端移出。

### 群組推播

- **D14 只送摘要**：job `line-group-digest`；每群 `push_mode`（`daily` 預設／`weekly` 週一／`off`）與 `digest_time`（臺北時間，預設 09:00）。每個摘要日最多處理一次（先佔用日期再送出，重複執行不重送）。
- **D15 省額度**：沒有內容不送；內容與上次送出的相同且未滿 6.5 天不重送（每週模式不受影響）。
- **D16 額度守門**：送出前查剩餘額度與 LINE 群組人數，剩餘額度小於人數就略過並記錄 `quota`；查不到額度（無上限方案或 API 失敗）不擋。
- **D17 fail-soft**：送出失敗記 `failed`、job 回報 errors，不影響其他群組；當天不重試（避免重複消耗額度）。
- **D18 可見性**：摘要**直接由資料組出**，只查 `household_id == 綁定群組` 的物品、批次與採買項目——這些資料對該群組每位有效成員原本就可見。個人通知列（`notifications`）可能涉及私人物品，**不轉送**。內容不含成本、備註、描述。LINE 群組內非 IMS 成員也看得到推播，介面與 bot 訊息都有明示。

### 群組指令

- **D19 呼叫慣例**：群組內只回應 (a) `/`（或全形 `／`）開頭、(b) @提及 bot 的訊息。其餘完全不回應。`/` 開頭但不是已知指令也不回應（可能是別的用途）；@bot 但看不懂才回一則說明。無參數指令必須整句相符（`/到期日怎麼算` 不會觸發）。一對一聊天全部視為對 bot 說話。
- **D20 指令**：`/查 關鍵字`（名稱與別名；回位置路徑與數量）、`/低庫存`、`/即將到期`（7 天內＋已過期 14 天內）、`/採買`（未購買的項目）、`/說明`、`/綁定 綁定碼`。另有同義詞（找、搜尋、缺貨、到期、help…）。
- **D21 權限**：傳送者須為已驗證連結、帳號啟用中、且為綁定家庭群組的有效成員（含唯讀 viewer；臨時成員到期後失效）。否則只回固定提示，不含任何資料。
- **D22 範圍與上限**：結果固定為該家庭群組共享的資料，不含傳送者的私人物品或其他群組；每個指令最多 10 筆＋「另有 N 項」；關鍵字最長 40 字；LIKE 萬用字元已跳脫。
- **D23 一對一查詢**：同樣的指令在一對一聊天可用，範圍為本人可見（自己的物品＋所屬家庭共享），因為只有本人看得到。

### 介面

- **D24 設定 › 通知管道**：LINE 卡片新增「用綁定碼連結」——產生、顯示（含複製）、等待中輪詢、完成後自動收起；標示已驗證／未驗證；手動輸入 user ID 保留在下方。未設定 webhook 時說明原因。
- **D25 家庭群組頁**：新增「LINE 群組」區塊。未綁定：三步驟＋產生群組綁定碼（顯示要傳送的完整文字）；已綁定：群組名稱、綁定日期、最近一次推播結果、推播模式與時間、解除綁定（確認對話框、destructive）。非管理員只看到狀態。
- **D26 狀態**（DESIGN.md §7.4）：載入（骨架）、未設定、空白（未綁定）、錯誤＋重試、送出中停用、成功 toast、失敗保留輸入。沿用 shadcn/ui 與語意 token；無表情符號、無新增圖示。

---

## 資料模型（migration `0049`）

- `line_user_links` 新增 `verified_at timestamptz NULL`。
- `line_binding_codes`：`id`、`code_digest`（unique）、`kind`（user／group）、`user_id`（FK users CASCADE）、`group_id`（FK groups CASCADE，可空）、`expires_at`、`used_at`、`created_at`。
- `line_group_links`：`id`、`group_id`（unique，FK groups CASCADE）、`line_group_id`（unique）、`line_group_name`、`bound_by`（FK users SET NULL）、`push_mode`、`digest_time`、`last_digest_on`、`last_push_status`、`last_pushed_at`、`last_push_hash`、`created_at`。
- `line_webhook_events`：`webhook_event_id`（PK）、`received_at`（index）。
- downgrade 依相反順序移除，已於 PostgreSQL 16 驗證 upgrade → downgrade 0047 → upgrade。

## API

| 方法 | 路徑 | 權限 | 說明 |
|---|---|---|---|
| POST | `/api/line/webhook` | LINE 簽章 | 事件入口 |
| GET | `/api/channels/line/binding` | 登入 | 個人綁定狀態（configured／webhook_configured／linked／verified／bot_basic_id） |
| POST | `/api/channels/line/binding-code` | 登入 | 產生個人綁定碼；未設定 secret → 409 |
| GET | `/api/groups/{id}/line` | 群組成員 | 群組綁定與推播狀態 |
| POST | `/api/groups/{id}/line/binding-code` | 擁有者／管理員 | 產生群組綁定碼 |
| PATCH | `/api/groups/{id}/line` | 擁有者／管理員 | `push_mode`、`digest_time`（`HH:MM`） |
| DELETE | `/api/groups/{id}/line` | 擁有者／管理員 | 解除綁定 |

既有 `PUT／DELETE /api/channels/line`、`GET /api/channels/status` 行為不變。稽核事件：`line.user_linked`、`line.group_bound`、`line.group_unbound`。

---

## 驗證

- API（pytest，LINE 出站全部 mock）：`tests/test_line_webhook.py` 35、`tests/test_line_commands.py` 34、`tests/test_line_group_push.py` 12，共 **81 passed**；另跑既有 `test_external_channels`／`test_jobs_routes`／`test_groups_routes` 無回歸。`ruff check .` 零違規。依指示未跑完整 API 測試。
- PostgreSQL 16（拋棄式容器 `ims-wt-line-pg`，已移除）：`alembic upgrade head` → `downgrade 0047` → `upgrade head` 皆成功；另以腳本對真實 PostgreSQL 走完 webhook → 個人綁定 → 重送去重 → 群組綁定 → 五個指令 → 摘要 job → leave 解除。
- Web（Windows 本機）：`tsc --noEmit` 0 error；`eslint . --max-warnings 0` exit 0；`vitest run` **1098 passed／1 failed（172 檔）**，新增 21 個測試（`lib/api/line-bot.test.ts` 3、`line-binding-code.test.tsx` 9、`line-group-binding.test.tsx` 9）。唯一失敗為既有的 `lib/offline/engine-artifact.test.ts`（Windows CRLF checkout 造成的產物比對差異，基線即 1077／1078，與本期無關）。
- 產生的 `packages/api-types`（openapi.json、src/index.ts）已在本機重新產生以通過 typecheck，**依指示未提交**；整合時需重新匯出。
- **未驗證**（需要真實 LINE channel）：LINE 後台 Verify 按鈕與真實簽章、reply／push 實際送達與額度計數、`join`／`leave`／提及在真實用戶端的 payload、群組人數與額度 API 的實際回應、Cloudflare Tunnel 是否原樣轉送 body、瀏覽器實際操作新介面（依指示未啟動 dev server 與瀏覽器）。

---

## 文件待補

以下文字請主代理整合時放入共用文件（本分支未修改這些檔案）。

### `.env.example`（新增，皆為選用）

```dotenv
# LINE Messaging API（選用）
# LINE_CHANNEL_ACCESS_TOKEN=      # 既有：推播／回覆／查詢額度
# LINE_CHANNEL_SECRET=            # Phase 55：webhook 簽章驗證；未設定時 /api/line/webhook 回 503、無法使用綁定碼
# LINE_BOT_BASIC_ID=              # Phase 55：官方帳號 Basic ID（如 @123abcde），只用來在介面顯示加入好友連結
```

`docker-compose.yml` 的 api 服務已使用 `env_file: .env`，不需改動。nginx 不需改動。

### `Deployment_Guide_zh-TW.md`（選用通知整合段落）

> LINE 群組與綁定碼另需 `LINE_CHANNEL_SECRET`。在 LINE Developers Console 的 Messaging API 分頁：把 Webhook URL 設為 `https://<你的網域>/api/line/webhook` 並開啟 Use webhook；開啟 Allow bot to join group chats；關閉自動回覆訊息與加入好友的歡迎訊息（避免與 bot 回覆重複）。Webhook redelivery 可開可不開，系統會去重。設定後按 Verify 應回報成功。選填 `LINE_BOT_BASIC_ID` 可在介面顯示加入好友連結。若另外使用 LINE Login，Login channel 與 Messaging API channel 必須建立在同一個 provider 之下，userId 才會一致。

### `docs/scheduling.md`（新增一節，位置接在「家庭未讀摘要」之後）

```cron
*/15 * * * * curl -fsS -X POST "$IMS_BASE_URL/api/jobs/line-group-digest/run" -H "Authorization: Bearer $IMS_PAT"
```

> LINE 群組摘要。每個已綁定且未關閉推播的家庭群組，在其設定的時間（臺北時間）之後第一次執行時處理一次；沒有內容、內容未變或額度不足都不會送出。未設定 `LINE_CHANNEL_ACCESS_TOKEN` 時為空跑。可用 `GET /api/jobs/line-group-digest/status` 查看結果。註：此 job 註冊後會出現在「系統健康」的排程清單；沒有排程時會顯示停跑。

### `User_Manual_zh-TW.md`

> **連結個人 LINE。** 到「設定 › 通知管道」的 LINE 卡片按「產生綁定碼」，在 LINE 與官方帳號的一對一聊天把綁定碼傳過去。綁定碼 10 分鐘內有效、只能用一次；不要貼到群組。
>
> **家庭 LINE 群組。** 先把官方帳號邀請進家人的 LINE 群組。家庭群組的擁有者或管理員到該家庭群組頁的「LINE 群組」按「產生群組綁定碼」，再由已連結個人 LINE 的家庭成員在 LINE 群組傳送 `/綁定 綁定碼`。之後群組會依設定收到家庭共享物品的摘要（即將到期、低庫存、待採買），並可使用 `/查 關鍵字`、`/低庫存`、`/即將到期`、`/採買`、`/說明`。bot 只回應 `/` 開頭或 @它的訊息。群組裡所有人都看得到內容，但內容只包含這個家庭群組共享的物品，不含私人物品、成本與備註。推播會消耗官方帳號每月訊息額度（以群組人數計），查詢指令不計。

### `FEATURES.md`

> - **LINE 群組**　`/api/line/webhook` 接收 LINE 事件（簽章驗證、重送去重）。個人以綁定碼連結 LINE；家庭群組以群組綁定碼綁定 LINE 群組，收每日或每週摘要並可在群組內查詢共享物品。摘要由 `line-group-digest` 工作處理。

### `README.md`／`README_EN.md`

> 通知管道一行補上「LINE（個人通知、家庭群組摘要與查詢指令）」／"LINE (personal notifications, household group digests and query commands)"。

### `CHANGELOG.md`

> - Phase 55：LINE webhook（`POST /api/line/webhook`）、個人與家庭群組綁定碼、LINE 群組摘要推播（job `line-group-digest`）與群組查詢指令；migration `0049`；新設定 `LINE_CHANNEL_SECRET`、`LINE_BOT_BASIC_ID`。

### `docs/ARCHITECTURE.md`

> LINE bot：`routes/line_bot.py`（webhook 與綁定端點）→ `services/line_webhook_service.py`（驗章、去重、事件分派）→ `line_binding_service.py`（綁定碼、個人／群組連結）、`line_commands.py`（呼叫慣例與查詢）、`line_group_push.py`（摘要 job）；出站一律經 `line_api.py`（fail-soft）。

### `DOCS_INDEX.md`

> 計畫文件清單加入 `docs/plans/2027-01-01-phase55-line-webhook-group.md`。

---

## 待主代理決定

1. **預設推播模式**：目前綁定後預設每日 09:00。若家庭群組人數多於 6 人且使用免費方案，建議改預設每週。
2. **系統健康顯示**：`line-group-digest` 未排程時會在系統健康顯示停跑（與 `notification-digest` 相同）。是否要讓「未設定 LINE」時不列入。
3. **Phase 54 整合**：LINE Login 成功後是否自動呼叫 `link_line_user(..., verified=True)`；前提是同一個 provider。
4. **網頁解除綁定後是否讓 bot 自動退出 LINE 群組**（`POST /v2/bot/group/{id}/leave`）：目前不退出。
5. **webhook 的速率限制**：目前只靠簽章與 1 MiB 上限；若 Phase 53 在 nginx／Cloudflare 加上限流，請排除或放寬 `/api/line/webhook`。
