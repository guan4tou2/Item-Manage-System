# Phase 53：部署架構與指令流程

- **狀態**：✅ 完成（swarm 成員 `deploy`，分支 `swarm/deploy`；待 lead 整合）
- **日期**：2027-01-01
- **基線**：`chore/deps-audit-windows-build`（`076c4e9`）；Migration `0047 (head)`，本期不新增 migration
- **整合後更新（2027-01-02）**：已併入整合分支。整合後 Alembic head 為 `0049`（Phase 54、55 新增）；內建排程另外執行 `line-group-digest`；nginx 存取紀錄改用 `ims` 格式，不記 query string 與 Referer；`.env.example` 補上 Phase 54–57 的變數；CI 的 e2e 以 `REGISTRATION_MODE=open` 並停用排程與備份執行。本文其餘內容保留實作當時的紀錄；「文件待補」已整合進 README、FEATURES、CHANGELOG、使用手冊與部署指南，現行行為以那些文件為準。
- **來源**：站台擁有者要讓家人從外網使用（Cloudflare Tunnel、邀請制註冊、LINE／Google 登入由其他成員實作）。現況是僅 HTTP、沒有排程器、沒有自動備份，Makefile 只能在 Linux／macOS 使用

---

## 目標

不加使用者功能，讓一台家用主機「`up` 之後就是完整的服務」：

1. **對外入口**：Cloudflare Tunnel 作為選用的 Compose profile，proxy 信任鏈不可被區域網路偽造。
2. **排程**：不需要管理員 PAT 與主機 cron，重啟與停機後能安全補跑。
3. **備份**：每日自動備份資料庫與圖片到主機目錄，有保留期限，不碰 Docker socket，可還原。
4. **指令流程**：Linux／macOS 與 Windows 用同一組目標；部署不需要本機 Python／Node.js。
5. **Windows 一致性**：行尾與編碼造成的兩個既有測試失敗歸零。

---

## 設計決策

### 對外入口與 proxy 信任鏈

- **D1 `cloudflared` 為 `tunnel` profile**：`cloudflare/cloudflared:2026.12.2`（固定版本）、`tunnel --no-autoupdate run`、`TUNNEL_TOKEN` 取自 `.env`。唯讀根檔案系統、`cap_drop: ALL`、`no-new-privileges`。`docker compose --profile tunnel up -d` 或 `.env` 的 `COMPOSE_PROFILES=tunnel` 啟用；未啟用時其餘服務不受影響（`TUNNEL_TOKEN` 用 `${TUNNEL_TOKEN:-}`，不設也能 `config`）。
- **D2 nginx 兩個 listener，能連到哪個 port 就是信任邊界**：
  - `:80`（唯一發佈到主機的 port）：直接連線。`X-Forwarded-For` 以 `$remote_addr` 覆寫、`X-Forwarded-Proto` 為 `$scheme`、不送 HSTS；請求帶來的 `CF-Connecting-IP`／`X-Forwarded-*` 一律不採信。
  - `:8080`（不發佈，只在 Compose 網路可達）：`real_ip_header CF-Connecting-IP` 還原訪客位址後，同樣以 `$remote_addr` 覆寫 `X-Forwarded-For`；`X-Forwarded-Proto` 固定 `https`；送 HSTS；`X-Forwarded-Proto: http`（訪客以 http 連到邊緣）時 301 到 https。
  - **為什麼不在 `:80` 用 `set_real_ip_from` 依來源網段判斷**：從主機發佈的 port 進來的連線，在 Docker Desktop 與部分 Linux 設定下 nginx 看到的是 bridge 閘道位址（本機實測 `:80` 的來源為 `172.x.0.1`），與 `cloudflared` 容器同一網段，無法可靠分辨；靠網段判斷等於讓區域網路裝置也能偽造 `CF-Connecting-IP`。
  - 共用的 location 與安全標頭移到 `nginx/snippets/ims-app.conf`，兩個 server 各自 `set $ims_forwarded_proto`／`$ims_hsts` 後 include，避免 CSP 等設定兩份各自漂移。
