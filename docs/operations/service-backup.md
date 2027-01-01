# 家庭服務完整備份與還原

完整備份涵蓋 **PostgreSQL、圖片 media volume、`.env` 設定**。這與設定頁的個人 JSON 匯出不同；JSON 不含家庭其他帳號、登入資料、圖片檔或系統紀錄。

有兩種做法，產生的資料夾格式相同（`ims-service-backup-v1`），驗證與還原共用同一套步驟：

| | 自動備份（`backup` 服務） | 停機備份（`service_backup.py backup`） |
|---|---|---|
| 觸發 | 每日自動；`make backup` 可立即執行 | 手動，或主機 cron |
| 服務 | 不中斷 | 暫停 nginx／web／api／scheduler |
| 一致性 | 資料庫為單一時間點；圖片在其後打包 | 資料庫與圖片完全一致 |
| 需要 | 只要 Docker | 主機上的 Python 3 與 Docker CLI |
| 適用 | 日常保護 | 升級、搬遷前 |

## 自動備份

`docker compose up -d` 之後，`backup` 服務每日 03:00（Asia/Taipei）執行一次，寫到主機的 `BACKUP_DIR`（預設 repo 內的 `./backups/`，已列入 `.gitignore` 與 `.dockerignore`）。它以 `pg_dump` 連線資料庫並唯讀打包 media volume，不需要 Docker socket，也不會停止任何服務。

```text
backups/
  ims-20270101T190000Z/      # 名稱為 UTC 時間
    database.dump            # pg_dump -Fc
    media.tar.gz
    settings.env             # .env 的副本（BACKUP_INCLUDE_ENV=false 時沒有）
    manifest.json            # 各檔 SHA-256；"mode": "online"
```

| 變數 | 預設 | 說明 |
|------|------|------|
| `BACKUP_ENABLED` | `true` | `false` 時容器待命，不自動備份；`make backup` 仍可手動執行 |
| `BACKUP_DIR` | `./backups` | 主機上的目錄；可改成外接硬碟或 NAS 掛載點 |
| `BACKUP_TIME` | `03:00` | 每日時刻（Asia/Taipei） |
| `BACKUP_RETENTION_DAYS` | `14` | 超過天數的自動備份會刪除；`0` 不刪 |
| `BACKUP_INCLUDE_ENV` | `true` | 是否包含 `.env` |
| `BACKUP_CHOWN` | 空白 | Linux：完成後改為此 `uid:gid`；空白時檔案屬 root，僅 root 可讀 |

行為：

- **補做**：以備份目錄裡最新一份的時間判斷。第一次啟動、或主機在 03:00 關機，啟動後一分鐘內會補做一次；容器重啟不會重複備份。
- **完成才出現**：備份先寫到 `.partial-ims-*`，校驗通過後才改名為 `ims-*`；中斷的半成品在下次啟動時清除，不會被當成備份。
- **每份都驗證**：寫完後重算 SHA-256，並以 `pg_restore --list` 與 `tar -t` 確認兩個檔案讀得出來，才記為成功。
- **保留**：只刪除自動備份（manifest 標示 `"mode": "online"`）中超過保留天數者，最新一份一定保留。放在同一目錄的停機備份不會被自動刪除。
- **失敗**：30 分鐘後重試；設定頁「系統健康」會顯示失敗時間。
- **空資料庫**：首次部署時若 API 尚未完成 migration，會等到資料表出現才備份。

```bash
make backup            # 立即備份一次；Windows：./scripts/ims.ps1 backup
make backup-verify     # 驗證最新一份；指定某一份：docker compose run --rm backup verify ims-20270101T190000Z
docker compose run --rm backup list
docker compose logs backup
```

**線上備份的限制**：資料庫是 `pg_dump` 的一致快照，圖片在之後才打包。這段時間內新上傳的圖片會多出在壓縮檔裡（無害）；這段時間內被刪除的圖片，備份中的資料庫仍有記錄但檔案不在。凌晨執行時幾乎不會遇到；升級或搬遷前請改用下節的停機備份。

**異地保存**：`BACKUP_DIR` 與資料在同一台主機，硬碟故障時會一起遺失。請定期把整個目錄複製到另一台裝置或雲端。備份含密碼雜湊、圖片與 `.env` 的機密（JWT secret、SMTP 密碼、Cloudflare Tunnel token），請加密保存；不想讓 `.env` 進備份可設 `BACKUP_INCLUDE_ENV=false`，但還原時須自行準備 `.env`。

## 停機備份

在 Compose 專案目錄執行：

```bash
mkdir -p ~/ims-backups
python3 scripts/service_backup.py backup ~/ims-backups --project ims-v2
```

