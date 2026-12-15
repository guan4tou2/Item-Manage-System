# 使用需求與功能對照（v2）

本文件回答「使用者要完成什麼、從哪裡操作、系統目前提供什麼，以及有哪些限制」。範圍依現行 Web 路由、API、[功能詳述](../../FEATURES.md)與[使用手冊](../../User_Manual_zh-TW.md)核對；「已實作」表示原始碼有對應功能，不代表本輪已把每個外部服務或實體裝置驗收完。需求優先序與中斷恢復流程見[使用者流程](user-flows.md)。

## 使用者與權限

| 使用者 | 主要任務 | 權限邊界 |
| --- | --- | --- |
| 個人或家庭成員 | 找到物品、記錄庫存、掃碼、處理到期與盤點 | 管理自己擁有的資料；借出及分享依物品與群組授權 |
| 小型團隊的群組成員 | 共用物品與清單、確認借還和盤點結果 | 群組 `admin` 管理成員，`editor` 可編輯獲授權內容，`viewer` 可檢視，也能回報專門指派給自己的家庭提醒。API 仍檢查權限 |
| 自架維護者 | 建帳號、設定整合與排程、備份及還原 | 系統管理權與群組角色不同；外部管道、排程及儲存空間需自行設定 |

## 任務到功能

| 需求與完成結果 | 使用入口與現有功能 | 現況與限制 | 驗證線索 |
| --- | --- | --- | --- |
| 第一次進入：能建立帳號、登入並找回密碼 | `/login` → `/signup` → `/dashboard`；`/forgot-password` 寄送重設連結，`/reset-password` 設新密碼；無 SMTP 可由維護者在主機互動重設 | 已實作；自助復原須設定 SMTP 並能收信；寄送回覆不揭露帳號是否存在 | [註冊](../../apps/web/tests/signup.spec.ts)、[帳號復原](../../apps/api/tests/test_operator_reset.py)、[主機操作](../../Deployment_Guide_zh-TW.md#沒有-smtp-時復原帳號) |
| 現場查找：用名稱、條碼或位置找到正確物品 | `/items` 關鍵字與分類／位置／標籤／到期篩選；`/scan` 相機或手動輸入；物品與位置 QR 標籤 | 已實作；相機需瀏覽器權限，同條碼多筆須選候選；載入失敗與真正零筆顯示不同狀態 | [清單與錯誤恢復](../../apps/web/tests/items-crud.spec.ts)、[掃碼](../../apps/web/tests/scan.spec.ts) |
| 建立與整理：記錄數量、放置處、分類及自訂資訊 | `/items/new`、物品詳情與編輯；`/items/trash` 復原本人誤刪物品；分類、位置、自訂欄位與樣板 | 已實作；位置為任意深度樹，物品採 soft delete，回收站只顯示本人資料 | [物品操作](../../apps/web/tests/items-crud.spec.ts)、[使用手冊](../../User_Manual_zh-TW.md#管理物品) |
| 庫存可信：補貨、批次效期與成本可核對 | 物品詳情的批次、數量歷程；儀表板與清單的到期／低庫存提示 | 已實作；批次物品的總量由批次決定，未定價批次估值以 0 計；提醒須有外部排程 | [批次](../../apps/web/tests/items-batches.spec.ts)、[功能詳述](../../FEATURES.md) |
| 盤點不重複扣貨：記錄實盤、檢查差異、完成結算 | `/stocktakes` 建單、跨頁選品；可先備妥離線快照，斷線記錄，連線後同步再結算 | 已實作；離線需先準備，僅本裝置保存；庫存基準變動拒絕舊記錄，未同步前不能完成 | [離線盤點](../../apps/web/tests/offline-stocktake.spec.ts)、[API 測試](../../apps/api/tests/test_stocktake.py) |
| 借還與協作：知道誰拿走、何時歸還、自己能否修改 | 物品借出紀錄、`/collaboration` 群組與角色；`/lists` 清單 | 已實作；`viewer` 僅檢視，公開清單連結只揭露白名單資料 | [檢視者](../../apps/web/tests/viewer-role.spec.ts)、[清單分享](../../apps/web/tests/list-share.spec.ts) |
| 把清單交給未登入的人閱讀 | 清單詳情建立 `/share` 唯讀連結，可選效期與是否顯示價格 | 已實作；完整連結僅建立時顯示，預設隱藏價格，可撤銷；遺失需重建 | [清單分享](../../apps/web/tests/list-share.spec.ts) |
| 及時知道風險與變化 | `/notifications`、`/reports`、儀表板及統計；`/settings/reminders` 顯示停跑警示及測試通知的各管道結果 | 站內功能已實作；外部通知要設定管道，週／月報與到期掃描仍由外部 cron 呼叫 | [通知偏好](../../apps/web/tests/notification-preferences.spec.ts)、[排程指南](../scheduling.md) |
| 從照片、收據或自然語句減少輸入 | 物品 AI 建議、草稿佇列、收據核對、AI 搜尋與問答 | 條件式功能；需啟用 AI 服務，搜尋／問答另需使用者同意資料分享；結果仍須人工核對 | [AI 說明](../ai.md)、[AI 測試模式](../DEVELOPMENT.md#驗證入口) |
| 批次搬移資料及復原帳號資料 | `/settings/data` CSV 匯入／匯出；`/settings/backup` 個人 JSON 匯入／匯出；維護者使用完整服務備份腳本 | JSON 不含圖片檔案、稽核紀錄及 API 權杖；完整服務備份包含 PostgreSQL、media 與設定，還原僅能進入空白環境 | [備份測試](../../apps/web/tests/backup.spec.ts)、[完整服務備份](../operations/service-backup.md) |
| 斷線時避免遺失已開啟的工作 | PWA 離線頁、物品新增／編輯／刪除佇列；已準備的盤點可離線記錄後手動同步 | 有限制；物品修改／刪除需先開過；離線盤點需連線準備快照並於回線後同步，批次、AI、圖片上傳仍需連線 | [離線編輯](../../apps/web/tests/offline-edit.spec.ts)、[離線盤點](../../apps/web/tests/offline-stocktake.spec.ts) |

## 家庭版驗收範圍

| 家庭情境 | 完成條件與限制 | 可重現測試 |
| --- | --- | --- |
| 家人加入但個人物品要保密 | 單次邀請或 QR 加入後只看得到明確分享給該家庭的物品。詳情、條碼、搜尋和清單遵守同一範圍。擁有者管理內容，家庭編輯者可操作共用庫存。 | [群組權限](../../apps/api/tests/test_household_access.py) |
| 同時取用、整包補貨、誤觸復原 | 基本單位記帳，整包換算，批次優先扣最早到期。從門檻以上跌破才提醒。依近 30 天紀錄估算，不足時不顯示假數字。 | [庫存異動與分裝](../../apps/api/tests/test_inventory.py) |
| 家人分工補貨 | 同一範圍同品項只有一筆未結採買，可認領、暫緩、分次購買，收到才加庫存。未建檔商品收貨才建物品。可記錄實付與退款、核對商店單價及剩餘預算。 | [採買](../../apps/api/tests/test_shopping.py) |
| 開封、保固、濾芯、暫離原位 | 日期用臺北時間，開封及保固日期不隨延後改變。定期保養從完成日計算下次。一般完成不扣庫存。物主選「完成並扣耗材」時，扣量失敗會保留原提醒。到期摘要沿用 expiry-scan 與即將到期的通知偏好。已指派的提醒另依成員狀態通知負責人。 | [家庭提醒及清單](../../apps/api/tests/test_home.py) |
| 回程、搬家、外出核對 | 我的家提供旅行、露營、搬家、防災包、親子、寵物外出、上學、換季整理及寵物日常九種清單。每次建立獨立清單，重新勾選會保留項目。 | [清單](../../apps/api/tests/test_home.py) |
| 地下室無訊號，兩台裝置先後盤點 | 先下載本人位置副本或準備本人盤點。快照記錄物品版本及原盤點時間。同步遇到新版本保留衝突，不能覆寫。 | [盤點](../../apps/api/tests/test_stocktake.py)、[本機佇列](../../apps/web/lib/offline/stocktake.test.ts) |
| 訪客偶爾幫忙、家人分區盤點 | 可邀請限時檢視者、遮蔽成本與備註。共同盤點連線使用，重複清點須核對最新數字。 | [群組](../../apps/api/tests/test_groups_routes.py)、[盤點](../../apps/api/tests/test_stocktake.py) |
| 用完開封品、家人回報 | 開封餘量隨取用減少，撤銷時恢復。存放方式可變更，浪費只計已知成本。受指派者可回報。 | [食品與回報](../../apps/api/tests/test_food_plus.py) |
| 幾張椅子借給不同家庭 | 支援部分歸還，在外數量受庫存保護。查資產、整理復原與移箱各自檢查物主或操作權。 | [家庭資產與借還](../../apps/api/tests/test_living.py) |
| 用手機快速取用、共用平板 | 語音或文字先解析品項與數量，提交前可切換整包。共用平板可設定閒置登出、放大和首頁順序。 | [指令解析](../../apps/web/lib/household-command.test.ts)、[操作流程](user-flows.md) |
| 換機後保留購物與維修資料 | 個人 JSON v6 保留文字與可重建的關聯。檔案、共同盤點、異動撤銷與成員身分需完整服務備份。 | [採買還原](../../apps/api/tests/test_shopping_backup.py)、[資產還原](../../apps/api/tests/test_living.py) |
| 同一物品重複建檔、用不同稱呼尋找 | 候選比對後由物主確認。只合併相容的庫存，保留來源歷史。目標已有異動時拒絕撤銷。 | [合併與換算](../../apps/api/tests/test_consolidate.py) |
| 搜尋時需要知道拿得到多少 | 同列顯示位置、可用量。5 張椅子借出 2 張並預留 2 張，最多還能取用 1 張。簡易模式可看圖選物、按鍵朗讀。 | [家庭操作](../../apps/web/tests/household-routines.spec.ts) |
| 米、調味料與清潔劑只取部分 | 使用可整除的基本單位換算，拒絕無法精確表示的份量。既有異動或批次不改寫歷史單位。 | [份量測試](../../apps/api/tests/test_consolidate.py) |
| 尋找、預留、歸位與孩子回報 | 依有效家庭權限查詢。任務回報和確認分開，過期或取消的預留不占可用量。 | [家庭交接](../../apps/api/tests/test_handoff.py) |
| 家人代墊、退款後重算 | 個別份額合計等於帳款，可部分結清。退款多於未清額時產生反向待還。 | [分帳](../../apps/api/tests/test_settlement.py) |
| 半夜減少打擾、白天集中查看 | 安靜時段保留重要提醒，未讀摘要由排程觸發、依使用者時區去重。 | [通知時段](../../apps/api/tests/test_notification_schedule.py) |
| 連續新增、記住條件與共用裝置 | 保留新增位置與分類，篩選需主動記住。換人前檢查待同步物品與盤點。 | [家庭操作](../../apps/web/tests/household-routines.spec.ts) |

## 建檔、核對與維護

| 家庭需要 | 可觀察的結果 | 驗證 |
| --- | --- | --- |
| 第一次整理家中物品 | 可分別套用房間和分類，選擇是否建立家庭。先列出沿用與新增數量，確認才寫入。 | [設定與回訪](../../apps/api/tests/test_welcome.py) |
| 一週後重新接手 | 至少 7 天未使用後，能看到有權查看的近期變更及待辦。確認已看過才收起摘要。 | [設定與回訪](../../apps/api/tests/test_welcome.py) |
| 知道庫存多久沒核對 | 詳情區分實盤與舊紀錄日期，整理頁可找尚未盤點與逾期物品。 | [庫存整理](../../apps/api/tests/test_inventory_review.py) |
| 查出可能錯誤的庫存 | 標示失效關聯、數量不一致與重複條碼，保留人工核對及修正權。 | [庫存整理](../../apps/api/tests/test_inventory_review.py) |
| 分次補齊建檔資料 | 可按缺位置、分類、照片篩選，直接開啟該物品編輯。 | [庫存整理](../../apps/api/tests/test_inventory_review.py) |
| 分享前知道家人看到什麼 | 新增、詳情與批次分享先預覽。取消不變更，版本變動需重新核對。 | [分享預覽](../../apps/api/tests/test_share_preview.py) |
| 盤點中途遇到更新 | 依裝置與帳號列出待同步變更，更新前再查一次，其他分頁保留編輯畫面。 | [更新與離線盤點](../../apps/web/tests/offline-stocktake.spec.ts) |
| 家中有一人維護服務 | 管理員能查整站備份、排程、通知與媒體磁碟，缺少紀錄時如實顯示。 | [系統健康](../../apps/api/tests/test_operations.py) |

## 尚待決定與驗證的界線

- **完整災難復原**：維護者可用[完整備份工具](../operations/service-backup.md)備份與還原 PostgreSQL、圖片與設定；仍需由家庭維護者設定異地副本、定期演練並決定可接受資料遺失時間。
- **離線範圍**：盤點支援事先準備後離線記錄，需重新連線手動同步。批次管理、圖片上傳、首次離線啟動仍不支援。
- **外部服務驗證**：AI、通知投遞、外部 cron、真實相機及瀏覽器自行觸發 Background Sync，不能以路由存在或 stub 測試視為實際服務有效。實體 iPhone 本輪離線；已完成的是桌面瀏覽器與行動 Safari 模擬驗證。

功能細節和 API 行為以[功能詳述](../../FEATURES.md)及實作為準；逐步操作見[使用手冊](../../User_Manual_zh-TW.md)，視覺與互動規則以[DESIGN.md](../../DESIGN.md)為準，操作驗收見[v2 驗收清單](../qa/acceptance.md)。