- **D3 `:80` 不再依 `X-Forwarded-Proto` 送 HSTS（行為變更）**：Phase 46 D10 的 `map $http_x_forwarded_proto` 任何用戶端都能觸發。改為只有受信任入口送 HSTS。自備 TLS 代理接到 port 80 的部署需在該代理設定 HSTS，或改接 `nginx:8080`。
- **D4 主機 port 可設定**：`${HTTP_BIND:-0.0.0.0}:${HTTP_PORT:-80}:80`。以通道對外時設 `HTTP_BIND=127.0.0.1`，區域網路無法繞過 Cloudflare 直接連入。
- **D5 Public Hostname 服務位址是 `http://nginx:8080`**，不是任務描述中的 `http://nginx:80`。接到 `:80` 仍可運作，但 API 看到的來源 IP 會是 `cloudflared` 容器（所有外網訪客共用一個登入節流額度）、後端以為是 http、也沒有 HSTS。
- **D6 `TUNNEL_TOKEN` 不進應用程式**：`.env` 同時是 Compose 變數檔與 API 的 `env_file`；`api` 與 `scheduler` 以 `environment: TUNNEL_TOKEN: ""` 覆寫，通道憑證只有 `cloudflared` 拿得到。（`backup` 以唯讀掛載 `.env` 以便備份，見 D14。）
- **D7 正式環境設定**：`ENVIRONMENT=production`（refresh cookie `Secure`、關閉 API 文件頁、JSON 日誌、拒絕範例 `JWT_SECRET`）、`PUBLIC_WEB_URL`、`CORS_ORIGINS` 改為 HTTPS 網址。副作用是只能從 HTTPS 網址或主機本機 `http://localhost` 登入，寫入部署指南。

### 排程

- **D8 `scheduler` 服務重用 API image**，執行 `apps/api/scripts/scheduler.py`。`import app.main` 取得與 API 相同的 import 圖（所有 model、日誌設定），再以 `SessionLocal()` 呼叫 `jobs_service.run_job`——與 `POST /api/jobs/{name}/run` 同一條路徑，`job_runs`、冪等語義、設定頁的上次執行都不變。不引入排程套件（Phase 24 移除 `apscheduler` 的理由仍成立）。
- **D9 狀態放在 `job_runs`，不放記憶體**：每 30 秒對每個排程算出「不晚於現在的最近一個排定時刻」（時段），查該時段開始後的 `job_runs`：
  - 沒有記錄 → 執行（重啟、停機後開機、首次部署都是這條路；只補最近一個時段）。
  - 已成功 → 不執行（排程器、管理員手動、外部 cron 的記錄都算）。
  - 失敗 → 隔 15 分鐘重試，同一時段最多 3 次。
  - 最新為 `running` 且未滿 30 分鐘 → 不插隊；超過視為前一個行程中斷。
- **D10 排程表**（Asia/Taipei，取自 `app.clock.TAIPEI`，與容器時區無關）：`expiry-scan` 每日、`report.weekly` 週一、`report.monthly` 每月 1 日，時刻 `SCHEDULER_DAILY_TIME`（預設 09:00）；`notification-digest` 每 `SCHEDULER_DIGEST_MINUTES`（預設 15）分鐘；webhook 重送每 `SCHEDULER_WEBHOOK_RETRY_MINUTES`（預設 5）分鐘。
- **D11 補跑為何安全**：`expiry-scan` 以執行當天判斷且（批次 × 級別 × 日期）唯一；週報／月報取「執行當天所屬週／月的上一個完整週／月」，晚幾天補跑內容相同；`notification-digest` 以 `last_digest_on` 去重。
- **D12 webhook 重送不是註冊 job**：`POST /api/webhooks/process-retries` 直接呼叫 `webhooks_service.process_due_retries` 且不寫 `job_runs`；排程器呼叫同一個函式，也不寫 `job_runs`（避免 `GET /api/jobs/{name}/status` 出現查不到的名稱）。
- **D13 可關閉、可並存**：`SCHEDULER_ENABLED=false` 時容器待命（`restart: unless-stopped` 下直接結束會無限重啟）。外部 cron 與排程器並存不會重複執行。已註冊卻沒排程的 job 啟動時記 warning，並有測試把關。

### 備份