指令會暫停 nginx／Web／API／scheduler 的寫入，產生 `ims-YYYYMMDDTHHMMSSZ/`，包含 `database.dump`、`media.tar.gz`、`settings.env`（若 `.env` 存在）與 SHA-256 `manifest.json`，完成後重新啟動服務。備份資料夾預設只允許執行者讀取。保留另一份在外接硬碟或其他主機；備份含帳號、圖片與 SMTP 等機密設定，應加密保存。

```bash
python3 scripts/service_backup.py verify ~/ims-backups/ims-YYYYMMDDTHHMMSSZ
```

`verify` 對自動備份產生的資料夾同樣適用：`python3 scripts/service_backup.py verify backups/ims-YYYYMMDDTHHMMSSZ`。

停機備份也可由主機的 cron 或 systemd timer 執行，例如每週日台北時間凌晨 04:00（避開自動備份的 03:00）：

```cron
CRON_TZ=Asia/Taipei
0 4 * * 0 cd /path/to/Item-Manage-System && /usr/bin/python3 scripts/service_backup.py backup /path/to/private/ims-backups --project ims-v2 >> /path/to/private/backup.log 2>&1
```

請確認 Docker 執行者有權存取 Compose，並監看 `backup.log` 及備份目錄的新檔。`verify` 可確認檔案校驗與壓縮檔結構，但真正可還原性需依下節定期演練。

## 空白環境還原與演練

自動備份與停機備份的還原步驟相同。還原**只能進入沒有 public 資料表的 Compose 專案**；腳本會拒絕覆寫既有家庭資料。先在另一個 Compose 專案準備空白 volume，例如 `ims-restore-drill`，確保該專案尚未啟動 API（API 首次啟動會執行 migration 並建立表）。

```bash
python3 scripts/service_backup.py restore ~/ims-backups/ims-YYYYMMDDTHHMMSSZ \
  --project ims-restore-drill --confirm RESTORE_EMPTY_STACK
```

Windows 主機沒有 `python3` 時，以 `uv run --no-project python scripts/service_backup.py ...` 執行同樣的指令。

腳本先驗證 SHA-256 與 media tar 路徑，再匯入資料庫、圖片並啟動 API/Web；不啟動 nginx，避免與原服務的 80 port 衝突，也不啟動 `scheduler` 與 `backup`，演練環境因此不會寄出提醒或產生備份。演練時可用 `docker compose --project-name ims-restore-drill exec -T api` 檢查健康狀態、資料筆數及圖片檔案。若需在瀏覽器驗證，先為演練專案設定不同的 nginx port，再啟動 nginx，以家庭帳號登入並開啟物品圖片。

正式災難還原時，保留原 volume，建立新專案；核對 `settings.env` 並以安全方式配置該環境的 `.env`。還原後檢查登入、物品清單、圖片、盤點與通知設定，再切換流量。不要在還原前對原服務執行 `docker compose down -v`。

### 家庭版還原後驗證

1. 登入原物主與一名家人，核對私人物品不可互見，共享物品與可用量一致。
2. 以別名查詢、核對末頁筆數、位置、週期提醒與清單勾選狀態。抽查分帳、預留及合併來源歷程。
3. 比對備份前後實際下載的圖片與附件內容。資料表筆數相同仍可能有媒體遺漏。
4. 若在隔離環境演練，先停用外部投遞與排程，避免重複通知。正式切換前再核對設定與排程。

## 從設定檢查備份狀態

管理員開啟「設定 → 系統健康」後，按「重新檢查」即可更新畫面。請區分以下日期。

- **建立與校驗**　自動備份或停機備份完成並校驗檔案後，在媒體卷的 `.ims-status/verified.json` 寫下時間。個人匯出及獨立執行 `verify` 不更新站台紀錄。
- **還原**　還原到新站時保留原備份建立時間，另列還原時間。這樣能看出還原的資料有多舊。
- **失敗與未知**　備份過程發生例外時，工具會嘗試更新 `.ims-status/failed.json`。若比上次成功更新，兩筆都顯示。舊版備份、主機中斷、權限問題或無法寫入媒體卷，可能使時間缺漏或落後。請交叉檢查主機日誌和實際備份。

上述紀錄只提供狀態，無法證明檔案仍存在於異地。媒體可用空間以所在檔案系統為準，登錄檔案數和大小只統計資料庫的圖片與附件。

## 排程健康

完整備份只保護資料；到期提醒另由 `scheduler` 服務（或外部 cron）觸發，見[排程文件](../scheduling.md)。設定頁「提醒排程」顯示上次 job 執行時間及停跑警告，也提供測試通知按鈕，可查看站內及已設定外部管道的送達結果。測試通知不會代替排程觸發；兩項都要檢查。
