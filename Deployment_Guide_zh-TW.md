# 部署指南（v2）

部署入口為根目錄 `docker-compose.yml`：

| 服務 | 用途 |
|------|------|
| `nginx` | HTTP 入口。`/api/` 轉送 API，其餘轉送 Web。主機只發佈容器內的 `:80` |
| `web`、`api`、`postgres` | Next.js、FastAPI、PostgreSQL 16 |
| `scheduler` | 內建排程：到期提醒、週報／月報、每日摘要、webhook 重送（見[排程](#排程)） |
| `backup` | 每日線上備份到主機目錄（見[自動備份](#自動備份)） |
| `cloudflared` | 選用，`tunnel` profile：以 Cloudflare Tunnel 對外提供 HTTPS（見[對外開放](#對外開放cloudflare-tunnel)） |

## 建置與啟動

部署主機只需要 Docker（含 Compose v2）。TypeScript 型別 `packages/api-types` 已隨版本庫提交，建置時不需要本機的 Python 或 Node.js。

Linux／macOS：

```bash
# 在 repo 根目錄
cp .env.example .env
# 依下表編輯 .env，勿直接使用範例密碼與 secret
make up
# http://localhost/
make ps
```

Windows（沒有 `make`；PowerShell 5.1 或 7 皆可）：

```powershell
Copy-Item .env.example .env
# 編輯 .env 後
./scripts/ims.ps1 up
./scripts/ims.ps1 ps
```

`scripts/ims.ps1` 與 Makefile 的目標名稱相同；`./scripts/ims.ps1 help` 列出全部。常用：

| 目標 | 作用 |
|------|------|
| `up` | 建置並啟動（不含通道） |
| `up-tunnel` | 建置並啟動，包含 Cloudflare Tunnel |
| `down` | 停止全部服務（含通道），保留 volumes |
| `ps`、`logs` | 狀態與日誌 |
| `backup`、`backup-verify` | 立即備份一次、驗證最新一份備份 |

想讓 `up` 固定帶上通道，在 `.env` 設 `COMPOSE_PROFILES=tunnel`，之後 `up` 與手動的 `docker compose up -d` 都會啟動 `cloudflared`。

**升級家庭版前請先做完整備份。** 遷移 `0035` 將既有物品的家庭欄位留空。升級後，家人看不到先前依群組自動顯示的物品，擁有者須在物品詳情的「分享範圍」逐件指定家庭。後續遷移加入庫存異動、採買和家庭提醒。降版會移除新欄位及紀錄，請用升級前的完整備份復原。

`up` 執行 `docker compose up -d --build`；修改過 API schema 的開發者需先執行 `gen-types` 並提交（見[開發指南](docs/DEVELOPMENT.md)）。API 容器會先執行 `alembic upgrade head`（目前到 `0047`），成功後才啟動 uvicorn。首次使用從登入頁建立帳號，或直接開啟 `/signup`。註冊成功後進入儀表板。系統尚無管理員時，可在「設定」選「成為首位管理員」。

## 環境設定

| 變數 | 部署時的設定 |
|------|--------------|
| `POSTGRES_DB`、`POSTGRES_USER`、`POSTGRES_PASSWORD` | PostgreSQL 建庫設定；請替換範例密碼 |
| `DATABASE_URL` | `postgresql+asyncpg://帳號:密碼@postgres:5432/資料庫`；與上述設定一致 |
| `JWT_SECRET` | 以 `openssl rand -hex 32` 產生並保密，勿使用範例值 |
| `ENVIRONMENT` | 正式部署設為 `production`。此時 refresh cookie 帶 `Secure`，只能從 HTTPS 網址或主機本機的 `http://localhost` 登入 |
| `LOG_FORMAT`、`LOG_LEVEL` | 格式為 `json`／`text`；dev 預設 text，其餘 json；層級預設 INFO |
| `API_DOCS_ENABLED` | 留空依環境決定：僅 dev 開啟；true／false 明確覆寫文件頁與 schema 路由 |
| `CORS_ORIGINS` | JSON 陣列，例如 `["https://ims.example.com"]` |
| `PUBLIC_WEB_URL` | 實際對外網址，用於 QR 與通知信連結 |
| `AI_MODE` | 正式環境使用 `live`；`stub` 僅允許 dev，非 dev 會拒絕啟動 |
| `GEMINI_API_KEY` | 選填；live AI 辨識需要此 key |
| `WEBHOOK_ALLOW_PRIVATE_HOSTS` | 預設 `false`；只有需要 LAN webhook 時才設為 `true`，仍限制 http／https 且不跟隨 redirect |
| `HTTP_BIND`、`HTTP_PORT` | 主機上的 HTTP 入口，預設 `0.0.0.0`、`80`。以通道對外時設 `HTTP_BIND=127.0.0.1` |
| `TUNNEL_TOKEN`、`COMPOSE_PROFILES` | Cloudflare Tunnel 的 token；`COMPOSE_PROFILES=tunnel` 讓 `up` 固定啟動通道 |
| `SCHEDULER_ENABLED`、`SCHEDULER_DAILY_TIME`、`SCHEDULER_DIGEST_MINUTES`、`SCHEDULER_WEBHOOK_RETRY_MINUTES` | 內建排程，預設 `true`、`09:00`、`15`、`5`；時間為 Asia/Taipei |
| `BACKUP_ENABLED`、`BACKUP_DIR`、`BACKUP_TIME`、`BACKUP_RETENTION_DAYS`、`BACKUP_INCLUDE_ENV`、`BACKUP_CHOWN` | 自動備份，預設 `true`、`./backups`、`03:00`、`14`、`true`、空白 |

API 的 `MEDIA_DIR` 由 Compose 設為 `/app/media` 並掛載 `media` volume。Web 在 Compose 使用相對 API base `/api`；開發展示路由預設關閉，正式部署不要啟用 `ENABLE_DEV_ROUTES`。

選用通知整合另需設定 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`SMTP_FROM`；LINE 使用 `LINE_CHANNEL_ACCESS_TOKEN`，Telegram 使用 `TELEGRAM_BOT_TOKEN`，Web Push 使用 `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_EMAIL`。使用者仍需在設定頁綁定通道與啟用通知偏好。設定的權威來源是 `apps/api/app/config.py`；[環境範例](.env.example) 並未列出所有選用設定。

## 家庭版升級與每日通知

升級至 `0047` 前先做[完整備份](docs/operations/service-backup.md)。個人 JSON 只涵蓋可移轉的個人資料。確認遷移及服務健康後，若要啟用個人每日摘要，請另外依[排程指南](docs/scheduling.md)設定 `notification-digest`。建議每 15 分鐘執行，實際到達時間視排程及使用者時區而定。

## 沒有 SMTP 時復原帳號

在部署主機的專案目錄執行互動式指令，以帳號名稱（不是 Email）指定本人或家人的帳號：

```bash
docker compose exec api python scripts/reset_password.py ACCOUNT_USERNAME
```

終端會要求輸入並重複新密碼（不回顯、不接受命令列密碼參數）；長度須為 8–128 字。成功後會撤銷該帳號先前的瀏覽器登入階段與未使用的郵件重設連結，接著以新密碼登入。此指令只能由有 Docker／伺服器存取權的維護者執行，適合尚未設定 SMTP 或唯一管理員忘記密碼的家庭。

## 對外開放：Cloudflare Tunnel

`cloudflared` 容器主動連到 Cloudflare，主機不需要開放任何連入 port，也不需要固定 IP 或自備憑證；訪客到 Cloudflare 邊緣是 HTTPS。需要一個 DNS 由 Cloudflare 代管的網域。

### 一、在 Cloudflare 儀表板（由站台擁有者操作）

介面名稱可能隨改版略有不同。

1. 進入 **Zero Trust → Networks → Tunnels**，選 **Create a tunnel**，類型選 **Cloudflared**，取一個名稱（例如 `ims-home`）。
2. 在安裝頁選 **Docker**。頁面會顯示一行 `docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token eyJ...`。**不要執行它**，只複製 `--token` 後面那一長串。
3. 在 **Public Hostname** 新增一筆：
   - Subdomain／Domain：例如 `ims`＋`example.com`
   - Service：Type 選 **HTTP**，URL 填 **`nginx:8080`**
4. 建議在該網域的 **SSL/TLS → Edge Certificates** 開啟 **Always Use HTTPS**。保持 **Rocket Loader** 關閉（站台的 CSP 不允許載入外部 script）。

服務位址必須是 `nginx:8080`，不是 `nginx:80`；原因見下方[信任邊界](#tls-與-proxy)。

### 二、在部署主機的 `.env`

```dotenv
ENVIRONMENT=production
PUBLIC_WEB_URL=https://ims.example.com
CORS_ORIGINS=["https://ims.example.com"]
TUNNEL_TOKEN=（貼上步驟 2 的 token）
COMPOSE_PROFILES=tunnel
HTTP_BIND=127.0.0.1
```

- `ENVIRONMENT=production`：refresh cookie 加上 `Secure`、關閉 API 文件頁、日誌改 JSON，並拒絕範例 `JWT_SECRET`。**副作用**：之後只能從 `https://ims.example.com`（或主機本機的 `http://localhost`）登入；家人在家裡也改用同一個 HTTPS 網址。
- `PUBLIC_WEB_URL`：QR、通知信與第三方登入回呼網址都以此為準。
- `HTTP_BIND=127.0.0.1`：主機的 port 80 只留給本機維護，區域網路無法繞過 Cloudflare 直接連入。
- `TUNNEL_TOKEN` 等同這條通道的憑證；外流時在儀表板刪除通道重建。Compose 不會把它傳進 API 與排程器的環境變數。預設它會隨 `.env` 進入備份，見[自動備份](#自動備份)。

### 三、啟動與確認

```bash
make up          # Windows：./scripts/ims.ps1 up
docker compose logs cloudflared   # 應出現 Registered tunnel connection
```

瀏覽 `https://ims.example.com` 並登入；回應應帶有 `Strict-Transport-Security`。沒有填 `TUNNEL_TOKEN` 就啟用 `tunnel` profile 時，`cloudflared` 會不斷重啟並在日誌顯示 token 無效，其餘服務不受影響。若通道要停用，移除 `COMPOSE_PROFILES=tunnel` 後 `make down && make up`。

對整個網域套用 Cloudflare Access 之類的額外登入牆之前，先確認站台需要被外部服務直接呼叫的路徑（例如 LINE webhook、第三方登入回呼）已設為例外。

## TLS 與 proxy

nginx 有兩個入口，能連到哪一個就是信任邊界（`nginx/default.conf`）：

| 容器內 port | 誰連得到 | 來源 IP | 轉給後端的協定 | HSTS |
|-------------|----------|---------|----------------|------|
| `80` | 主機發佈的 port（區域網路、本機） | nginx 看到的連線位址 | `http` | 不送 |
| `8080` | 只有 Compose 網路內的容器（`cloudflared`） | `CF-Connecting-IP` | `https` | 送 |

- 兩個入口都以 `$remote_addr`**覆寫**`X-Forwarded-For`，不沿用請求帶來的值；登入節流因此無法被偽造的標頭繞過。
- `:80` 完全不理會請求裡的 `X-Forwarded-Proto`、`CF-Connecting-IP`：區域網路上的裝置送這些標頭不會改變來源 IP，也拿不到 HSTS。
- `:8080` 才會把 `CF-Connecting-IP` 還原成來源 IP，並固定告訴後端協定是 `https`；訪客若以 `http://` 連到 Cloudflare 邊緣，會被導回 `https://`。
- **不要**在 `docker-compose.yml` 的 `ports:` 發佈 `8080`，否則任何連得到主機的人都能偽造來源 IP。
- 不在同一個 port 上用來源網段區分，是因為從主機發佈的 port 進來的連線在 Docker Desktop 與部分 Linux 設定下，nginx 看到的是 bridge 閘道位址，與 `cloudflared` 容器同網段，無法可靠分辨。

若不用 Cloudflare Tunnel 而在主機上自備 TLS 反向代理（Caddy、Traefik 等）接到 port 80：HSTS 與 `https` 導向請在該代理上設定；nginx 不再依 `:80` 收到的 `X-Forwarded-Proto` 送 HSTS。要讓 API 看到真實訪客位址，請把該代理放進同一個 Compose 網路並接到 `nginx:8080`，同時把 `real_ip_header` 改成該代理使用的標頭。API 的 uvicorn 信任 proxy headers，請維持內部網路隔離，不直接公開 API port。

nginx 統一附加 CSP、`Permissions-Policy: camera=(self), microphone=(), geolocation=()` 與既有安全標頭。CSP 限制外送目的地為同源，Next.js 需要的 inline script／style 仍允許；不採 nonce。`/api/docs`／`/api/redoc` 使用的 CDN 與 CSP 不相容，正式站台建議保持關閉。

## Image、健康檢查與日誌

API image 依 `uv.lock` 以 `uv sync --frozen --no-dev` 多階段建置；runtime 不含 uv 與編譯工具，以 uid 10001 執行 migration／uvicorn，包含 scripts、Alembic 與內附字型。`/app/media` 預先建立並賦予寫入權限；若使用既有或 bind mount 的 media，需自行確認 uid 10001 可寫。Web runner 使用 `node` 使用者。

`GET /api/health` 為不碰 DB 的 liveness；`GET /api/health/ready` 執行 `SELECT 1`，成功回 200 `{"status":"ready"}`，失敗回 503 `{"status":"unavailable"}`。Compose API healthcheck 使用 Python 標準函式庫，Web 與 nginx 等待 API healthy。

API 日誌寫至 stderr；JSON 包含 `ts`、`level`、`logger`、`msg`、`request_id`，例外加 `exc`。純 ASGI middleware 為每個請求附加 `X-Request-ID`；合法的傳入值（`[A-Za-z0-9._-]{1,64}`）會沿用，其餘重新產生。Access log 另含 `method`、`path`、`status`、`duration_ms`；不記 query string、body、Authorization 或 cookie，`/api/health*` 不記 access log。uvicorn access log 已關閉，nginx 自身的 access log 設定維持既有行為；營運時亦需管理 nginx 日誌的存取權限與保存期限。

## 排程

`scheduler` 服務隨 `up` 啟動，不需要管理員 PAT 或主機 cron。時間一律為 Asia/Taipei：

| 工作 | 預設時刻 |
|------|----------|
| `expiry-scan`（到期提醒） | 每日 09:00 |
| `report.weekly` | 每週一 09:00 |
| `report.monthly` | 每月 1 日 09:00 |
| `notification-digest`（個人每日摘要） | 每 15 分鐘檢查一次 |
| webhook 失敗重送 | 每 5 分鐘 |

它與 `POST /api/jobs/{job_name}/run` 執行同一段程式，結果寫入 `job_runs`，設定頁的「提醒排程」照常顯示上次執行。是否已執行以 `job_runs` 判斷，所以重啟容器或主機關機後開機，會補跑最近一個錯過的時段，而且同一時段不會重複執行。

```bash
docker compose logs scheduler
docker compose exec scheduler python scripts/scheduler.py --list              # 排程與上次執行
docker compose exec scheduler python scripts/scheduler.py --run expiry-scan   # 立即執行一次
```

調整時刻、停用或改用外部 cron，見[排程文件](docs/scheduling.md)。

## 自動備份

`backup` 服務每日 03:00（Asia/Taipei）把資料庫、圖片與 `.env` 備份到主機的 `BACKUP_DIR`（預設 repo 內的 `./backups/`，已列入 `.gitignore`），保留 14 天，且一定保留最新一份。第一次啟動、或錯過排定時刻後啟動時會立即補做。它只連資料庫並掛載 volume，不需要 Docker socket，備份時服務不中斷。

```bash
make backup          # 立即備份一次；Windows：./scripts/ims.ps1 backup
make backup-verify   # 驗證最新一份
```

備份放在同一台主機上，防不了硬碟故障；請定期把 `BACKUP_DIR` 複製到另一台裝置或雲端，並加密保存（內含帳號、圖片與 `.env` 的機密）。還原步驟、保留規則與升級前的停機備份見[家庭服務完整備份與還原](docs/operations/service-backup.md)。

## 驗證與資料保存

- 透過站台註冊／登入並完成物品操作，確認 API 與圖片讀寫；開發環境 API 規格為 `/api/docs`，schema 為 `/api/openapi.json`；非 dev 預設關閉（含 `/api/redoc`）。離線匯出 `app.openapi()` 不受開關影響。
- 以 `make logs` 檢查服務日誌；`make down` 停止服務並保留 volumes。
- `pgdata` 保存資料庫、`media` 保存圖片。自動備份、停機完整備份與空白環境還原演練見 [家庭服務完整備份與還原](docs/operations/service-backup.md)；不要使用 `docker compose down -v`，除非確定要刪除資料。

## 版本發佈

本專案**不發佈 container image**；部署一律照上方流程從原始碼以 `docker compose` 建置。

`release.yml` 在 `v*.*.*` tag 推送時只建立 GitHub Release：說明先附上 `CHANGELOG.md` 中該版本的段落，再接自動產生的 PR 清單；帶 `-` 的版本（如 `v2.0.0-alpha.52`）標為 prerelease。要部署某個版本，checkout 對應的 tag 後建置即可。v1 歷史快照請查 `v1-final` tag。

## 升級注意（Phase 46）

- **API 改以非 root（uid 10001）執行**。Compose 的一次性 `media-init` 服務會在每次啟動時把 `media` volume 的擁有者修正為 10001，舊版建立的 volume 不需手動處理。若改用 bind mount 或其他編排工具，請自行確保 `/app/media` 對 uid 10001 可寫。
- **來源 IP**：nginx 以實際連線位址覆寫 `X-Forwarded-For`。若 nginx 前方還有反向代理（例如負責 TLS），請依 `nginx/default.conf` 內的說明加上 `set_real_ip_from`／`real_ip_header`，否則登入節流看到的會是該代理的位址。
- **Redis 已移除**（程式從未使用）；舊的 `redisdata` volume 可自行刪除。

## 升級注意（Phase 53）

- **新增 `scheduler` 與 `backup` 服務**，`up` 後自動啟動。原本用主機 cron 呼叫 `/api/jobs/{name}/run` 的設定可以移除；保留也不會重複執行（同一時段只跑一次）。原本用主機 cron 執行 `service_backup.py backup` 的設定可以保留作為停機備份，或改由 `backup` 服務取代。
- **首次啟動會立即做一次備份並補跑到期的排程**（例如當天 09:00 已過而尚未執行的到期提醒）。
- **nginx 的 port 80 不再依 `X-Forwarded-Proto` 送出 HSTS**。自備 TLS 反向代理接到 port 80 的部署，請改在該代理設定 HSTS，或改接 `nginx:8080`（見[TLS 與 proxy](#tls-與-proxy)）。
- **新增掛載** `./nginx/snippets`、`./scripts/backup.sh`、`./.env`（唯讀，供備份）與 `BACKUP_DIR`。
- **`make up` 不再自動執行 `gen-types`**，部署主機不需要 Python／Node.js。
- **Windows checkout**：新增 `.gitattributes` 後行尾一律為 LF。既有的工作目錄請在沒有未提交變更時執行 `./scripts/ims.ps1 fix-eol` 重新取出檔案；否則以 bind mount 進容器的 `scripts/backup.sh` 仍是 CRLF，`backup` 服務會無法啟動。