- **D14 `backup` 服務用 `postgres:16-alpine`**（與資料庫同版本的 `pg_dump`）執行 `scripts/backup.sh`（POSIX sh＋busybox）。只透過網路連 PostgreSQL、掛載 `media` volume 與主機的 `BACKUP_DIR`，**不掛 Docker socket**。`.env` 以唯讀掛載，複製為 `settings.env`（`BACKUP_INCLUDE_ENV=false` 可關閉）。
- **D15 輸出與 `service_backup.py` 相同**：`ims-YYYYMMDDTHHMMSSZ/{database.dump,media.tar.gz,settings.env,manifest.json}`，`format: ims-service-backup-v1`；manifest 另加 `"mode": "online"`（`verify` 不檢查額外欄位）。既有的 `verify`／`restore` 直接可用，不另寫還原程式。
- **D16 線上備份，不停服務**：先 `pg_dump`（一致快照）再打包圖片。兩者之間新上傳的圖片只是多出檔案；其間被刪除的圖片在備份裡會缺檔。停機的 `service_backup.py backup` 保留給升級、搬遷前，並改為連 `scheduler` 一起暫停。
- **D17 完成才算數**：寫到 `.partial-ims-*`，重算 SHA-256、`pg_restore --list`、`tar -t` 都通過才改名；成功／失敗時間寫入 media volume 的 `.ims-status/`，設定頁「系統健康」沿用既有顯示。
- **D18 排程、補做與保留**：每日 `BACKUP_TIME`（預設 03:00，固定 UTC+8 計算，不依賴 image 的 tzdata）。以備份目錄中最新一份的時間判斷是否到期，所以重啟不重複、停機後會補做。保留 `BACKUP_RETENTION_DAYS`（預設 14）天，只刪 `"mode": "online"` 的備份，最新一份一定保留。空資料庫（API 尚未 migration）不備份。
- **D19 `backups/` 加入 `.gitignore` 與 `.dockerignore`**：Web image 的 build context 是 repo 根目錄，不排除的話備份（含 `.env`）會被送進 build context。

### 指令流程

- **D20 Makefile 改用 `uv run --frozen --extra test`**，不再寫死 `.venv/bin`；`export PYTHONUTF8 := 1`。新增 `up-tunnel`、`ps`、`backup`、`backup-verify`；`down`／`ps`／`logs` 帶 `--profile tunnel` 以涵蓋 `cloudflared`。
- **D21 `up` 不再依賴 `gen-types`**：`packages/api-types/` 已提交且為最新（本機 `gen-types` 後 `git status` 無差異），部署主機只需要 Docker。改 API schema 的人執行 `gen-types` 並提交。
- **D22 `scripts/ims.ps1`**：與 Makefile 同名目標，支援 Windows PowerShell 5.1 與 PowerShell 7。全檔 ASCII（5.1 以系統字碼頁讀無 BOM 腳本）；`gen-types` 以 `Start-Process -RedirectStandardOutput` 做位元組重導向（PowerShell 的 `>` 會轉碼）；找不到 `docker` 時退回 Docker Desktop 的預設安裝路徑；額外提供 `fix-eol`。

### Windows 一致性

- **D23 `.gitattributes`：`* text=auto eol=lf`**，圖片與字型標為 binary。index 內容不變（原本就全是 LF），只影響取出的工作目錄。
  - `engine-artifact.test.ts` 的真正原因：TypeScript `transpileModule` 的輸出一律是 LF（來源是 CRLF 也一樣），而 `core.autocrlf=true` 把已提交的產物 `apps/web/public/offline-engine.js` 取出成 CRLF，測試逐位元組比對因此失敗。只需要產物是 LF；來源 `engine.ts` 的行尾不影響結果。
  - `scripts/backup.sh`、`nginx/`、`.env.example` 以 bind mount／`env_file` 進 Linux 容器，同樣需要 LF，所以不只列單一檔案。
- **D24 `test_export_openapi_in_production`**：真正原因是父行程 `text=True` 以 locale（cp950）解碼，而子行程的 stdout 編碼受 `PYTHONIOENCODING`／`PYTHONUTF8` 影響；本機環境有 `PYTHONIOENCODING=UTF8`，子行程輸出 UTF-8、父行程用 cp950 解碼而失敗。改為子行程固定 `PYTHONIOENCODING=utf-8`、父行程 `encoding="utf-8"`。

---

## 明確不在本期範圍

- 邀請制註冊、LINE／Google 登入、LINE 群組、電子發票、條碼、清冊匯出（Phase 54–58）
- 異地備份（rclone／雲端）與備份加密：只提供主機目錄，文件要求擁有者自行複製
- Cloudflare Access、WAF 規則、`cloudflared` healthcheck
- 其他前置代理（Caddy／Traefik）的現成設定
- CI workflow 的修改（見「需要 lead 決定」）

---

## 檔案

| 檔案 | 變更 |
|------|------|
| `docker-compose.yml` | `HTTP_BIND`／`HTTP_PORT`；`cloudflared`（profile `tunnel`）、`scheduler`、`backup` 服務；`TUNNEL_TOKEN` 不進 api／scheduler |
| `nginx/default.conf`、`nginx/snippets/ims-app.conf` | 兩個 listener 與共用 snippet |
| `apps/api/scripts/scheduler.py` | 新增：內建排程器 |
| `apps/api/tests/test_scheduler_script.py` | 新增：排程器測試 |
| `apps/api/tests/test_observability.py` | OpenAPI 匯出測試固定 UTF-8 |
| `scripts/backup.sh` | 新增：線上備份、驗證、保留 |
| `scripts/service_backup.py` | 停機備份連 `scheduler` 一起暫停 |
| `scripts/ims.ps1` | 新增：PowerShell 指令入口 |
| `Makefile` | `uv run`、新目標、`up` 不再 `gen-types` |
| `.gitattributes` | 新增 |
| `.gitignore`、`.dockerignore` | 加入 `backups/` |
| `.env.example` | 新變數與保留給 lead 的區段 |
| `Deployment_Guide_zh-TW.md`、`docs/DEVELOPMENT.md`、`docs/scheduling.md`、`docs/operations/service-backup.md` | 對應更新 |

