# 家庭服務完整備份與還原

使用 `scripts/service_backup.py` 備份 **PostgreSQL、圖片 media volume、`.env` 設定**。這與設定頁的個人 JSON 匯出不同；JSON 不含家庭其他帳號、登入資料、圖片檔或系統紀錄。

## 備份

在 Compose 專案目錄執行：

```bash
mkdir -p ~/ims-backups
python3 scripts/service_backup.py backup ~/ims-backups --project ims-v2
```

指令會暫停 API/Web/nginx 寫入，產生 `ims-YYYYMMDDTHHMMSSZ/`，包含 `database.dump`、`media.tar.gz`、`settings.env`（若 `.env` 存在）與 SHA-256 `manifest.json`，完成後重新啟動服務。備份資料夾預設只允許執行者讀取。保留另一份在外接硬碟或其他主機；備份含帳號、圖片與 SMTP 等機密設定，應加密保存。

```bash
python3 scripts/service_backup.py verify ~/ims-backups/ims-YYYYMMDDTHHMMSSZ
```

備份可由主機的 cron 或 systemd timer 自動執行，例如每日台北時間凌晨 03:00：

```cron
CRON_TZ=Asia/Taipei
0 3 * * * cd /path/to/Item-Manage-System && /usr/bin/python3 scripts/service_backup.py backup /path/to/private/ims-backups --project ims-v2 >> /path/to/private/backup.log 2>&1
```

請確認 Docker 執行者有權存取 Compose，並監看 `backup.log` 及備份目錄的新檔。`verify` 可確認檔案校驗與壓縮檔結構，但真正可還原性需依下節定期演練。

## 空白環境還原與演練

還原**只能進入沒有 public 資料表的 Compose 專案**；腳本會拒絕覆寫既有家庭資料。先在另一個 Compose 專案準備空白 volume，例如 `ims-restore-drill`，確保該專案尚未啟動 API（API 首次啟動會執行 migration 並建立表）。

```bash
python3 scripts/service_backup.py restore ~/ims-backups/ims-YYYYMMDDTHHMMSSZ \
  --project ims-restore-drill --confirm RESTORE_EMPTY_STACK
```

腳本先驗證 SHA-256 與 media tar 路徑，再匯入資料庫、圖片並啟動 API/Web；不啟動 nginx，避免與原服務的 80 port 衝突。演練時可用 `docker compose --project-name ims-restore-drill exec -T api` 檢查健康狀態、資料筆數及圖片檔案。若需在瀏覽器驗證，先為演練專案設定不同的 nginx port，再啟動 nginx，以家庭帳號登入並開啟物品圖片。

正式災難還原時，保留原 volume，建立新專案；核對 `settings.env` 並以安全方式配置該環境的 `.env`。還原後檢查登入、物品清單、圖片、盤點與通知設定，再切換流量。不要在還原前對原服務執行 `docker compose down -v`。

### 家庭版還原後驗證

1. 登入原物主與一名家人，核對私人物品不可互見，共享物品與可用量一致。
2. 以別名查詢、核對末頁筆數、位置、週期提醒與清單勾選狀態。抽查分帳、預留及合併來源歷程。
3. 比對備份前後實際下載的圖片與附件內容。資料表筆數相同仍可能有媒體遺漏。
4. 若在隔離環境演練，先停用外部投遞與排程，避免重複通知。正式切換前再核對設定與排程。

## 從設定檢查備份狀態

管理員開啟「設定 → 系統健康」後，按「重新檢查」即可更新畫面。請區分以下日期。

- **建立與校驗**　整站工具完成備份並校驗檔案後，在媒體卷的 `.ims-status/verified.json` 寫下時間。個人匯出及獨立執行 `verify` 不更新站台紀錄。
- **還原**　還原到新站時保留原備份建立時間，另列還原時間。這樣能看出還原的資料有多舊。
- **失敗與未知**　備份過程發生例外時，工具會嘗試更新 `.ims-status/failed.json`。若比上次成功更新，兩筆都顯示。舊版備份、主機中斷、權限問題或無法寫入媒體卷，可能使時間缺漏或落後。請交叉檢查主機日誌和實際備份。

上述紀錄只提供狀態，無法證明檔案仍存在於異地。媒體可用空間以所在檔案系統為準，登錄檔案數和大小只統計資料庫的圖片與附件。

## 排程健康

完整備份只保護資料；到期提醒另由外部 cron 觸發。設定頁「提醒排程」顯示上次 job 執行時間及停跑警告，也提供測試通知按鈕，可查看站內及已設定外部管道的送達結果。測試通知不會代替排程觸發；兩項都要檢查。
