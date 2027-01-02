# 部署指南（v2）

部署入口為根目錄 `docker-compose.yml`：

| 服務 | 用途 |
|------|------|
| `nginx` | HTTP 入口。`/api/` 轉送 API，其餘轉送 Web。主機只發佈容器內的 `:80` |
| `web`、`api`、`postgres` | Next.js、FastAPI、PostgreSQL 16 |
| `scheduler` | 內建排程：到期提醒、週報／月報、每日摘要、webhook 重送（見[排程](#排程)） |
| `backup` | 每日線上備份到主機目錄（見[自動備份](#自動備份)） |
| `cloudflared` | 選用，`tunnel` profile：以 Cloudflare Tunnel 對外提供 HTTPS（見[對外開放](#對外開放cloudflare-tunnel)） |

家人主要透過瀏覽器使用本系統，手機與電腦都是同一個網址；核心部署只需要上表的服務。LINE 登入、Google 登入與 LINE 官方帳號都是**選用的附加功能**，不設定也不影響任何瀏覽器上的功能。

只在家中區域網路試用時，照[建置與啟動](#建置與啟動)做完即可。要讓家人從外面連線，請依[第一次對外上線的順序](#第一次對外上線的順序)逐步進行。本文最後列出[尚未實機驗證的部分](#尚未實機驗證的部分)與[疑難排解](#疑難排解)。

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

`up` 執行 `docker compose up -d --build`；修改過 API schema 的開發者需先執行 `gen-types` 並提交（見[開發指南](docs/DEVELOPMENT.md)）。API 容器會先執行 `alembic upgrade head`（目前到 `0053`），成功後才啟動 uvicorn。

### 建立第一個帳號

註冊預設為邀請制（`REGISTRATION_MODE=invite`）。資料庫還沒有任何帳號時，第一個註冊的人不需要邀請，**並自動成為管理員**。

1. 服務啟動後，立刻在部署主機或家中區域網路開啟 `http://localhost/`（或主機的區域網路位址）。站台還沒有帳號時，登入頁會顯示「本站還沒有帳號。」與「建立第一個帳號」；按下後（或直接開啟 `/signup`）頁面會顯示「這是本站的第一個帳號，建立後會成為管理員。」。
2. 建立你自己的帳號。登入後進入「首頁」；「設定」的「家庭成員」群組會出現「成員管理」與「邀請」，「進階」群組會出現「系統健康」與「稽核記錄」。
3. 之後的家人一律用「設定 › 邀請」產生的連結加入。

**在完成這一步之前不要啟用通道或對外開放**：第一個連到註冊頁的人會取得管理員權限。

## 第一次對外上線的順序

順序有意義：先有管理員帳號，再開對外入口。做完「必要步驟」，站台就能完整使用：家人用手機或電腦的瀏覽器開啟 HTTPS 網址、以使用者名稱與密碼登入、安裝到主畫面、掃描、收站內通知，都不需要任何 LINE 或 Google 設定。

### 必要步驟

1. **啟動前**：複製 `.env.example` 為 `.env`，換掉 `POSTGRES_PASSWORD`（`DATABASE_URL` 裡的密碼要一致）與 `JWT_SECRET`。資料庫密碼只在第一次建立 volume 時生效，之後改 `.env` 不會改變資料庫裡的密碼。
2. **在區域網路啟動並建立自己的帳號**：`make up`（Windows：`./scripts/ims.ps1 up`），依[建立第一個帳號](#建立第一個帳號)完成，確認自己是管理員。此時 `ENVIRONMENT` 維持 `dev`，才能從區域網路的 HTTP 網址登入。
3. **切換為正式設定**：在 `.env` 設定 `ENVIRONMENT=production`、`PUBLIC_WEB_URL=https://你的網域`、`CORS_ORIGINS=["https://你的網域"]`，並確認 `REGISTRATION_MODE=invite`。
4. **建立 Cloudflare Tunnel**：依[對外開放](#對外開放cloudflare-tunnel)取得 token（用儀表板，或用[指令與 API](#不經儀表板用指令與-api-建立通道)），Public Hostname 的服務指向 `http://nginx:8080`；在 `.env` 填入 `TUNNEL_TOKEN`、`COMPOSE_PROFILES=tunnel`、`HTTP_BIND=127.0.0.1`，再執行一次 `up`。
5. **用 HTTPS 網址登入**，確認步驟 2 的帳號可以登入。之後家人在家裡也用這個網址。
6. **驗證**：依[上線後檢查](#上線後檢查)的必要項目逐項確認。
7. **邀請家人**：在「設定 › 邀請」產生連結傳給家人。家人用手機或電腦的瀏覽器開啟、建立帳號，並可安裝到主畫面（見[使用手冊](User_Manual_zh-TW.md#用手機或電腦的瀏覽器使用)）。

到這裡就完成了。

### 選用的附加功能

下列功能彼此獨立，可以之後再加、只加其中幾項，或完全不加。其中 LINE 與 Google 相關的三項需要步驟 3、4 的 HTTPS 網址先就緒。

| 附加功能 | 家人得到什麼 | 需要申請 | 設定 |
|----------|--------------|----------|------|
| LINE 登入 | 登入頁多一個「使用 LINE 登入」 | LINE Login channel | [LINE 登入](#line-登入line-login) |
| Google 登入 | 登入頁多一個「使用 Google 登入」 | Google OAuth 用戶端 | [Google 登入](#google-登入) |
| LINE 官方帳號 | 在 LINE 收通知、家庭 LINE 群組摘要與查詢指令 | LINE 官方帳號（Messaging API channel） | [LINE 官方帳號](#line-官方帳號messaging-api) |
| 條碼外部查詢 | 掃到沒登記的條碼時查公開資料庫 | 不需要 | `.env` 設 `BARCODE_EXTERNAL_LOOKUP_ENABLED=true` |
| Email 通知與密碼重設信 | 忘記密碼可自助重設 | SMTP 帳號 | [Email（SMTP）](#emailsmtp) |

同時要用 LINE 登入與 LINE 官方帳號時，兩個 channel 請建在同一個 Provider 底下。每加一項，改完 `.env` 重新 `up`，再做[上線後檢查](#上線後檢查)的對應選用項目。

## 環境設定

| 變數 | 部署時的設定 |
|------|--------------|
| `POSTGRES_DB`、`POSTGRES_USER`、`POSTGRES_PASSWORD` | PostgreSQL 建庫設定；請替換範例密碼 |
| `DATABASE_URL` | `postgresql+asyncpg://帳號:密碼@postgres:5432/資料庫`；與上述設定一致 |
| `JWT_SECRET`、`JWT_ALGORITHM` | secret 以 `openssl rand -hex 32` 產生並保密，勿使用範例值，至少 32 位元組（較短或範例值在 `production` 會拒絕啟動）；演算法維持 `HS256` |
| `ENVIRONMENT` | 正式部署設為 `production`。此時 refresh cookie 帶 `Secure`，只能從 HTTPS 網址或主機本機的 `http://localhost` 登入 |
| `LOG_FORMAT`、`LOG_LEVEL` | 格式為 `json`／`text`；dev 預設 text，其餘 json；層級預設 INFO |
| `API_DOCS_ENABLED` | 留空依環境決定：僅 dev 開啟；true／false 明確覆寫文件頁與 schema 路由 |
| `CORS_ORIGINS` | JSON 陣列，例如 `["https://ims.example.com"]` |
| `PUBLIC_WEB_URL` | 實際對外網址，用於 QR、通知信連結、邀請連結與第三方登入回呼；必須是 https 才能啟用 LINE／Google 登入 |
| `REGISTRATION_MODE` | `invite`（預設，未設定也是）或 `open`。家用部署維持 `invite` |
| `SHARE_NEW_ROOTS_WITH_HOUSEHOLD` | 預設 `true`：擁有者、管理員或編輯者（只有一個可以編輯的家庭群組時）新建的最上層位置與分類，沒有另外選擇時預設與家庭共用。設為 `false` 則一律預設私人。只影響之後新建的，不改動既有資料 |
| `LINE_LOGIN_CHANNEL_ID`、`LINE_LOGIN_CHANNEL_SECRET` | 選填；兩者都有值才出現「使用 LINE 登入」（見[LINE 登入](#line-登入line-login)） |
| `GOOGLE_OAUTH_CLIENT_ID`、`GOOGLE_OAUTH_CLIENT_SECRET` | 選填；兩者都有值才出現「使用 Google 登入」（見[Google 登入](#google-登入)） |
| `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_BOT_BASIC_ID` | 選填；LINE 官方帳號的 webhook 簽章、回覆與推播、加好友連結（見[LINE 官方帳號](#line-官方帳號messaging-api)） |
| `BARCODE_EXTERNAL_LOOKUP_ENABLED`、`BARCODE_LOOKUP_CONTACT` | 預設 `false`。設為 `true` 後，家中查不到的條碼會送到 `world.openfoodfacts.org`／`openlibrary.org` 查詢，主機需能連出這兩個網站的 443 port。聯絡方式（網址或信箱）會附在請求的 User-Agent，留空使用專案網址 |
| `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`SMTP_FROM` | 選填；寄送密碼重設信與 Email 通知。主機與寄件地址都有值才會寄信 |
| `SMTP_SECURITY` | 選填，預設 `auto`：連接埠 465 用隱含 TLS，其餘用 STARTTLS。也可明確指定 `starttls` 或 `ssl`。只開 465 的服務（例如 Cloudflare `smtp.mx.cloudflare.net`）把 `SMTP_PORT` 設為 465 即可；兩種方式都會驗證伺服器憑證 |
| `AI_MODE` | 正式環境使用 `live`；`stub` 僅允許 dev，非 dev 會拒絕啟動 |
| `AI_PROVIDER` | 預設 `auto`：有 `GEMINI_API_KEY` 用 Gemini，否則用 Cloudflare。指定 `gemini` 或 `cloudflare` 時只用那一家 |
| `GEMINI_API_KEY`、`GEMINI_MODEL` | 選填；使用 Gemini 時需要 key。模型預設 `gemini-3.6-flash`，被 Google 停用時改這裡 |
| `CLOUDFLARE_AI_ACCOUNT_ID`、`CLOUDFLARE_AI_API_TOKEN`、`CLOUDFLARE_AI_MODEL` | 選填；使用 Cloudflare Workers AI 時前兩個都要填（見[用 Cloudflare 的 AI](#用-cloudflare-的-ai免費額度)） |
| `NEXT_PUBLIC_API_BASE` | Web 呼叫 API 的路徑，Compose 部署維持 `/api` |
| `WEBHOOK_ALLOW_PRIVATE_HOSTS` | 預設 `false`；只有需要 LAN webhook 時才設為 `true`，仍限制 http／https 且不跟隨 redirect |
| `HTTP_BIND`、`HTTP_PORT` | 主機上的 HTTP 入口，預設 `0.0.0.0`、`80`。以通道對外時設 `HTTP_BIND=127.0.0.1` |
| `TUNNEL_TOKEN`、`COMPOSE_PROFILES` | Cloudflare Tunnel 的 token；`COMPOSE_PROFILES=tunnel` 讓 `up` 固定啟動通道 |
| `SCHEDULER_ENABLED`、`SCHEDULER_DAILY_TIME`、`SCHEDULER_DIGEST_MINUTES`、`SCHEDULER_WEBHOOK_RETRY_MINUTES` | 內建排程，預設 `true`、`09:00`、`15`、`5`；時間為 Asia/Taipei |
| `BACKUP_ENABLED`、`BACKUP_DIR`、`BACKUP_TIME`、`BACKUP_RETENTION_DAYS`、`BACKUP_INCLUDE_ENV`、`BACKUP_CHOWN` | 自動備份，預設 `true`、`./backups`、`03:00`、`14`、`true`、空白 |

API 的 `MEDIA_DIR` 由 Compose 設為 `/app/media` 並掛載 `media` volume。Web 在 Compose 使用相對 API base `/api`；開發展示路由預設關閉，正式部署不要啟用 `ENABLE_DEV_ROUTES`。

上表涵蓋 [`.env.example`](.env.example) 的全部變數。另有未列在範例檔的選用設定：Telegram 使用 `TELEGRAM_BOT_TOKEN`，Web Push 使用 `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_EMAIL`，AI 每日配額為 `AI_DAILY_QUOTA`。使用者仍需在設定頁綁定通道與啟用通知偏好。設定的權威來源是 `apps/api/app/config.py`。

改完 `.env` 後重新執行 `up`，Compose 會以新設定重建受影響的容器。機密（secret、token、密碼）只寫在 `.env`，不要貼到聊天、issue 或截圖裡。

## Email（SMTP）

選用。設定後可以寄密碼重設信與 Email 通知；`SMTP_HOST` 與 `SMTP_FROM` 都有值才會寄信。

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURITY=auto
SMTP_USER=（SMTP 帳號）
SMTP_PASSWORD=（SMTP 密碼）
SMTP_FROM=ims@example.com
```

`SMTP_SECURITY` 決定連線怎麼加密：

| 值 | 行為 |
|------|------|
| `auto`（預設） | `SMTP_PORT` 是 465 時用隱含 TLS（一連上就加密），其他連接埠用 STARTTLS |
| `starttls` | 一律先以明文連線再升級為 TLS（常見於 587） |
| `ssl` | 一律用隱含 TLS（常見於 465） |

- **只開 465 的寄信服務**（例如 Cloudflare 的 `smtp.mx.cloudflare.net`）：把 `SMTP_PORT` 設為 `465`，`SMTP_SECURITY` 維持 `auto` 即可，不需要另外設 `ssl`。
- 原本使用 587 與 STARTTLS 的設定不用改。
- 服務在非標準的連接埠提供隱含 TLS 時，才需要明確設 `SMTP_SECURITY=ssl`。
- 兩種方式都會驗證伺服器憑證。

#### 用 Cloudflare 寄信（免費方案）

網域已經在 Cloudflare 時可以不用另外找寄信服務。免費方案**只能寄給驗證過的地址**：每位家人的信箱都要先加到 Email Routing 的 Destination addresses，並由本人按下確認信。

1. 在 Email Sending 為**子網域**（例如 `ims.example.com`）啟用寄信。會新增 `cf-bounce.ims`（MX、SPF、DKIM）與 `_dmarc.ims`，不影響主網域原本的信箱設定。啟用後要等幾分鐘才能寄。
2. 建立只有 Email Sending 權限的 API 權杖。
3. 填入 `.env`：`SMTP_HOST=smtp.mx.cloudflare.net`、`SMTP_PORT=465`、`SMTP_USER=api_token`、`SMTP_PASSWORD=（API 權杖）`、`SMTP_FROM=noreply@ims.example.com`。

改完 `.env` 重新 `up`。確認方式：在登入頁按「忘記密碼？」寄一封重設信給自己；沒收到時看 `docker compose logs api`。主機需要能連出該 SMTP 伺服器的連接埠。

## 用 Cloudflare 的 AI（免費額度）

照片辨識、收據、拍照建立房間、AI 搜尋與問答可以用 Cloudflare Workers AI，不需要另外申請 Google 金鑰。免費方案每天有 10,000 Neurons，用完當天就停止回應，台灣時間早上 8 點重置。

1. 登入 Cloudflare 儀表板，開啟 **Workers AI** → **Use REST API**。
2. 按 **Create a Workers AI API Token**，確認權限後建立並複製權杖。權杖只會顯示一次。
3. 複製同一頁的 **Account ID**。
4. 在主機的 `.env` 填入 `CLOUDFLARE_AI_ACCOUNT_ID` 與 `CLOUDFLARE_AI_API_TOKEN`，再執行一次 `up`。

權杖只給這個用途，不要沿用 Tunnel 或寄信的權杖。確認方式：登入後到「位置」按「拍照建立房間」，頁面會寫出照片會傳給 Cloudflare。失敗時看 `docker compose logs api`，主機需要能連出 `api.cloudflare.com` 的 443 port。送出的內容與兩家的差異見[AI 功能](docs/ai.md#供應商)。

## 沒有 SMTP 時復原帳號

在部署主機的專案目錄執行互動式指令，以使用者名稱（不是 Email）指定本人或家人的帳號：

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
   - Service：Type 選 **HTTP**，URL 填 **`nginx:8080`**（也就是 `http://nginx:8080`）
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

### 不經儀表板：用指令與 API 建立通道

不想在 Zero Trust 儀表板操作時，可以用 `cloudflared` 容器加上 Cloudflare API 完成同一件事。結果一樣是**遠端管理的通道**：ingress 存在 Cloudflare，主機上的 `cloudflared` 服務只需要 `TUNNEL_TOKEN`，與本專案的 `docker-compose.yml` 相容。

以下步驟已在一台 Windows＋Docker Desktop 主機上實際走過一次（建立遠端管理的通道、設定 ingress、建立 DNS、以 `tunnel` profile 啟動）。網域一律以 `ims.example.com`、通道名稱以 `ims-home` 為例。過程中出現的通道 ID、帳號 ID、API 權杖與 token 都不要貼到聊天、issue 或截圖裡。

**1. 登入，取得 `cert.pem`**

用與 Compose 相同版本的映像執行登入，憑證存到使用者資料夾底下的 `.cloudflared`：

```powershell
# Windows（PowerShell）
New-Item -ItemType Directory -Force "$env:USERPROFILE\.cloudflared" | Out-Null
docker run --rm -it -v "$env:USERPROFILE\.cloudflared:/home/nonroot/.cloudflared" cloudflare/cloudflared:2026.12.2 tunnel login
```

```bash
# Linux／macOS
mkdir -p "$HOME/.cloudflared"
docker run --rm -it -v "$HOME/.cloudflared:/home/nonroot/.cloudflared" cloudflare/cloudflared:2026.12.2 tunnel login
```

容器裡沒有瀏覽器，指令會印出一個網址。用自己的瀏覽器開啟、登入 Cloudflare 並選擇要使用的網域，完成後 `.cloudflared` 資料夾會多一個 `cert.pem`。Linux 上若寫不進去，先讓該資料夾對容器內的使用者可寫。

`cert.pem` 內含可以管理這個帳號通道與 DNS 的權杖，等同帳號層級的憑證：不要提交進版本庫、不要放進專案目錄。設定完成後可以刪除；要作廢時到 Cloudflare 的 **My Profile → API Tokens** 刪除對應的 Cloudflare Tunnel API Token。

**2. 建立通道**

建議直接用 API 建立遠端管理的通道。需要一個具有 **Account › Cloudflare Tunnel › Edit** 權限的 API 權杖（在 **My Profile → API Tokens** 建立），以及帳號 ID。以下以環境變數 `CLOUDFLARE_API_TOKEN`、`ACCOUNT_ID` 表示，請只在目前的終端設定，不要寫進檔案。Windows 的 PowerShell 請把 `curl` 寫成 `curl.exe`。

```bash
curl "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/cfd_tunnel" \
  --request POST \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --header "Content-Type: application/json" \
  --data '{"name":"ims-home","config_src":"cloudflare"}'
```

回應的 `result.id` 是通道 ID，下面以 `TUNNEL_ID` 表示。

也可以用 `cloudflared tunnel create ims-home`（同樣掛載步驟 1 的資料夾）。這樣建立的是本機管理的通道，還會在 `.cloudflared` 產生一個憑證 JSON 檔；它要搭配本專案只帶 token 的 `cloudflared` 服務，仍須用步驟 3 把 ingress 存到 Cloudflare。這個轉換沒有在本專案驗證過，因此建議用 API 建立。

**3. 設定 ingress，指向 `http://nginx:8080`**

把下列內容存成 `ingress.json`（放在專案目錄以外，用完刪除）：

```json
{
  "config": {
    "ingress": [
      { "hostname": "ims.example.com", "service": "http://nginx:8080" },
      { "service": "http_status:404" }
    ]
  }
}
```

```bash
curl "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/configurations" \
  --request PUT \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --header "Content-Type: application/json" \
  --data "@ingress.json"
```

- 服務位址必須是 `http://nginx:8080`。`nginx` 是 Compose 網路內的服務名稱；`:8080` 是只有 Compose 網路連得到、會採用 `CF-Connecting-IP` 的入口。**不要**填 `nginx:80`、`localhost` 或主機位址，也不要在 `docker-compose.yml` 發佈 `8080`（見[TLS 與 proxy](#tls-與-proxy)）。
- 最後一條沒有 `hostname` 的規則是必要的，沒有對應主機名稱的請求會得到 404。

**4. 建立 DNS 紀錄**

```bash
docker run --rm -v "$HOME/.cloudflared:/home/nonroot/.cloudflared" cloudflare/cloudflared:2026.12.2 tunnel route dns ims-home ims.example.com
```

Windows 把 `$HOME/.cloudflared` 換成 `$env:USERPROFILE\.cloudflared`。這會建立一筆指向 `<通道 ID>.cfargotunnel.com` 的 CNAME。`ims-home` 也可以換成通道 ID。

**5. 取得 token 並寫進 `.env`**

```bash
docker run --rm -v "$HOME/.cloudflared:/home/nonroot/.cloudflared" cloudflare/cloudflared:2026.12.2 tunnel token ims-home
```

或用 API：`GET https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/token`，token 在回應的 `result`。把那一長串填進 `.env` 的 `TUNNEL_TOKEN`，其餘變數與[二、在部署主機的 `.env`](#二在部署主機的-env)相同。

**6. 以 `tunnel` profile 啟動**

```bash
make up-tunnel                 # Windows：./scripts/ims.ps1 up-tunnel
docker compose logs cloudflared   # 應出現 Registered tunnel connection
```

`.env` 已經設了 `COMPOSE_PROFILES=tunnel` 的話，用 `up` 也可以。接著依[從外部驗證](#從外部驗證)確認。

### 選用：在 Cloudflare 擋掉不需要的連線

**只允許台灣連線**（免費方案有 5 條自訂規則）：Security › WAF › Custom rules，動作選 Block，運算式：

```text
(http.host eq "ims.example.com" and ip.src.country ne "TW" and not starts_with(http.request.uri.path, "/api/line/webhook") and http.request.uri.path ne "/api/assistant/mcp")
```

- LINE 平台從國外呼叫 webhook，所以要排除那個路徑。
- 家人要在 Muse 等 AI 助理裡使用本系統時，請求來自助理公司在國外的伺服器，所以也要排除 `/api/assistant/mcp`。這個路徑沒有專用權杖一律回 `401`；沒有人用 AI 助理時可以拿掉這個例外。
- 家人出國、使用國外 VPN 或 iCloud 私密轉送時會連不上，需要時先把規則關掉。
- 條件一定要包含 `http.host`，才不會影響同一個網域的其他服務。

**Bot Fight Mode** 是整個網域的開關，免費方案不能排除個別路徑。開啟的狀態下，一般瀏覽器、`curl` 與模擬的 LINE webhook 請求都沒有被擋；還沒有用真正的 LINE 平台測過。LINE 收不到回應時，先到 Security › Events 看是不是被它擋下。

對整個網域套用 Cloudflare Access 之類的額外登入牆之前，先確認站台需要被外部服務直接呼叫的路徑已設為例外：`/api/line/webhook`（LINE 平台呼叫）、`/api/assistant/mcp`（AI 助理呼叫）以及 `/api/auth/oauth/line/callback`、`/api/auth/oauth/google/callback`（使用者的瀏覽器從 LINE／Google 導回）。

## LINE 登入（LINE Login）

選用。不設定時登入頁只有使用者名稱與密碼，其他功能不受影響。

以下主控台步驟依 LINE 的公開文件撰寫，介面名稱可能隨改版不同；本專案尚未以真實 channel 走過一遍。

1. 在 [LINE Developers Console](https://developers.line.biz/console/) 選擇（或建立）一個 **Provider**。**LINE Login 與下一節的 Messaging API 兩個 channel 必須建在同一個 Provider 底下**：LINE 對不同 Provider 給同一個人不同的 user ID，分開建立的話，用 LINE 登入的家人不會自動完成通知綁定。
2. 在該 Provider 建立 **LINE Login** channel，應用類型選 Web app。
3. 在 channel 的 LINE Login 設定頁，**Callback URL** 填：

   ```text
   https://你的網域/api/auth/oauth/line/callback
   ```

   必須與 `PUBLIC_WEB_URL` 加上 `/api/auth/oauth/line/callback` 完全相同（含 https、不含結尾斜線）。
4. 把 Basic settings 的 **Channel ID** 與 **Channel secret** 填入 `.env` 的 `LINE_LOGIN_CHANNEL_ID`、`LINE_LOGIN_CHANNEL_SECRET`。
5. channel 狀態為 Developing 時只有該 channel 的管理者與測試者能登入；要給家人使用請改為 Published。
6. 重新 `up`。登入頁應出現「使用 LINE 登入」。

系統向 LINE 要求的範圍是 `openid profile`，不取得電子郵件；新帳號的電子郵件由使用者在完成註冊的頁面自行填寫。

## Google 登入

選用。同樣依 Google 的公開文件撰寫，尚未以真實用戶端驗證。

1. 在 [Google Cloud Console](https://console.cloud.google.com/) 建立或選擇專案，設定 OAuth 同意畫面（使用者類型選「外部」）。
2. 建立 **OAuth 2.0 用戶端 ID**，應用程式類型選「網頁應用程式」。
3. 在「已授權的重新導向 URI」加入：

   ```text
   https://你的網域/api/auth/oauth/google/callback
   ```

4. 把用戶端 ID 與用戶端密鑰填入 `.env` 的 `GOOGLE_OAUTH_CLIENT_ID`、`GOOGLE_OAUTH_CLIENT_SECRET`。
5. 同意畫面的發布狀態為「測試中」時，只有列在測試使用者名單的 Google 帳號能登入；請把家人的帳號加入名單，或將應用程式發布。
6. 重新 `up`。登入頁應出現「使用 Google 登入」。

系統要求的範圍是 `openid email profile`。不論 LINE 或 Google，系統都不會因電子郵件相同而自動接到既有帳號；既有帳號請先用密碼登入，再到「設定 › 登入方式」連結。

兩種登入都只在 `PUBLIC_WEB_URL` 為 https 時啟用（`ENVIRONMENT=dev` 的 `http://localhost` 例外）。填了 ID 與 secret 卻看不到按鈕時，先檢查這一點。

## LINE 官方帳號（Messaging API）

選用。LINE 只是瀏覽器之外多一個收通知與查詢的管道；不設定時，到期提醒、低庫存與採買仍然在站內通知、瀏覽器推播與 Email 送達。

用途：以綁定碼連結個人 LINE 通知、把官方帳號加入家庭 LINE 群組推播摘要並回應查詢指令。步驟依 LINE 的公開文件撰寫，尚未以真實 channel 驗證。

1. 在與 LINE Login **同一個 Provider** 底下建立 LINE 官方帳號並啟用 **Messaging API**（會得到一個 Messaging API channel）。
2. 在 Messaging API 設定頁：
   - **Webhook URL** 填：

     ```text
     https://你的網域/api/line/webhook
     ```

   - 開啟 **Use webhook**。
   - 發行長期的 **Channel access token**。
3. 在 LINE 官方帳號管理後台的回應設定：
   - 開啟「允許加入群組或多人聊天室」（Allow bot to join group chats），否則無法把官方帳號邀進家庭群組。
   - 關閉自動回應訊息與加入好友的歡迎訊息，避免和系統的回覆重複。
4. 在 `.env` 填入：
   - `LINE_CHANNEL_SECRET`：Basic settings 的 Channel secret，用來驗證 webhook 簽章。
   - `LINE_CHANNEL_ACCESS_TOKEN`：上一步發行的長期 token，用於回覆與推播。
   - `LINE_BOT_BASIC_ID`：官方帳號的 Basic ID（`@` 開頭），只用來在設定頁顯示加好友連結，可留空。
5. 重新 `up`，回到 Messaging API 設定頁按 Webhook 的 **Verify**，應顯示成功。

狀態對照：

| `POST /api/line/webhook` 回應 | 意義 |
|------|------|
| `503` | 沒有設定 `LINE_CHANNEL_SECRET` |
| `401` | 簽章缺少或不符：secret 填錯，或填成 LINE Login channel 的 secret |
| `200` | 簽章正確，事件已接收 |

- 個人綁定與群組綁定的操作見[使用手冊](User_Manual_zh-TW.md#line-通知與家庭群組)。
- 群組摘要由內建排程的 `line-group-digest` 送出（見[排程](#排程)）。推播會消耗官方帳號的每月訊息額度，以收到訊息的人數計算；回覆查詢指令不計。各方案的額度請以 LINE 官方帳號管理後台顯示為準。送出前系統會查詢剩餘額度，不足時略過並記錄。
- 主機需要能連出 `api.line.me` 的 443 port。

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

API 日誌寫至 stderr；JSON 包含 `ts`、`level`、`logger`、`msg`、`request_id`，例外加 `exc`。純 ASGI middleware 為每個請求附加 `X-Request-ID`；合法的傳入值（`[A-Za-z0-9._-]{1,64}`）會沿用，其餘重新產生。Access log 另含 `method`、`path`、`status`、`duration_ms`；不記 query string、body、Authorization 或 cookie，`/api/health*` 不記 access log。uvicorn access log 已關閉。nginx 的 access log 使用自訂格式 `ims`，只記來源位址、時間、method、路徑（不含 query string）、狀態、大小、耗時與 User-Agent，不記 Referer；OAuth 回呼帶的授權碼與 `state` 因此不會留在日誌裡。營運時仍需管理 nginx 日誌的存取權限與保存期限。

## 排程

`scheduler` 服務隨 `up` 啟動，不需要管理員 PAT 或主機 cron。時間一律為 Asia/Taipei：

| 工作 | 預設時刻 |
|------|----------|
| `expiry-scan`（到期提醒） | 每日 09:00 |
| `report.weekly` | 每週一 09:00 |
| `report.monthly` | 每月 1 日 09:00 |
| `notification-digest`（個人每日摘要） | 每 15 分鐘檢查一次 |
| `line-group-digest`（家庭 LINE 群組摘要） | 每 15 分鐘檢查一次；實際推播時間由各群組在頁面上設定 |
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

## 上線後檢查

任何一項不符先看[疑難排解](#疑難排解)。

### 必要項目

1. `make ps`（Windows：`./scripts/ims.ps1 ps`）：`nginx`、`web`、`api`、`postgres`、`scheduler`、`backup` 都在執行，啟用通道時另有 `cloudflared`。
2. 以 HTTPS 網址開啟站台並登入；瀏覽器開發者工具中，回應帶有 `Strict-Transport-Security`。
3. 用無痕視窗開啟 `https://你的網域/signup`：應顯示本站採邀請制，無法直接建立帳號。
4. 在「設定 › 邀請」建立一個邀請，用無痕視窗開啟連結，確認顯示邀請有效；測試完撤銷。
5. 從區域網路的另一台裝置開啟 `http://主機位址/`：設定 `HTTP_BIND=127.0.0.1` 後應該連不上。
6. 用**手機**的瀏覽器開啟 HTTPS 網址並登入：可以安裝到主畫面，「掃描」能開啟相機。再用**電腦**的瀏覽器登入同一個帳號，確認資料一致。
7. `docker compose exec scheduler python scripts/scheduler.py --list` 列出各工作與上次執行時間。
8. `make backup` 後 `make backup-verify` 通過，主機的 `BACKUP_DIR` 有新的資料夾。
9. 管理員在「設定 › 系統健康」看到備份與排程的最近紀錄。

### 從外部驗證

在**不在家中網路**的裝置上執行（例如手機分享的網路），確認對外看到的是預期的行為。把 `ims.example.com` 換成自己的網域。

| 檢查 | 指令 | 預期 |
|------|------|------|
| 服務有回應 | `curl -s https://ims.example.com/api/health` | `{"status":"ok","service":"ims-api"}` |
| 資料庫可用 | `curl -s https://ims.example.com/api/health/ready` | `{"status":"ready"}` |
| HSTS | `curl -sI https://ims.example.com/` | 標頭裡有 `strict-transport-security` |
| HTTP 會導向 HTTPS | `curl -sI http://ims.example.com/` | `301`，`location` 是 `https://` 開頭 |
| 未簽章的 LINE webhook 被拒絕 | `curl -s -o /dev/null -w "%{http_code}" -X POST https://ims.example.com/api/line/webhook -d "{}"` | `401`（已設定 LINE 官方帳號）或 `503`（沒有設定）。**不應該是 `200`** |
| API 文件頁關閉 | `curl -s -o /dev/null -w "%{http_code}" https://ims.example.com/api/docs`，以及 `/api/redoc`、`/api/openapi.json` | 都是 `404` |
| 註冊需要邀請 | 用無痕視窗開啟 `https://ims.example.com/signup` | 顯示本站採邀請制，沒有表單 |
| 區域網路不能繞過 | 從家中另一台裝置開啟 `http://主機位址/` | 連不上（`HTTP_BIND=127.0.0.1`） |

Windows 的 PowerShell 請用 `curl.exe`。HSTS 沒有出現，通常是通道指到了 `nginx:80`；API 文件頁回 `200`，代表 `ENVIRONMENT` 還是 `dev` 或設了 `API_DOCS_ENABLED=true`。

### 正式環境設定一覽

對外開放前，`.env` 應該是：

| 設定 | 值 | 沒設好的後果 |
|------|------|------|
| `ENVIRONMENT` | `production` | cookie 沒有 `Secure`、API 文件頁開著、接受範例 `JWT_SECRET` |
| `JWT_SECRET`、`POSTGRES_PASSWORD` | 自己產生的值 | 使用範例值時，`production` 會拒絕啟動（`JWT_SECRET`） |
| `PUBLIC_WEB_URL` | `https://ims.example.com` | 邀請連結、QR、通知信的連結指向錯的網址；LINE／Google 登入不啟用 |
| `CORS_ORIGINS` | `["https://ims.example.com"]` | 瀏覽器的跨來源請求被拒 |
| `HTTP_BIND` | `127.0.0.1` | 區域網路可以不經 Cloudflare、以 HTTP 直接連入 |
| `REGISTRATION_MODE` | `invite`（預設） | 任何連得到網址的人都能建立帳號 |
| `TUNNEL_TOKEN`、`COMPOSE_PROFILES` | token、`tunnel` | 通道不會啟動 |

另外確認：

- **第一個帳號是你自己**。第一個註冊的帳號會成為管理員，必須在對外開放前建立（見[建立第一個帳號](#建立第一個帳號)）。
- **備份有在跑，而且有複製到別的裝置**（見[自動備份](#自動備份)）。
- `docker-compose.yml` 的 `ports:` 沒有發佈 `8080`。

### 選用項目（有設定才需要）

- **LINE／Google 登入**：登入頁出現對應按鈕，並以自己的帳號在「設定 › 登入方式」連結後實際登入一次。
- **LINE 官方帳號**：Webhook 的 Verify 成功；在「設定 › 通知管道」產生綁定碼並完成綁定；「設定 › 提醒排程」按「傳送測試通知」後 LINE 收到訊息。
- **條碼外部查詢**：在「掃描」輸入一個家中沒有的商品條碼，畫面顯示查詢結果或「公開資料庫查無此條碼」，而不是「外部商品查詢未啟用」。

## 驗證與資料保存

- 透過站台登入並完成物品操作，確認 API 與圖片讀寫；開發環境 API 規格為 `/api/docs`，schema 為 `/api/openapi.json`；非 dev 預設關閉（含 `/api/redoc`）。離線匯出 `app.openapi()` 不受開關影響。
- 以 `make logs` 檢查服務日誌；`make down` 停止服務並保留 volumes。
- `pgdata` 保存資料庫、`media` 保存圖片。自動備份、停機完整備份與空白環境還原演練見 [家庭服務完整備份與還原](docs/operations/service-backup.md)；不要使用 `docker compose down -v`，除非確定要刪除資料。

## 版本發佈

本專案**不發佈 container image**；部署一律照上方流程從原始碼以 `docker compose` 建置。

`release.yml` 在 `v*.*.*` tag 推送時只建立 GitHub Release：說明先附上 `CHANGELOG.md` 中該版本的段落，再接自動產生的 PR 清單；帶 `-` 的版本（如 `v2.0.0-alpha.52`）標為 prerelease。要部署某個版本，checkout 對應的 tag 後建置即可。v1 歷史快照請查 `v1-final` tag。

## 升級注意（Phase 46）

- **API 改以非 root（uid 10001）執行**。Compose 的一次性 `media-init` 服務會在每次啟動時把 `media` volume 的擁有者修正為 10001，舊版建立的 volume 不需手動處理。若改用 bind mount 或其他編排工具，請自行確保 `/app/media` 對 uid 10001 可寫。
- **來源 IP**：nginx 以實際連線位址覆寫 `X-Forwarded-For`。若 nginx 前方還有反向代理（例如負責 TLS），做法自 Phase 53 起改為接到受信任入口 `nginx:8080`，見[TLS 與 proxy](#tls-與-proxy)；否則登入節流看到的會是該代理的位址。
- **Redis 已移除**（程式從未使用）；舊的 `redisdata` volume 可自行刪除。

## 升級注意（Phase 53）

- **新增 `scheduler` 與 `backup` 服務**，`up` 後自動啟動。原本用主機 cron 呼叫 `/api/jobs/{name}/run` 的設定可以移除；保留也不會重複執行（同一時段只跑一次）。原本用主機 cron 執行 `service_backup.py backup` 的設定可以保留作為停機備份，或改由 `backup` 服務取代。
- **首次啟動會立即做一次備份並補跑到期的排程**（例如當天 09:00 已過而尚未執行的到期提醒）。
- **nginx 的 port 80 不再依 `X-Forwarded-Proto` 送出 HSTS**。自備 TLS 反向代理接到 port 80 的部署，請改在該代理設定 HSTS，或改接 `nginx:8080`（見[TLS 與 proxy](#tls-與-proxy)）。
- **新增掛載** `./nginx/snippets`、`./scripts/backup.sh`、`./.env`（唯讀，供備份）與 `BACKUP_DIR`。
- **`make up` 不再自動執行 `gen-types`**，部署主機不需要 Python／Node.js。
- **Windows checkout**：新增 `.gitattributes` 後行尾一律為 LF。既有的工作目錄請在沒有未提交變更時執行 `./scripts/ims.ps1 fix-eol` 重新取出檔案；否則以 bind mount 進容器的 `scripts/backup.sh` 仍是 CRLF，`backup` 服務會無法啟動。

## 升級與回復（Phase 54–58）

### 升級

1. **先備份並驗證**：`make backup` 再 `make backup-verify`（Windows：`./scripts/ims.ps1 backup`、`backup-verify`）。重大升級前建議另做一次[停機完整備份](docs/operations/service-backup.md)，並把備份複製到另一台裝置。
2. 取得新版程式碼（`git pull` 或 checkout 指定的 tag）。
3. 對照新的 [`.env.example`](.env.example)，把需要的新變數加進 `.env`。沒有加也能啟動：註冊會是邀請制、條碼外查關閉、LINE 與 Google 登入不啟用。
4. `make up`（Windows：`./scripts/ims.ps1 up`）。API 啟動時自動套用 Migration `0048`、`0049`、`0050`、`0051`、`0052`、`0053`。
5. `docker compose logs api` 確認 migration 完成且服務 healthy，再做[上線後檢查](#上線後檢查)。

這次升級會改變的行為：

- **註冊變成邀請制**，即使 `ENVIRONMENT=dev` 也一樣。既有帳號不受影響；要維持任何人都能註冊，明確設定 `REGISTRATION_MODE=open`。
- **條碼外部查詢預設關閉**。之前掃到不認識的條碼會查 Open Food Facts／Open Library，現在要設定 `BARCODE_EXTERNAL_LOOKUP_ENABLED=true`。
- **nginx 存取紀錄不再包含 query string 與 Referer**。依賴這些欄位的日誌分析需要調整。
- **個人存取權杖不能再變更帳號的電子郵件**（回 `403`）；請改用瀏覽器登入後修改。
- 內建排程多執行一個 `line-group-digest`；沒有設定 LINE 或沒有綁定群組時它不做事。

### 回復到升級前

建議的做法是**還原升級前的備份**：Migration 降版會刪除資料，而舊版程式遇到較新的資料庫版本會無法啟動。

- 還原備份：依[完整服務備份與還原](docs/operations/service-backup.md)把升級前的備份還原到一個空白的 Compose 專案，確認無誤後再切換。
- 只降資料庫版本（未在本輪實際演練；會失去下列資料）：

  ```bash
  docker compose stop web api scheduler
  docker compose run --rm api alembic downgrade 0047   # 必須用新版映像執行
  # 接著 checkout 舊版程式碼，再 make up
  ```

  降到 `0048` 會刪除 LINE 綁定碼、家庭 LINE 群組綁定、webhook 去重紀錄與 `line_user_links.verified_at`；降到 `0047` 會再刪除所有第三方登入連結與邀請。只用 LINE／Google 登入、沒有設定密碼的帳號之後無法登入，需由維護者以[互動式帳號復原](#沒有-smtp-時復原帳號)設定密碼。

## 升級到 Phase 59（介面改版與實測修正）

### 升級

1. **先備份並驗證**：`make backup` 再 `make backup-verify`（Windows：`./scripts/ims.ps1 backup`、`backup-verify`），並把備份複製到另一台裝置。這次升級會改資料庫結構，建議另做一次[停機完整備份](docs/operations/service-backup.md)。
2. 取得新版程式碼。
3. 對照新的 [`.env.example`](.env.example)。新增的變數只有 `SMTP_SECURITY`（預設 `auto`）與 `SHARE_NEW_ROOTS_WITH_HOUSEHOLD`（預設 `true`），沒有加也能啟動。
4. `make up`（Windows：`./scripts/ims.ps1 up`）。API 啟動時自動套用 Migration `0050_household_taxonomy`、`0051_scoped_root_names`、`0052_item_daily_uses`、`0053_reminder_marks`、`0054_daily_use_people`、`0055_vouchers` 與 `0056_api_token_access`。
5. `docker compose logs api` 確認 migration 完成且服務 healthy，再做[上線後檢查](#上線後檢查)。
6. 請家人重新整理頁面；已安裝到主畫面的裝置出現「有新版本可用」時按「查看更新」。

各個 migration 做的事：

- `0050`：在 `locations` 與 `categories` 加上可為空的 `household_id`。既有資料列的值是空的，也就是維持私人。
- `0051`：把最上層位置與分類的名稱唯一索引拆成「私人」與「共用」兩條。只換索引，不搬動也不改名任何資料列。
- `0052`：新增每日用量的資料表 `item_daily_uses`，既有資料不變。降回 `0051` 會刪除已填的每日用量。
- `0053`：在 `item_loans` 與 `item_daily_uses` 各加一個可為空的提醒日期，既有資料不變。升級後第一次掃描會對所有已逾期的借出各提醒一次。
- `0054`：新增一人一罐的資料表 `item_daily_use_people`，並在 `quantity_logs` 加一個可為空的欄位，既有資料不變。降回 `0053` 會刪除每個人的用量，只留下合計。
- `0055`：新增票券的資料表 `vouchers`，既有資料不變。降回 `0054` 會刪除所有票券。
- `0056`：在 `api_tokens` 加上權限範圍，既有權杖不變。降回 `0055` 會刪除 AI 助理的連接，避免舊版把它們當成整個帳號的權限。
- `0057`：`item_transfers` 加上處理當下的物品名稱，既有紀錄以目前名稱補上。同一版起，`ENVIRONMENT` 不是 `dev` 時 `JWT_SECRET` 至少要 32 位元組，否則 API 不會啟動

`0050` 與 `0051` 已在 PostgreSQL 16 上以還原的實際測試資料副本驗證：`0049` 升到 `0051`、降回 `0050` 與 `0049`、再升級，資料列數不變。沒有測試的情況：同一個擁有者有同名的共用根節點與私人根節點時降版。

### 既有的位置與分類：不需要做任何事

- 升級後，每個人原有的位置與分類**全部維持私人**，不會自動共用，也不會自動合併。
- 要讓全家用同一套，由其中一人在最上層的位置或分類選「與家庭共用」，其他人把物品搬過去。步驟見[使用手冊](User_Manual_zh-TW.md#共用位置與分類)。
- **之後新建的**最上層位置與分類：建立者是擁有者、管理員或編輯者（只有一個可以編輯的家庭群組）時預設與家庭共用，表單上可以取消。要全站改成一律預設私人，設 `SHARE_NEW_ROOTS_WITH_HOUSEHOLD=false`。

### 這次升級會改變的行為

- **網址**：`/` 不再是介紹頁，未登入時轉到 `/login`，登入後到 `/dashboard`。`/categories` 轉到 `/settings/taxonomy`。書籤不用改，會自動轉址。
- **家庭權限放寬**：編輯者可以修改、換照片、管理批次、借出與歸還家人共用的物品；家庭群組的擁有者與管理員可以刪除與還原。不希望某位家人修改時，把他的角色改成檢視者；升級前請先看一下誰是管理員。
- **受邀成員看得到家庭範圍的統計**，包含家人共用物品的數量；對他隱藏成本的物品不計入金額。
- **通知會被撤下**：補貨到門檻以上、物品移到垃圾桶或永久刪除後，對應的通知會從通知頁移除。
- **成員離開後**，他放在別人共用位置或分類裡的物品會變成沒有位置或未分類（物品本身不變）。
- **CSV**：匯出檔以 UTF-8 BOM 開頭；匯入一次最多 5000 列，選檔後先預覽、確認才寫入，已經有的物品會略過。自行以程式讀取匯出檔時請用 `utf-8-sig` 解碼。
- **刪除共用的分類前要先清空**；私人分類不變。
- **SMTP**：連接埠 465 現在會自動使用隱含 TLS（見[Email（SMTP）](#emailsmtp)）。
- **API 錯誤格式**：位置與分類的 `409`、上傳的 `400`／`413`／`415` 等回應的 `detail` 由字串改為 `{code, ...}` 物件。自行串接 API 的程式需要調整，細節見 [CHANGELOG](CHANGELOG.md)。
- 邀請檢查與第三方登入的失敗計數會在部署當下歸零；登入鎖定不受影響。

### 回復到升級前

建議的做法仍是**還原升級前的備份**。只降資料庫版本時：

```bash
docker compose stop web api scheduler
docker compose run --rm api alembic downgrade 0049   # 必須用新版映像執行
# 接著 checkout 舊版程式碼，再 make up
```

- 降到 `0050`：同一個擁有者若有同名的私人與共用最上層位置（或分類），除了最早的一筆以外，名稱後面會加上 ` #id`；資料保留。
- 降到 `0049`：移除 `household_id`，所有共用的位置與分類回到各自擁有者的私人範圍，家人會看不到；物品上的位置與分類不變。

## 疑難排解

以下是本專案在 Windows 11 主機安裝與測試過程中實際遇到的問題，以及對外上線時常見的設定錯誤。

### Windows 與 Docker Desktop

| 現象 | 原因與處理 |
|------|------------|
| 重新安裝 Docker Desktop 失敗，訊息指向 `C:\ProgramData\DockerDesktop` | 先前安裝留下的資料夾擁有者不是系統管理員群組。以**系統管理員身分**開啟終端執行 `icacls "C:\ProgramData\DockerDesktop" /setowner "*S-1-5-32-544" /T /C`，再重新安裝 |
| Docker Desktop 啟動後引擎隨即停止，日誌出現 Secrets Engine 初始化與 `engine.sock` 相關錯誤 | 上次異常結束留下的 socket 檔。結束 Docker Desktop，刪除 `%LOCALAPPDATA%\docker-secrets-engine\engine.sock`，再啟動 |
| `backup` 服務不斷重啟，或測試 `engine-artifact.test.ts` 失敗 | 工作目錄是 `.gitattributes` 加入前取出的，檔案行尾是 CRLF；bind mount 進容器的 `scripts/backup.sh` 因此無法執行。在沒有未提交變更時執行 `./scripts/ims.ps1 fix-eol` |
| 在 Windows 直接執行 API 或測試時出現 `ZoneInfoNotFoundError: 'No time zone found with key Asia/Taipei'` | Windows 沒有系統時區資料庫。`apps/api` 已把 `tzdata` 列為 Windows 依賴，重新執行 `./scripts/ims.ps1 install`。容器內不受影響 |
| 在 Windows 跑 pytest 出現 `UnicodeDecodeError: 'cp950'` | 終端的預設編碼不是 UTF-8。透過 `./scripts/ims.ps1 test-api` 執行（會設定 `PYTHONUTF8=1`），或自行設定該環境變數 |
| `./scripts/ims.ps1` 找不到 `docker` | Docker Desktop 安裝後只會加進新開啟終端的 PATH；開一個新的終端。腳本也會嘗試預設安裝路徑 |

### 登入與網址

| 現象 | 原因與處理 |
|------|------------|
| 用區域網路的 `http://主機位址/` 登入後馬上又回到登入頁 | `ENVIRONMENT` 不是 `dev` 時 refresh cookie 帶 `Secure`，瀏覽器不會在一般 HTTP 連線儲存它。改用 HTTPS 網址；只在區域網路試用時維持 `ENVIRONMENT=dev` |
| 掃描頁無法開啟相機、無法安裝到主畫面、Web Push 無法訂閱 | 瀏覽器只在 HTTPS（或 `localhost`）提供相機、Service Worker 與推播。手機請用 HTTPS 網址 |
| 註冊頁顯示本站採邀請制 | 預設行為。第一個帳號以外都需要邀請連結；管理員到「設定 › 邀請」建立 |
| 沒有人是管理員，或管理員是不認識的人 | 第一個註冊的帳號會成為管理員。若對外開放前沒有先建立自己的帳號，請停止通道、從備份還原或重建資料庫後重來 |
| 登入頁沒有「使用 LINE／Google 登入」 | ID 與 secret 要成對填寫；`PUBLIC_WEB_URL` 必須是 https；改完 `.env` 要重新 `up` |
| LINE／Google 顯示 redirect URI 不符 | 主控台登記的網址要與 `PUBLIC_WEB_URL` 加上回呼路徑逐字相同 |
| 第三方登入後顯示帳號尚未連結 | 該外部帳號沒有連結到任何 IMS 帳號。新成員從邀請連結進入；既有成員先用密碼登入再連結 |

### Cloudflare Tunnel 與 LINE

| 現象 | 原因與處理 |
|------|------------|
| `cloudflared` 不斷重啟 | `TUNNEL_TOKEN` 空白或錯誤；`docker compose logs cloudflared` 會顯示原因 |
| 通道已連線，但對外網址回 503 或 404 | 通道在 Cloudflare 沒有 ingress 規則，或 `hostname` 與實際網域不同。用儀表板的 Public Hostname 或[設定 ingress 的 API](#不經儀表板用指令與-api-建立通道)補上 |
| 對外網址顯示 Cloudflare 錯誤 1016 | DNS 的 CNAME 指向的通道沒有在執行；確認 `cloudflared` 容器在跑 |
| 對外網址回 502 或 Bad Gateway | Public Hostname 的服務不是 `http://nginx:8080`，或 `nginx` 尚未 healthy。剛更新版本時，`api`、`web` 重新啟動的十幾秒內也會出現，之後會自動恢復 |
| 經通道登入時被判定為同一個來源而過早鎖定，或沒有 HSTS | 服務指到了 `nginx:80`。改為 `nginx:8080` |
| LINE Webhook Verify 失敗 | `503`：沒填 `LINE_CHANNEL_SECRET`；`401`：secret 不符。若 `docker compose logs nginx` 沒有對應的請求，檢查網址、Cloudflare 的存取或安全規則是否擋下 LINE 的呼叫 |
| 用 LINE 登入的家人沒有自動連結通知 | LINE Login 與 Messaging API 兩個 channel 不在同一個 Provider，或帳號已經有以綁定碼驗證的連結。改用綁定碼 |
| 家庭 LINE 群組沒有收到摘要 | 在群組頁查看最近一次的結果（沒有項目、內容相同、額度不足或失敗）；`docker compose logs scheduler` 查看 `line-group-digest` |
| 官方帳號無法被邀進群組 | 後台未開啟允許加入群組 |

## 尚未實機驗證的部分

下列項目在這一輪只以測試替身或模擬方式驗證。第一次上線時請當作需要自己確認的步驟，遇到與本文不符之處以實際行為為準。

- **Cloudflare Tunnel**：[用指令與 API 建立通道](#不經儀表板用指令與-api-建立通道)的流程已在一台 Windows＋Docker Desktop 主機上以真實通道走過：`cloudflared` 註冊四條連線，從外部確認登入頁回應 200、`http://` 轉到 `https://`、回應帶 `Strict-Transport-Security`、nginx 記錄到的是訪客的真實 IP、沒有邀請碼的註冊回 403、`/api/docs` 回 404、連續打錯密碼後回 429。步驟 2、3 的 API 呼叫當時使用的是 `cert.pem` 內含的權杖，沒有另外建立 API 權杖；以另建的 API 權杖執行、以及 Zero Trust 儀表板的操作路徑沒有實際走過。
- **SMTP 連接埠 465（隱含 TLS）**：以單元測試確認連線方式的選擇。Cloudflare Email Sending 已為子網域啟用，並以 API 送出一封測試信（已排入寄送）；還沒有用 SMTP 從本系統寄過。
- **只允許台灣連線的 WAF 規則**：依國家封鎖在測試路徑上確認有效，規則開啟時從台灣連線正常；沒有從國外連線確認。
- **`ENVIRONMENT=production` 經通道的完整登入**（Secure cookie）：只在 `http://localhost` 上以正式模式完成登入與操作；經公開網址、用手機與行動網路登入還沒有人實際做過。
- **LINE Login 與 Google 登入**：沒有真實憑證；授權、換發 token 與 ID token 驗證以模擬的授權伺服器測試。主控台步驟未實際操作。
- **LINE 官方帳號**：webhook 簽章、回覆、推播、群組加入事件與額度查詢皆未對真實 LINE 平台測試。
- **AI 助理連接**：以官方 MCP 用戶端（新舊兩種連線方式）經 nginx 測過全部動作，沒有用真正的 Muse 連過。Muse 的做法取自第三方說明；2026 年 9 月時只在美國與加拿大開放，限 18 歲以上。
- **LINE 登入自動連結通知**：依賴兩個 channel 同屬一個 Provider 時 user ID 相同，未以真實帳號確認。
- **電子發票**：解析依財政部規格文件與自製範例，沒有掃描真實發票。
- **條碼外部查詢**：只以文件中的範例條碼對 Open Food Facts 送過一次請求；台灣商品的命中率未量測。
- **Linux／macOS 主機**：Makefile 與 `BACKUP_CHOWN` 未在 Linux／macOS 實際執行；開發與驗證都在 Windows＋Docker Desktop。
- **排程的實際時刻**：每日 09:00 與 03:00 以調整紀錄時間模擬，沒有等到實際時刻。