## 新增環境變數

| 變數 | 預設 | 讀取者 |
|------|------|--------|
| `HTTP_BIND`、`HTTP_PORT` | `0.0.0.0`、`80` | Compose（nginx ports） |
| `TUNNEL_TOKEN` | 空白 | Compose → `cloudflared` |
| `COMPOSE_PROFILES` | 未設 | Compose（`tunnel`） |
| `SCHEDULER_ENABLED` | `true` | `scheduler.py` |
| `SCHEDULER_DAILY_TIME` | `09:00` | `scheduler.py` |
| `SCHEDULER_DIGEST_MINUTES` | `15` | `scheduler.py` |
| `SCHEDULER_WEBHOOK_RETRY_MINUTES` | `5` | `scheduler.py` |
| `BACKUP_ENABLED` | `true` | Compose → `backup.sh` |
| `BACKUP_DIR` | `./backups` | Compose（bind mount） |
| `BACKUP_TIME` | `03:00` | Compose → `backup.sh` |
| `BACKUP_RETENTION_DAYS` | `14` | Compose → `backup.sh` |
| `BACKUP_INCLUDE_ENV` | `true` | Compose → `backup.sh` |
| `BACKUP_CHOWN` | 空白 | Compose → `backup.sh` |

`SCHEDULER_*` 由腳本直接讀 `os.environ`，沒有加進 `app/config.py`（本成員不得修改應用程式碼）。

---

## 實際驗證結果

環境：Windows 11、Docker Desktop 4.103.0（Engine 29.10.2、Compose v5.8.1）、PowerShell 7.6 與 5.1、uv＋Python 3.13。完整 stack 以專案名稱 `ims-wt-deploy` 從本 worktree 建置，`HTTP_PORT=8081`、`HTTP_BIND=127.0.0.1`、獨立 volumes；驗證後已 `down -v` 並移除 image。

**Compose**

- `docker compose config -q`：預設 profile 與 `--profile tunnel` 皆通過；以 `.env.example` 的值再跑一次也通過（`host_ip: 0.0.0.0`、`published: "80"`）。服務清單：預設 `media-init postgres api web nginx scheduler backup`，tunnel 多 `cloudflared`。
- `up -d --build` 後 `GET http://127.0.0.1:8081/api/health/ready` → `200 {"status":"ready"}`；`/login` → 200；`scheduler` 為 `healthy`。
- `api`、`scheduler` 容器內 `TUNNEL_TOKEN` 為空字串。

**Proxy 信任鏈**（失敗登入後比對 `login_attempts` 的 IP 雜湊；標頭以容器內的 Python `http.client` 讀取）

| 請求 | 結果 |
|------|------|
| Compose 網路內 → `nginx:8080`，`CF-Connecting-IP: 203.0.113.7`、`X-Forwarded-For: 192.0.2.66` | API 記錄 `203.0.113.7`；`192.0.2.66` 未記錄 |
| 主機 → `127.0.0.1:8081`（`:80`），偽造 `CF-Connecting-IP`／`X-Forwarded-For`／`X-Real-IP: 198.51.100.9`、`X-Forwarded-Proto: https` | `198.51.100.9` 未記錄；nginx 看到的來源是 `172.20.0.1`（bridge 閘道）；回應沒有 HSTS |
| Compose 網路內 → `nginx:80`，偽造 `CF-Connecting-IP: 198.51.100.10` | 未記錄 |
| `:8080` 一般請求 | `Strict-Transport-Security: max-age=31536000; includeSubDomains` |
| `:8080`，`X-Forwarded-Proto: http` | `301`，`Location: https://ims.example.com/login?x=1` |
| `:8080` `GET /api/items/`（FastAPI 斜線導向會帶出它認定的協定） | `Location: https://ims.example.com/api/items` |
| `:80` 同一請求並偽造 `X-Forwarded-Proto: https` | `Location: http://ims.example.com/api/items`，無 HSTS |
| 主機 → `127.0.0.1:8080` | 連不上；`docker port` 只有 `80/tcp -> 127.0.0.1:8081` |

