# 排程與到期提醒

IMS v2 的排程由 Compose 的 **`scheduler` 服務**執行：`docker compose up -d` 之後，到期提醒、週報、月報、個人每日摘要與 webhook 重送就會在 Asia/Taipei 時區按時執行，不需要管理員 PAT，也不需要主機的 cron。

- **同一條路徑**：排程器呼叫的就是 `POST /api/jobs/{job_name}/run` 背後的 `jobs_service.run_job`，沒有另一套邏輯
- **冪等**：同日重跑不會重複發送提醒；補跑、手動觸發、重試都安全
- **可觀測**：每次執行寫入 `job_runs`；設定頁「提醒排程」（`/settings/reminders`）顯示上次執行與停跑警示
- **可替換**：job 端點仍然保留。要用自己的 cron／systemd timer／GitHub Actions 觸發，見[改用外部排程](#改用外部排程)

> 未知名稱一律 404；目前註冊的 job 為 `expiry-scan`、`report.monthly`、`report.weekly`、`notification-digest` 與 `line-group-digest`。

---

## 內建排程器

### 排程表

| 工作 | 預設時刻（Asia/Taipei） | 調整 |
|------|-------------------------|------|
| `expiry-scan` | 每日 09:00 | `SCHEDULER_DAILY_TIME` |
| `report.weekly` | 每週一 09:00 | `SCHEDULER_DAILY_TIME` |
| `report.monthly` | 每月 1 日 09:00 | `SCHEDULER_DAILY_TIME` |
| `notification-digest` | 每 15 分鐘（整點起算） | `SCHEDULER_DIGEST_MINUTES`，`0` 停用 |
| `line-group-digest` | 每 15 分鐘（整點起算） | 同上；實際推播時間由各家庭群組在頁面上設定 |
| webhook 失敗重送 | 每 5 分鐘 | `SCHEDULER_WEBHOOK_RETRY_MINUTES`，`0` 停用 |

在 `.env` 設定後 `docker compose up -d scheduler` 套用。`SCHEDULER_ENABLED=false` 時容器待命、不執行任何工作。

webhook 重送不是註冊的 job：排程器呼叫的是 `POST /api/webhooks/process-retries` 背後的 `webhooks_service.process_due_retries`，和該端點一樣不寫 `job_runs`，結果只出現在 `scheduler` 的日誌。

### 重啟與補跑

排程器不在記憶體裡記「下次什麼時候跑」。每 30 秒它對每個工作算出「不晚於現在的最近一個排定時刻」（稱為時段），再查 `job_runs`：

- 這個時段開始後沒有任何執行記錄 → 立即執行。容器重啟、主機關機數日後開機、第一次部署，都走這條路，**只補最近一個時段**，不會把錯過的每一天各跑一次。
- 這個時段已有成功記錄 → 不執行。記錄來自排程器、設定頁、管理員手動呼叫或外部 cron 都算，所以不會重複。
- 最新記錄是失敗 → 至少隔 15 分鐘重試，同一時段最多執行 3 次。
- 最新記錄是 `running` 且開始不到 30 分鐘 → 視為仍在執行，不插隊；超過則視為前一個行程中斷，重新執行。

補跑的結果是正確的：`expiry-scan` 以執行當天的台北日期判斷到期狀態，同一物品同一門檻同一天只提醒一次，票券在到期前設定的天數提醒一次、當天再一次；`report.weekly`／`report.monthly` 產生的是「執行當天所屬週／月的上一個完整週／月」，週四才補跑的週報內容與週一執行相同；`notification-digest` 以每位使用者的 `last_digest_on` 去重。

只執行一個 `scheduler` 容器。同時跑兩個不會造成重複通知（job 冪等），但會多出重複的 `job_runs`。

### 操作

```bash
docker compose logs -f scheduler
# 排程、目前時段、上次執行，以及是否到期
docker compose exec scheduler python scripts/scheduler.py --list
# 立即執行一次（等同管理員呼叫 run 端點，會寫入 job_runs）
docker compose exec scheduler python scripts/scheduler.py --run expiry-scan
```

`docker compose ps` 的 `scheduler` 應為 `healthy`；連續 10 分鐘沒有完成一輪檢查會轉為 `unhealthy`。

### 新增 job 時

在 `apps/api/scripts/scheduler.py` 的 `build_plans()` 加一列。已註冊卻沒有排程的 job，排程器啟動時會記一筆 warning，`tests/test_scheduler_script.py` 也會失敗。

---

## 改用外部排程

以下做法與內建排程器可以並存：同一時段已有成功記錄時排程器不會再跑。若只想用外部排程，設 `SCHEDULER_ENABLED=false`。

### 三分鐘上手

#### 1. 建立管理員 PAT

`POST /api/jobs/{job_name}/run` 需要**管理員**身分。以管理員帳號登入後：

1. 前往 **設定 → API 權杖**（`/settings/tokens`）
2. 輸入名稱（例如 `cron-expiry`）→「建立 Token」
3. **立即複製 Token**（只會顯示這一次）

#### 2. 設定環境變數

```bash
export IMS_BASE_URL="https://ims.example.com"   # 你的站台網址
export IMS_PAT="ims_pat_xxxxxxxxxxxxxxxx"       # 步驟 1 的 Token
```

#### 3. 設定 cron（每日台北時間 09:00）

```cron
0 9 * * * curl -fsS -X POST "$IMS_BASE_URL/api/jobs/expiry-scan/run" -H "Authorization: Bearer $IMS_PAT"
```

（crontab 的時區依主機設定；請確認主機時區為 Asia/Taipei，或改用下方 systemd／GitHub Actions 範例。）

#### 3b. 設定月報 cron（每月 1 日台北時間 09:00）

```cron
0 9 1 * * curl -fsS -X POST "$IMS_BASE_URL/api/jobs/report.monthly/run" -H "Authorization: Bearer $IMS_PAT"
```

月報 job 生成**上一個完整月**（台北時區）的報表；漏跑補跑安全（冪等），但請設在每月 1 日以確保當月送達。

#### 3c. 設定週報 cron（每週一台北時間 09:00）

```cron
0 9 * * 1 curl -fsS -X POST "$IMS_BASE_URL/api/jobs/report.weekly/run" -H "Authorization: Bearer $IMS_PAT"
```

週報 job 生成**上一個完整 ISO 週**（週一 00:00 至週日 24:00，台北時區）；週一執行生成前一週，其他日子補跑也生成「最近一個已結束的完整週」。週報預設**關閉**，使用者需在 `/settings/reports` 開啟「每週摘要」才會收到。

#### 3d. 家庭未讀摘要

使用者在通知設定中選擇摘要時間、時區與一個可用管道。建議每 15 分鐘檢查一次，實際處理時間取決於排程執行時間與安靜時段。

```cron
*/15 * * * * curl -fsS -X POST "$IMS_BASE_URL/api/jobs/notification-digest/run" -H "Authorization: Bearer $IMS_PAT"
```

未啟用摘要的帳號不處理。同一個當地日期不重複產生摘要。統計區間為相鄰兩個摘要時間之間，排除已讀、先前摘要及測試通知。設定安靜時段後，站內通知仍保留。一般外部提醒暫停，已過期、借用逾期及手動測試通知例外。外部通知仍需完成管道設定。

可透過 `GET /api/jobs/notification-digest/status` 核對工作結果，再由測試帳號核對收到的站內摘要。外部送達要另行確認收件端。

#### 3e. 家庭 LINE 群組摘要

只有設定了 LINE 官方帳號、且有家庭群組綁定 LINE 群組時才需要。每個群組的頻率（每天、每週一或關閉）與推播時間在家庭群組頁設定，job 只負責定期檢查哪些群組到了時間。

```cron
*/15 * * * * curl -fsS -X POST "$IMS_BASE_URL/api/jobs/line-group-digest/run" -H "Authorization: Bearer $IMS_PAT"
```

檢查間隔決定推播時間的精確度：15 分鐘一次時，設定 09:00 的群組會在 09:00 至 09:15 之間收到。

#### 4. 驗證

```bash
# 立即手動觸發一次（補跑安全）
curl -fsS -X POST "$IMS_BASE_URL/api/jobs/expiry-scan/run" -H "Authorization: Bearer $IMS_PAT"

# 查詢狀態（任何登入者皆可）
curl -fsS "$IMS_BASE_URL/api/jobs/expiry-scan/status" -H "Authorization: Bearer $IMS_PAT"
```

也可以直接在 UI 檢查：**設定 → 提醒排程**。剛觸發過應顯示「成功」＋時間；超過 26 小時未執行會出現停跑警示與 cron 片段。

同頁的「傳送測試通知」會建立一則站內通知，並顯示已設定的 Email、LINE、Telegram、Web Push 管道本次送出成功或失敗。每位使用者每分鐘最多測試一次。這能檢查通知投遞；排程是否正常仍以 job 上次執行時間為準。

---

## 排程範例

### crontab

```cron
# 每日台北時間 09:00 執行到期掃描
0 9 * * * curl -fsS -X POST "$IMS_BASE_URL/api/jobs/expiry-scan/run" -H "Authorization: Bearer $IMS_PAT"
```

### systemd timer

`/etc/ims/scheduling.env`（權限建議 `600`）：

```bash
IMS_BASE_URL=https://ims.example.com
IMS_PAT=ims_pat_xxxxxxxxxxxxxxxx
```

`/etc/systemd/system/ims-expiry-scan.service`：

```ini
[Unit]
Description=IMS 到期掃描（expiry-scan）
After=network-online.target

[Service]
Type=oneshot
EnvironmentFile=/etc/ims/scheduling.env
ExecStart=/bin/sh -c 'curl -fsS -X POST "$IMS_BASE_URL/api/jobs/expiry-scan/run" -H "Authorization: Bearer $IMS_PAT"'
```

`/etc/systemd/system/ims-expiry-scan.timer`：

```ini
[Unit]
Description=每日執行 IMS 到期掃描

[Timer]
OnCalendar=*-*-* 09:00:00 Asia/Taipei
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ims-expiry-scan.timer
systemctl list-timers ims-expiry-scan.timer   # 確認下次執行時間
```

### GitHub Actions

```yaml
name: ims-expiry-scan
on:
  schedule:
    - cron: "0 1 * * *" # UTC 01:00＝台北 09:00；GitHub 排程以 UTC 計
  workflow_dispatch: {} # 可手動補跑（端點冪等，安全）
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - name: 觸發到期掃描
        run: |
          curl -fsS -X POST "${{ secrets.IMS_BASE_URL }}/api/jobs/expiry-scan/run" \
            -H "Authorization: Bearer ${{ secrets.IMS_PAT }}"
```

> GitHub 的 `schedule` 可能延遲數分鐘至數十分鐘；到期提醒以「日」為粒度，延遲無妨。需要精準時間請用 crontab／systemd timer。

---

## 端點參考

### `POST /api/jobs/{job_name}/run`（管理員）

觸發一次執行；回傳本次結果。

```json
{ "job": "expiry-scan", "status": "succeeded", "processed": 3, "emitted": 2 }
```

- `status`：`succeeded`／`failed`（部分使用者失敗時為 `failed`，詳見 `GET status` 的 `result.errors`）
- `processed`：本次新建的到期標記（`expiry_alerts`）列數
- `emitted`：本次發出的用戶摘要數（通道過濾在偏好層處理，見下）

`report.monthly` 同一端點：

```json
{ "job": "report.monthly", "status": "succeeded", "processed": 5, "emitted": 3 }
```

- `processed`：本次新建的月報列數（每位合格使用者一列）
- `emitted`：本次實際發出的通知數；空動態月只建列、不通知，故可能小於 `processed`

`report.weekly` 同一端點：

```json
{ "job": "report.weekly", "status": "succeeded", "processed": 4, "emitted": 3 }
```

- `processed`：本次新建的週報列數（每位合格使用者一列）
- `emitted`：本次實際發出的通知數；空週只建列、不通知，故可能小於 `processed`

| 狀態碼 | 情境 |
|--------|------|
| 401 | 未帶 Token／Token 無效 |
| 403 | 已登入但非管理員 |
| 404 | 未知 `job_name` |

### `GET /api/jobs/{job_name}/status`（任何登入者）

```json
{
  "job": "expiry-scan",
  "thresholds": { "stale_after_hours": 26, "advance_days": [30, 7, 0], "expired_stop_days": 14 },
  "last_run": {
    "status": "succeeded",
    "started_at": "2026-10-16T01:00:03Z",
    "finished_at": "2026-10-16T01:00:05Z",
    "result": { "processed": 3, "emitted": 2, "errors": [] }
  },
  "stale": false
}
```

- `stale`：從未執行，或最近一次執行開始時間已逾該 job 的 `stale_after_hours` → `true`（設定頁據此顯示停跑警示）
- `thresholds.stale_after_hours` 依 job 而不同：`expiry-scan` **26 小時**、`report.weekly` **170 小時**（7 天＋2 小時）、`report.monthly` **770 小時**（約 32 天）；`report.*` 在兩次排程之間不會再被誤判停跑
- `last_run`：`null` 表示從未執行過

---

## 行為語義（`expiry-scan`）

- **時區**：所有門檻判斷以 **Asia/Taipei 的「今天」** 為準（與全站到期顯示一致）
- **門檻與級別**（每批次）：
  - `d30`／`d7`／`d0`：剩餘天數首次落入 `≤30`／`≤7`／`==0` 時各提醒**一次**（上線初期既有批次會一次補齊；之後不重發）
  - `expired`：過期後**每日**一則，至過期 14 天（`days_left ≥ -14`）止；之後停止推播，物品仍留在站內列表與篩選
- **冪等**：每個（批次 × 級別 × 日期）只記錄一次；同日重跑不重發。重跑僅補「先前失敗而未送出」的差額
- **摘要制**：每位使用者每日每類型最多一則彙總（例如「3 件物品即將到期」＋最急的品名與天數），不會逐批轟炸；通知附 deep link 直達到期檢視
- **通知對象**：物品擁有者；共用物品再加上該家庭的擁有者與長期成員（包含檢視者，不含有期限的訪客與停用的帳號）。摘要只計算收件人看得到的物品
- **借出逾期**（`loan_overdue`）：超過預計歸還日後提醒一次，之後每 7 天一次，逾期超過 30 天停止（從沒提醒過的仍會提醒一次）。通知家人與站內借用人，每人一則摘要；記錄於 `item_loans.overdue_notified_on`
- **快用完**（`running_out`）：依每日用量剩 7 天以內時提醒一次（一人一罐時算到備用的都用上、有人沒得用為止，內容寫出是誰），記錄於 `item_daily_uses.notified_on`；補貨後剩餘天數回到 7 天以上就清除並撤下通知，下次會再提醒
- **偏好過濾**：尊重「設定 → 通知偏好」的設定（Phase 23）；`expiring_soon` 與 `expired` 的 **Email／LINE／Telegram 預設為關**，需要時請至 `/settings/notifications` 開啟（站內與瀏覽器推播預設開）
- **失敗語義**：逐家庭隔離——某個家庭的提醒失敗不影響其他人；`status=failed` 時已寫入的提醒保留，直接重跑即可補齊
- **停跑觀測**：排程器未設定或連續失敗時，`stale` 於 26 小時後轉 `true`，設定頁出現警示

---

## 行為語義（`report.monthly`）

- **期間**：每次執行生成**上一個完整月**（Asia/Taipei）——10 月 1 日執行生成 9 月報表；不提供 backfill／指定月份參數，補跑只會補「尚未生成」的期間
- **資格**：帳號啟用中、`/settings/reports` 的月報開關開啟，且至少 1 件可見（未刪除）物品；不符者整月跳過（不建列）
- **範圍**：月報涵蓋「本人可見」的物品（含同群組共享），與站內列表口徑一致；viewer 亦會收到
- **冪等**：`UNIQUE(user_id, period)`——同一使用者同一月份僅一列；同日重跑、跨日補跑都不會重複建列或重複發送
- **空動態月**：期間內沒有任何動態（無新增／消耗／借還）時仍建立月報列（詳情頁標示「本月無動態」），但**不發通知、不寄 Email**
- **交付**：站內通知 `report_ready`（deep link 至 `/reports/{id}`）＋Email（zh-TW／en 依使用者偏好語言；純文字 fallback）；Email 尊重「設定 → 通知偏好」的 `report_ready → Email`（預設開）與 `/settings/channels` 綁定，寄送失敗不影響站內通知（fail-soft）
- **Email 連結網域**：信件中的連結以 `PUBLIC_WEB_URL` 為基底（預設 `http://localhost:3000`）；對外部署請於 `.env` 設為實際站台網址
- **失敗語義**：逐使用者隔離（同 `expiry-scan`），錯誤記於 `GET status` 的 `last_run.result.errors`；已寫入的月報保留，重跑即可補齊

---

## 行為語義（`report.weekly`）

- **期間**：每次執行生成**上一個完整 ISO 週**（週一 00:00 至週日 24:00，Asia/Taipei）。週一執行 → 前一週；週間補跑仍生成「最近一個已結束的完整週」，不會把進行中的當週算進來；不提供指定週的 backfill
- **資格**：帳號啟用中、`/settings/reports` 的「每週摘要」開啟（**預設關閉**，opt-in），且至少 1 件可見（未刪除）物品；不符者整週跳過（不建列）
- **範圍**：與月報相同——本人可見的物品（含同群組共享）；viewer 亦會收到
- **冪等**：`UNIQUE(user_id, period)`——同一使用者同一週僅一列（key 如 `2026-W42`）；重跑、跨日補跑都不會重複建列或重複發送
- **空週**：期間內沒有任何動態時仍建立週報列（詳情頁標示「本週無動態」），但**不發通知、不寄 Email**
- **交付**：站內通知 `report_ready`（標題「週報已生成：`2026 年 10 月 12–18 日`」、deep link 至 `/reports/{id}`）＋Email（zh-TW／en 依使用者偏好語言；純文字 fallback）；Email 尊重「設定 → 通知偏好」的 `report_ready → Email` 與 `/settings/channels` 綁定，寄送失敗不影響站內通知（fail-soft）
- **與月報獨立**：兩個開關各自生效；同時開啟會各收到一份。`/reports` 清單混合顯示兩種報表，以「週報」徽章與日期範圍區分，排序為 `generated_at` 新到舊
- **失敗語義**：逐使用者隔離，錯誤記於 `GET status` 的 `last_run.result.errors`；已寫入的週報保留，重跑即可補齊

---

## 行為語義（`line-group-digest`）

- 對象是已綁定 LINE 群組、且推播設定不是「關閉」的家庭群組；「每週一」只在週一（Asia/Taipei）送出
- 內容為該家庭群組共享物品的即將到期、低庫存與待採買，各區塊最多 5 筆；不含私人物品、成本與備註
- 三個區塊都沒有項目時不推播；內容與上次相同時約 6.5 天內不重送
- 送出前查詢官方帳號的剩餘額度與群組人數，額度不足時略過，並把結果記在該群組的最近狀態
- 每個群組各自處理，單一群組失敗不影響其他群組；下個推播時間會再試
- 沒有設定 `LINE_CHANNEL_ACCESS_TOKEN` 或沒有任何綁定時，job 正常結束、不做事
- 尚未對真實的 LINE 平台驗證推播與額度查詢

## 疑難排解

| 症狀 | 可能原因 | 處置 |
|------|----------|------|
| `401` | Token 無效、被刪除或未帶 `Authorization` | 於 `/settings/tokens` 重新建立 |
| `403` | Token 所屬帳號不是管理員 | 以管理員帳號建立 Token（全新安裝的第一個帳號即為管理員） |
| `404` | `job_name` 拼錯 | 目前有 `expiry-scan`、`report.monthly`、`report.weekly`、`notification-digest` 與 `line-group-digest` |
| 報表只建了列、沒有任何通知／Email | 該期間沒有動態（空月／空週只建列不通知） | 開報表詳情頁確認是否標示「本月無動態」／「本週無動態」 |
| 報表完全沒有列 | 對應報表開關關閉、帳號停用，或沒有任何可見物品 | 於 `/settings/reports` 確認「每月報表」／「每週摘要」開關（使用者本人可自行切換；週報預設關閉） |
| Email 報表的連結網域不對 | `PUBLIC_WEB_URL` 未設（預設 `http://localhost:3000`） | 於 `.env` 設定實際站台網址後執行 `docker compose up -d`（報表由 `scheduler` 寄出，API 與排程器都要重建） |
| 站內完全沒有提醒 | 使用者關閉了站內偏好；或該使用者沒有符合門檻的批次 | 檢查 `/settings/notifications` 與物品到期日 |
| 站內有、Email 沒有 | `expiring_soon`／`expired` 的 Email 預設為關 | 於 `/settings/notifications` 開啟 |
| Email／LINE／Telegram／推播沒收到 | 管道未綁定 | 於 `/settings/channels` 完成綁定 |
| 設定頁出現停跑警示 | `scheduler` 容器未執行或設了 `SCHEDULER_ENABLED=false`；改用外部排程時則是 cron 未設定或主機時區錯誤 | `docker compose ps scheduler`、`docker compose logs scheduler`；以 `scheduler.py --run expiry-scan` 手動觸發驗證 |
| 家庭 LINE 群組沒有收到摘要 | 群組推播設為關閉、沒有需要提醒的項目、內容與上次相同，或本月額度不足 | 在家庭群組頁的「LINE 群組」查看最近一次的結果；`GET /api/jobs/line-group-digest/status` 查看執行紀錄 |
| 排程器日誌出現「已註冊但沒有排程」 | 新增了 job 卻沒加進排程表 | 在 `apps/api/scripts/scheduler.py` 的 `build_plans()` 加入 |
| 提醒重複 | 幾乎不會：同（批次 × 級別 × 日期）有唯一鍵防護 | 若仍發生請回報，附 `GET status` 的 `last_run.result` |