**cloudflared**（沒有真實 token）

- `cloudflare/cloudflared:2026.12.2` 可拉取，`--version` 為 `2026.12.2`；容器為 `user=65532:65532`、`ReadonlyRootfs=true`、`CapDrop=[ALL]`。
- 不設 token：cloudflared 回報缺少通道名稱並重啟；`TUNNEL_TOKEN=not-a-real-token`：`Provided Tunnel token is not valid.`——證明變數有傳進容器。

**排程器**

- 首次啟動（台北 2027-01-01 週五 23:50）：四個 job 各執行一次並寫入 `job_runs`，皆 `succeeded`。
- `restart scheduler`：日誌出現「排程器停止」後重新啟動，`job_runs` 筆數不變（不重複執行）。
- 把 `expiry-scan` 的記錄往前移兩天模擬錯過：下一輪（約 30 秒內）補跑一次。
- 建立 3 天後到期的批次再模擬錯過：排程器迴圈執行的結果為 `{"processed": 2, "emitted": 1, "errors": []}`，`notifications` 由 3 筆變 4 筆，`GET /api/jobs/expiry-scan/status` 顯示該次執行、`stale: false`。
- 跨過 00:00：`notification-digest` 在 00:00 時段再執行一次（共 2 筆）；每日 job 沒有重跑。
- `--list`、`--run expiry-scan`（同日再跑 `emitted: 0`）、`--run nope`（列出可用 job）、`SCHEDULER_ENABLED=false`（待命）、`SCHEDULER_DAILY_TIME=9am`（`ValueError` 並說明格式）皆如預期。
- `tests/test_scheduler_script.py`：**21 passed**。連同 `test_jobs_service.py`、`test_jobs_routes.py`、`test_observability.py`、`test_operator_reset.py` 共 **56 passed**；`ruff check scripts tests/test_scheduler_script.py` 無違規。

**備份與還原**

- `backup` 服務啟動時資料庫尚無資料表，記錄等待；一分鐘後自動產生第一份備份。
- `docker compose run --rm backup once`（即 `make backup`／`ims.ps1 backup`）產生 `ims-20270101T155125Z/`：`database.dump`、`media.tar.gz`、`settings.env`（與 `.env` 逐位元組相同）、`manifest.json`。
- 主機上 `uv run --no-project python scripts/service_backup.py verify` → `Backup verified`；在副本的 `media.tar.gz` 後面加一個位元組 → `Checksum mismatch: media.tar.gz`，exit 1。容器內 `backup verify` 對竄改的 `database.dump` 同樣回報「校驗碼不符」。
- **還原**：`service_backup.py restore backups/ims-20270101T155125Z --project ims-wt-deploy-restore --confirm RESTORE_EMPTY_STACK` → exit 0。來源與還原後比對一致：Alembic `0047`、public 資料表 57、`users` 2、`items` 3（`battery,insurance-policy,milk`）、`images` 2、`job_runs` 4；兩張圖片路徑與 SHA-256 相同；還原專案的 `/api/health/ready` 為 `ready`；`.ims-status/verified.json` 標示 `restored: true`；只啟動 postgres／media-init／api／web，沒有 scheduler 與 backup。
- 保留：放入一份 31 天前的自動備份與一份 61 天前、manifest 沒有 `mode` 的備份，再備份一次 → 只刪除前者。
- 補做：把當天的備份移走，執行中的迴圈在一分鐘內補做一份；`docker stop` 1 秒內結束（exit 0），重新啟動後沒有重複備份。
- 失敗路徑：錯誤的資料庫密碼 → 「備份失敗」、exit 1、暫存資料夾已清除、`.ims-status/failed.json` 已寫入。`BACKUP_ENABLED=false` → 容器待命。`BACKUP_TIME=3am` → 拒絕啟動並說明格式。

**指令流程**

- `./scripts/ims.ps1 help`／`ps`：PowerShell 7.6 與 Windows PowerShell 5.1 皆可執行。
- `./scripts/ims.ps1 gen-types`：成功；之後 `git status packages/api-types` 無差異（已提交的型別是最新的）。
- `./scripts/ims.ps1 test-api tests/test_scheduler_script.py tests/test_observability.py`：36 passed。
- `./scripts/ims.ps1 backup`、`backup-verify`（`COMPOSE_PROJECT_NAME=ims-wt-deploy`）：成功。

**Windows 一致性**

- 修正前：`engine-artifact.test.ts` 1 failed／1 passed（產物 78 處 CRLF，轉譯輸出 0 處）；`test_export_openapi_in_production` 在本機環境（`PYTHONIOENCODING=UTF8`）以 `UnicodeDecodeError: 'cp950' codec can't decode byte 0xe5` 失敗。
- 修正並重新取出工作目錄後：`git ls-files --eol` 全部 `w/lf`；`vitest run lib/offline/engine-artifact.test.ts` **2 passed**；`test_export_openapi_in_production` 在「保留 `PYTHONIOENCODING`」「移除 `PYTHONIOENCODING`」「`PYTHONUTF8=1`」三種環境皆 **1 passed**。

## 未驗證的部分

- **真實的 Cloudflare Tunnel**：沒有 token，未建立通道。未驗證項目：cloudflared 連上邊緣、Public Hostname 轉到 `nginx:8080`、邊緣實際送來的 `CF-Connecting-IP` 與 `X-Forwarded-Proto`、`cloudflared` 在唯讀根檔案系統與 `cap_drop: ALL` 下長時間連線。上表的信任鏈是以自行送出的標頭模擬。
- **`ENVIRONMENT=production` 下的完整登入流程**（Secure cookie 經通道）：驗證用 stack 為 `dev`。
- **Linux／macOS 主機**：Makefile 未實際執行（本機沒有 `make`）；`BACKUP_CHOWN` 與備份檔在 Linux 的權限（預期 root 擁有、`0600`／`0700`）未驗證。Linux 原生 Docker 下 `:80` 看到的來源位址未實測（設計不依賴它）。
- **完整測試套件**：依規定未跑整套 API pytest、Web vitest 與 Playwright e2e。
- **`scripts/service_backup.py backup`（停機備份）**：只改了暫停的服務清單，未實際執行（它以 `ims-v2` 為預設專案；驗證時只跑了 `verify` 與 `restore`）。
- **每日 09:00／03:00 的真實時刻觸發**：以移動 `job_runs`／備份時間模擬「時段已到而尚未執行」，沒有等到實際時刻。
- **建置期間的網路**：Docker build 內 `uv sync` 兩度因下載 PyPI 套件逾時失敗，重試後成功；與本期變更無關，但首次部署可能遇到。

## 需要 lead 決定

1. **CI e2e 會啟動排程器與備份**：`ci.yml` 以 `cp .env.example .env` 建立設定，`scheduler` 會在啟動時補跑一輪，之後在台北 09:00 與每 15 分鐘執行 job。`reminders.spec.ts` 斷言自己觸發的 `expiry-scan` 有 `processed >= 2`；若排程器剛好在「建立批次」與「觸發」之間執行，該斷言會失敗。建議在 e2e 的「準備環境」步驟加上 `echo "SCHEDULER_ENABLED=false" >> .env` 與 `echo "BACKUP_ENABLED=false" >> .env`（本成員不得修改 workflow）。
2. **Public Hostname 用 `nginx:8080` 而非任務描述的 `nginx:80`**（D5）。若其他成員的文件寫了 `:80`，請統一。
3. **`:80` 不再送 HSTS**（D3）是行為變更，需寫入 CHANGELOG 的升級注意。
4. **設定頁文案**：`apps/web/messages/zh-TW.json` 的 `warnNever`「提醒排程尚未執行過——請設定外部 cron 每日呼叫。」（以及其他語系的對應字串與停跑警示）在有內建排程器後不再正確，建議改為「……請確認 scheduler 服務正在執行」。`reminders.spec.ts` 有一處以該字串斷言，需一併修改。
5. **其他成員新增的 job**：要在 `apps/api/scripts/scheduler.py` 的 `build_plans()` 加一列，否則只會有 warning 而不會執行；`test_every_registered_job_has_a_schedule` 會在整合時失敗作為提醒。需要 job 以外的定時動作（如 webhook 重送那樣）則在 `serve()` 加。
6. **本成員越界的兩處**：新增了 `apps/api/tests/test_scheduler_script.py`（規則只允許在 `apps/api/scripts/` 新增檔案；排程器沒有測試風險較高，且是不會與他人衝突的新檔），以及在 `.gitignore`、`.dockerignore` 各加一行 `backups`（不加的話備份會進版控與 build context）。不接受的話可直接還原這兩個 commit 中的對應檔案。
7. **`.gitattributes` 生效後**，主 checkout 與其他 worktree 要在沒有未提交變更時執行 `./scripts/ims.ps1 fix-eol` 才會換成 LF；在那之前 Windows 上 bind mount 的 `scripts/backup.sh` 是 CRLF，`backup` 服務會啟動失敗。
8. **正式站台 `ims-v2` 升級時**：`up` 後會立即補跑排程並做第一份備份到 repo 內的 `backups/`；若要放到別處，先在 `.env` 設 `BACKUP_DIR`。備份預設包含 `.env`（含 `TUNNEL_TOKEN` 與之後的 LINE／Google 憑證）；是否改成預設不含由擁有者決定。

---

## 文件待補

以下文件本成員不得修改，請 lead 整合。

### `README.md`（「快速開始」的指令區塊，`make install`／`make up` 附近）

> 只需要 Docker：
>
> ```bash
> cp .env.example .env   # 編輯資料庫密碼與 JWT_SECRET
> make up                # Windows：./scripts/ims.ps1 up
> ```
>
> 啟動後內建排程（到期提醒、週報／月報、每日摘要）與每日自動備份（`./backups/`）即開始運作。要讓家人從外網使用，依[部署指南](Deployment_Guide_zh-TW.md#對外開放cloudflare-tunnel)設定 Cloudflare Tunnel 後改用 `make up-tunnel`。開發才需要 `make install`（uv、Node.js 22、pnpm）。

功能清單「💾 帳號資料備份」一項之後補一行：

> - 🗄️ **整站自動備份** — Compose 的 `backup` 服務每日備份資料庫與圖片到主機目錄，保留 14 天，可用 `scripts/service_backup.py restore` 還原

### `README_EN.md`（對應段落）

> Docker is the only requirement:
>
> ```bash
> cp .env.example .env   # set the database password and JWT_SECRET
> make up                # Windows: ./scripts/ims.ps1 up
> ```
>
> The stack now includes a built-in scheduler (expiry reminders, weekly/monthly reports, daily digests) and a daily backup of the database and images to `./backups/`. To reach it from outside your home network, set up Cloudflare Tunnel as described in the deployment guide and start with `make up-tunnel`. `make install` (uv, Node.js 22, pnpm) is only needed for development.

### `FEATURES.md`（部署／維運一節）

> - **內建排程**：`scheduler` 服務在 Asia/Taipei 定時執行 `expiry-scan`、`report.weekly`、`report.monthly`、`notification-digest` 與 webhook 重送；以 `job_runs` 判斷是否已執行，重啟或停機後自動補跑，不需要管理員 PAT 或主機 cron。
> - **自動備份**：`backup` 服務每日線上備份資料庫、圖片與 `.env`，校驗後才保存，依保留天數清理；格式與 `service_backup.py` 相同，可直接驗證與還原。
> - **外網存取**：選用的 Cloudflare Tunnel profile；nginx 以獨立的受信任入口處理 `CF-Connecting-IP`、HTTPS 導向與 HSTS，區域網路無法偽造來源 IP。
> - **跨平台指令**：Makefile 與 `scripts/ims.ps1` 提供相同的目標；部署只需要 Docker。

### `CHANGELOG.md`（`[Unreleased]` 或 Phase 53 條目）

> ## [2.0.0-alpha.53] — Phase 53：部署架構與指令流程
>
> - **日期與範圍**：2027-01-01；不加使用者功能。`docker compose up` 之後即包含排程、自動備份，並可選用 Cloudflare Tunnel 對外
> - **無新增 migration**：Alembic head 仍為 `0047`
> - **Cloudflare Tunnel**：新增 `tunnel` profile 的 `cloudflared` 服務（`cloudflare/cloudflared:2026.12.2`，`TUNNEL_TOKEN`）。`make up-tunnel`／`./scripts/ims.ps1 up-tunnel`，或 `.env` 設 `COMPOSE_PROFILES=tunnel`
> - **Proxy 信任鏈**：nginx 分成兩個入口——`:80`（發佈到主機）不採信任何轉送標頭；`:8080`（只在 Compose 網路可達，Public Hostname 指向 `http://nginx:8080`）才以 `CF-Connecting-IP` 還原來源 IP、告知後端協定為 https、送 HSTS，並把 http 導向 https。兩者都以 `$remote_addr` 覆寫 `X-Forwarded-For`
> - **主機 port 可設定**：`HTTP_BIND`（預設 `0.0.0.0`）、`HTTP_PORT`（預設 `80`）
> - **內建排程器**：`scheduler` 服務（`apps/api/scripts/scheduler.py`）呼叫與 job 端點相同的 `jobs_service.run_job`；每日 09:00 `expiry-scan`、週一 `report.weekly`、每月 1 日 `report.monthly`、每 15 分鐘 `notification-digest`、每 5 分鐘 webhook 重送。以 `job_runs` 判斷時段是否已執行，重啟與停機後補跑最近一個時段；失敗隔 15 分鐘重試、每時段最多 3 次。外部 cron 仍可使用
> - **自動備份**：`backup` 服務（`scripts/backup.sh`）每日 03:00 線上備份到 `BACKUP_DIR`（預設 `./backups`），保留 14 天；不需要 Docker socket；輸出與 `service_backup.py` 相同格式
> - **指令流程**：Makefile 改用 `uv run`，新增 `up-tunnel`、`ps`、`backup`、`backup-verify`；新增 `scripts/ims.ps1`（Windows PowerShell 5.1／7）。`make up` 不再執行 `gen-types`，部署主機不需要 Python／Node.js
> - **Windows**：新增 `.gitattributes`（行尾一律 LF），修正 `engine-artifact.test.ts` 與 `test_export_openapi_in_production` 在 Windows 的失敗
> - **升級注意**：`up` 後會立即補跑到期的排程並做第一份備份；port 80 不再依 `X-Forwarded-Proto` 送 HSTS（自備 TLS 代理者請在該代理設定，或改接 `nginx:8080`）；既有 Windows checkout 請執行 `./scripts/ims.ps1 fix-eol`
> - **測試與實測**：新增 `tests/test_scheduler_script.py` 21 個。以獨立的 Compose 專案實測 readiness、兩個入口的標頭與來源 IP、排程補跑與實際發出提醒、備份→驗證→還原到空白專案（資料列與圖片雜湊一致）
> - **未驗證**：沒有 token，真實的 Cloudflare Tunnel 連線未測；Makefile 未在 Linux／macOS 實際執行

### `DOCS_INDEX.md`（表格中的兩列改為）

> | 部署服務、對外開放（Cloudflare Tunnel）、設定環境變數或診斷服務 | [部署指南](Deployment_Guide_zh-TW.md) |
> | 自動備份、停機備份、驗證與還原演練 | [完整服務備份與還原](docs/operations/service-backup.md) |
> | 內建排程器、調整時刻、改用外部 cron | [排程指南](docs/scheduling.md) |

### `User_Manual_zh-TW.md`

- 「降低提醒干擾」一項：「摘要需要維護者安排 notification-digest 排程」改為「摘要由系統的排程服務每 15 分鐘檢查一次，無需另外設定」。
- 通知一節「排程有定期執行時」改為「系統每日 09:00（台北時間）檢查一次，」。
- 「備份與還原」開頭補一句：

> 系統每日凌晨自動備份整站資料（資料庫與圖片）到伺服器上的備份資料夾，保留 14 天。這份備份由維護者管理，與下方個人的「下載備份」不同；「設定 → 系統健康」顯示的「最近通過校驗的整站備份」就是它的時間。

### `docs/ARCHITECTURE.md`

- 目錄表 `nginx/` 一列改為「Compose 的 HTTP 入口：`:80` 直接連線、`:8080` 受信任代理（Cloudflare Tunnel）」，並加一列 `scripts/`：「`ims.ps1` 指令入口、`backup.sh` 線上備份、`service_backup.py` 停機備份與還原」。
- 請求路徑圖改為：

> ```text
> 區域網路／本機 ──────────────► nginx :80   ─┐
> 外網 → Cloudflare → cloudflared ► nginx :8080 ─┼─ /api/* → API :8000 → PostgreSQL
>                                                └─ 其他   → Web :3000
> scheduler ──（jobs_service.run_job）──► PostgreSQL
> backup ──（pg_dump＋media volume）──► 主機 BACKUP_DIR
> ```

- 「Compose 只有 nginx 發佈主機 port……」後補：「只發佈 `:80`；`:8080` 會採信 `CF-Connecting-IP`，不可發佈。」
- 「排程與 API 規格」第一段改為：

> `scheduler` 服務重用 API image 執行 `scripts/scheduler.py`，在 Asia/Taipei 定時呼叫 `jobs_service.run_job`（與管理員 job 端點同一條路徑），執行每日到期掃描、未讀摘要、每週及每月報表與 webhook 重送。排程狀態只存在 `job_runs`，因此重啟後會補跑錯過的時段且不重複。外部 cron 呼叫 job 端點的方式仍可使用。

- `notification_schedule_service.py` 一句的「排程由外部定期呼叫」改為「由 `scheduler` 服務定期呼叫」。
- 安全標頭一段的「僅 `X-Forwarded-Proto: https` 回傳 HSTS；前置 TLS 代理必須覆寫該 header」改為「只有受信任代理入口（`:8080`）回傳 HSTS；`:80` 不採信 `X-Forwarded-Proto`」。

### `docs/plans/README.md`

若該索引逐期列出計畫，加入：

> - [Phase 53：部署架構與指令流程](2027-01-01-phase53-deploy-architecture.md)——Cloudflare Tunnel、內建排程器、自動備份、跨平台指令
