# WS-2 首頁、我的家、通知

分支 `redesign/ws2-home`（只在本機提交，未推送）。範圍：`/dashboard`、`/home`、`/notifications`，
以及 `components/dashboard/*`、`components/home/*`、`components/notifications/*`、`components/inventory/household-activity.tsx`。
檢核編號見 [ux-guidelines-checklist.md](../ux-guidelines-checklist.md)；稽核編號（S-xx、§4）見 `output/ui-audit/report.md`；
RO-xx 見 `output/real-ops/report.md`。截圖在 `output/redesign/ws2/`。

## 1. 路由決定：到達頁是 `/dashboard`

- **最終到達頁：`/dashboard`（首頁）**。登入後、`/` 與頁首的「首頁」都到這裡。它只回答一件事：今天要處理什麼、東西在哪裡。
- **`/home`（我的家）保留，不轉址**。它是底欄第五格（DESIGN.md §7.1），而且有九項只存在這裡的功能
  （全部提醒與歷史、家庭交接、食品面板、庫存整理助手、整理與復原、住所與拆箱、生活清單、離線找物、這台裝置的設定）。
  把它轉到首頁會讓這些功能失去入口，所以改成移除兩頁的重複：首頁不再有我的家的分頁列，我的家不再有搜尋、協作、位置按鈕。
- 兩頁現在的分工：首頁＝需要注意的事（到期、低庫存、借出、七天內的提醒、最近活動）加搜尋；我的家＝家務工作區。
- **導覽不需要改動**（`components/shell/nav-items.ts` 的 `/dashboard` 與 `/home` 維持現狀）。

## 2. `/dashboard`

| 變更 | 原因 |
| --- | --- |
| 刪除七格統計磚（物品、總數量、分類、位置、倉庫、低庫存、借出中） | S-02、SLOP-10、SLOP-30：數字不能據以行動，也是「假儀表板」 |
| 刪除庫存估值卡（含「前往補成本」） | 估值在 `/statistics`；RO-02 指出檢視者也看到「前往補成本」 |
| 刪除最近物品、快速連結、我的家分頁列、掃描與採買按鈕、簡易模式切換 | SLOP-28（頁首與底欄已有同樣入口）、SLOP-29、S-06 |
| 到期區塊改為「已過期 N 件」「7 天內到期 N 件」兩列，各列最急的三件，整列連到同條件的物品清單 | S-12、DATA-03：原本統計 30 天卻標示 7 天，卡片 3 件、清單 2 件 |
| 到期與借出的數字改由物品清單（可見範圍）取得 | RO-02、S-12：統計 API 只算自己擁有的物品，受邀成員看到 0 與「一切安好」 |
| 低庫存列出現有／最低與「缺 N」，標題列連到採買的補貨建議 | COPY-03、TYPO-07 |
| 借出中：逾期的排最前，文字「逾期未還」，不只靠顏色 | A11Y-08、RO-13 |
| 最近活動用 `kind` 與物品名稱從訊息目錄組句（「鮮奶減少 1」「借出延長線給隔壁王太太」） | S-07、COPY-02、I18N-01、RO-13：原本顯示 `snapshot`、`-1 (inventory:use)`、`lent … to someone` |
| 時間用「3 分鐘前、2 小時前、昨天」，超過一週顯示日期 | RO-42、I18N-02 |
| 空的區塊整個不出現（低庫存、借出、提醒、最近活動、離開期間摘要） | SLOP-31、DESIGN.md §2.1 |
| 全新帳號只看到一句話與一個主要動作「設定家庭空間」，另有文字連結「直接新增物品」 | 第一次使用、SLOP-13、STATE-02 |
| 已加入別人家庭的成員沒有可見物品時：顯示「家裡還沒有共用物品」與「新增物品」，不顯示設定精靈；檢視者只有說明與「查看家人共用」 | RO-02 |
| 讀取失敗的區塊各自顯示錯誤與重試，並在伺服器恢復後自動重試（5 秒起，最長 30 秒） | STATE-03、RO-31 |
| 離開期間摘要改成安靜的一塊，只留變動清單與別處看不到的兩項待辦（採買、交接） | SLOP-03、SLOP-16、SLOP-28 |
| 版面：1024px 以上兩欄（到期與低庫存｜借出、提醒、活動），768px 兩欄，手機單欄；頁面寬度用 `PageFrame` | 桌面與手機同等重要 |

首頁的區塊順序：搜尋（含收藏）→ 到期 → 低庫存 → 借出中 → 提醒 → 最近活動。

## 3. `/notifications`

| 變更 | 原因 |
| --- | --- |
| 移除麵包屑與空白狀態的「回到首頁」 | NAV-05（頂層頁不需要）、SLOP-28 |
| 一列一則：整列可點（有連結的是連結，沒有的是按鈕），未讀有圓點、粗體與「未讀」文字 | NAV-03、A11Y-08；已讀不再用 `opacity-70`（A11Y-01） |
| 刪除鈕在同一列，名稱是「刪除「標題」」；移除寫死的英文 `Open notification` | A11Y-07、I18N-01、RO-42 |
| 刪除立即隱藏並顯示「復原」8 秒，時間到或離開頁面才送出；失敗時列會回來並說明原因 | STATE-04、STATE-05、DESIGN.md §7.4 |
| 篩選寫入網址（`?filter=unread`），未讀數顯示在分頁上 | NAV-02 |
| 沒有未讀時不顯示「全部標為已讀」 | STATE-08 |
| 載入、錯誤、空白改用 `QueryBlock`；未讀為空時提供「查看全部通知」 | STATE-02、STATE-03 |
| 超過 50 則時有「載入更多」 | PERF-04 |
| 低庫存通知在物品已補足時加註「已補足，現有 N」並拿掉補貨連結；物品已刪除時加註「這件物品已刪除」且不再是連結 | RO-11（介面部分） |

## 4. `/home`

| 變更 | 原因 |
| --- | --- |
| 頁首只留標題；刪除「協作」「位置」「找物品」三個按鈕 | SLOP-28 |
| 分頁固定順序（待辦、食品、整理、工具、這台裝置），寫入網址；刪除分頁排序 | NAV-02、SLOP-29 |
| 看圖找物從首頁移到「工具」；家庭動態從首頁移到「待辦」，沒有紀錄時不出現 | 首頁只放需要注意的事 |
| 所有區塊拿掉外框卡片與巢狀卡片，改用標題與分隔線；桌面兩欄 | SLOP-02、SLOP-03、worst offender #2、#8 |
| 區塊標題前的圖示（清單、搜尋、下載、資料夾、鈴鐺）全部移除 | SLOP-11 |
| 載入與錯誤改用 `BlockLoading`、`BlockError`，錯誤訊息走 `useApiErrorMessage` | STATE-02、STATE-03 |
| `window.confirm` 全部換成 `AlertDialog`（移除提醒、調撥住所、拆箱、重新勾選清單、切換使用者）；焦點在「取消」 | A11Y-13、STATE-05 |
| 撤銷庫存異動與還原已刪物品不再跳確認框，toast 寫出物品名稱 | DESIGN.md §7.4：可復原的動作不確認 |
| 整理與復原移除「通知其他系統（Webhook）」說明 | SLOP-27；Webhook 在設定 |
| 這台裝置：只留放大文字、閒置自動登出、切換使用者；刪除「常用操作」預設與分頁排序 | SLOP-29 |
| 資產面板的儲存結果寫在固定儲存列（「已儲存」或錯誤），不用 toast | WS-1 交接：手機上 toast 會蓋住固定列；STATE-06 |
| 行內的物品連結補到 44px 高 | HIG-01、TOUCH-02 |
| 語音輸入：瀏覽器不支援或 Permissions-Policy 封鎖麥克風時不顯示按鈕；開始收音才顯示「正在聆聽…」 | RO-29、STATE-08 |
| 日期時間改用 `lib/format/date`（不再用 `toLocaleString`） | I18N-02、RO-39 |

### 35 個說明文字的處理

- **刪除（14）**：`living.galleryHint`、`living.voiceHint`、`living.reviewHint`、`living.aiHint`、`living.automationHint`、
  `living.switchHint`、`living.quickNote`、`home.noteHint`、`home.hint`、`home.templateHint`、
  `dashboard.value.unpricedNote`、`dashboard.value.emptyNote`、`inventoryReview.recordedHint`、`inventoryReview.offlineHint`。
- **縮短（1）**：`welcome.setupDescription`。
- **保留但只在需要時出現（3）**：`living.transferHint`（調撥會清除收納位置，只在確認框）、`living.unpackHint`（只在確認框）、
  `living.autoHint`（開啟閒置登出後才出現：不會等待同步）。
- **保留（防止真的出錯）（3）**：`home.lookupHint`（共用裝置不要下載離線副本）、`living.journalHint`（紀錄不會改庫存數量）、
  `living.fileHint`（附件要儲存後才加入）。
- **不是說明文字，是欄位標籤或內容（14）**：`living.note`、`living.detail`、`home.note`、`items.batches.note`、`foodPlus.reportNote`、
  `handoff.note`、`handoff.reportNote`、`inventoryReview.linksDetail`、六個 `foodPlus.recipe.*.hint`（料理步驟本身）。

## 5. 刪除的檔案與功能

- 檔案：`components/dashboard/{quick-links,recent-items-card,stat-card,value-card}.tsx` 與其測試、`components/notifications/empty.tsx`。
- 首頁：七格統計、庫存估值卡、最近物品、快速連結、簡易模式、到期卡的「今天已彙總提醒」註記、`InventoryInsights` 摘要。
- 我的家：分頁排序、常用操作預設、Webhook 說明、頁首三個按鈕。
- 沒有只存在單一頁面而被刪掉的功能：估值在 `/statistics`，最近物品是物品清單的預設排序，其餘都有原入口。

## 6. 驗證過的狀態

以 Playwright 1.66.1 對 3102 的開發伺服器與共用 QA API 實際操作（腳本在工作階段暫存區，未提交），寬度 1280、768、375：

- 首頁：過期數字與點進去的清單總數一致；長品名不撐破版面；主內容所有連結與按鈕 ≥ 44px；搜尋；
  攔截 API 後顯示錯誤而不是「沒有到期」；重試恢復；延遲 2.5 秒顯示載入狀態；Tab 順序。
- 首頁（全新帳號）：一個主要按鈕、沒有空區塊；設定精靈開啟預覽後可取消（沒有套用，以免改動共用測試帳號）。
- 首頁（檢視者）：看得到共用物品的到期資訊，沒有新增按鈕。
- 通知：篩選重新整理後保留；刪除 → 復原（不送出請求）；刪除 → 8 秒後送出（含一次真的刪除自己造成的通知，重新整理後仍消失）；
  刪除後立刻離開頁面也會送出；讀取失敗與重試；開啟未讀通知會標為已讀並前往連結；復原 toast 在底欄上方。
- 我的家：五個分頁無水平捲動、目標 ≥ 44px；放大文字立即生效、重新整理後保留、可關閉；
  建立生活清單 → 勾選 → 重新勾選確認框 → 清除；提醒新增（物品頁）→ 首頁出現 → 我的家延後一天 → 移除確認框（取消保留、確認移除）；讀取失敗與重試。
- RO-11、RO-29、RO-31：見第 8 節。
- 亮色與深色各拍一輪 375、768、1280（`<route>-<width>-<theme>-<before|after>[-state].png`）。

## 7. 測試

- 單元測試：新增 `active-loans-card`、`activity-feed`（含 `describeActivity`、`formatRelativeTime`）、`use-auto-retry`、`household-search`（語音可用性）；
  改寫 `dashboard/page`、`expiry-card`、`low-stock-card`、`notifications/page`、`notification-item`。
- e2e 規格已依新文案與選取方式修改：`dashboard.spec.ts`、`notifications.spec.ts`、`living.spec.ts`、`household-routines.spec.ts`、
  `reminders.spec.ts`、`valuation.spec.ts`。**這些規格沒有執行**（見第 12 節）。

## 8. 實際操作檢查（RO）處理結果

| 編號 | 處理 |
| --- | --- |
| RO-02 | 已修正（介面）：首次使用與「沒有到期」都以使用者看得到的物品為準；已加入家庭的成員不會看到設定精靈；估值卡與「前往補成本」已移除。低庫存、借出明細、最近活動仍是擁有者範圍，等 WS-8 |
| RO-11 | 已修正（介面）：已補足與已刪除的通知有標示，已刪除的不再連到不存在的頁面。通知何時產生與是否自動消除屬 WS-8 |
| RO-13 | 已修正（WS-2 部分）：最近活動不顯示原始英文，舊格式的借用人也讀得出來；首頁借出列標示「逾期未還」。物品頁的逾期標示屬 WS-3 |
| RO-29 | 已修正：麥克風不可用時不顯示語音按鈕。正式站目前送出 `microphone=()`，所以正式站不會有語音按鈕，除非後端改標頭 |
| RO-31 | 已修正：失敗的區塊會自動重試；WS-1 的連線橫幅另有「全部重試」 |
| RO-39 | 我的命名空間在英文語系沒有殘留中文；日期由 WS-1 的 `formatDateTime` 處理。已儲存的歡迎通知內文是伺服器資料 |
| RO-42 | 已修正：相對時間用完整文字，沒有寫死的英文按鈕名稱 |

## 9. 需要擁有者決定

1. **我的家是否長期保留為底欄第五格**。這次保留並去除重複。若要併入首頁，需要先替九項功能各找一個入口。
2. **簡易模式已移除**（DESIGN.md §7.1、§7.7 仍提到它）。新的首頁本身就是精簡版；需要的話請改 DESIGN.md，或告知要恢復。
3. **撤銷庫存異動與還原已刪物品不再確認**。兩者都可以再做一次反向操作；若希望保留確認請告知。
4. **通知頁會為每件有通知的物品讀一次現況**（最多 20 件）以標示已補足或已刪除。WS-8 若讓伺服器自動消除過期通知，這段可以拿掉。
5. **正式站的語音輸入**：要保留功能就要放寬 `Permissions-Policy`，否則按鈕不會出現。

## 10. 給其他工作流的請求

- **WS-1**
  - 導覽不用改；到達頁是 `/dashboard`。
  - `components/dashboard/relative-time.ts` 的 `formatRelativeTime`、`daysFromToday` 建議移到 `lib/format/date`。
  - `components/dashboard/use-auto-retry.ts` 建議移到外框（與連線橫幅放在一起），讓所有頁面都自動恢復。
  - `Checkbox` 的可見尺寸是 16px，靠 `hit-area` 擴大；我的檢查腳本把它排除在 44px 量測之外。
- **WS-8／後端**：`/stats/low-stock`、`/stats/active-loans`、`/stats/activity` 改成可見範圍後，首頁這三塊會自動對受邀成員顯示，前端不用再改。
  `/stats/expiry`、`/stats/overview`、`/stats/value` 首頁已不使用。**沒有改 `apps/api`，也沒有重新產生 `packages/api-types`。**
- **WS-3**：`components/inventory/inventory-insights.tsx` 的摘要模式（不帶 `itemId`）首頁已不使用。物品頁的借出逾期標示（RO-13）。
- **WS-4**：生活清單範本仍在 `/home?tab=tools`；`/lists` 可以加一個連過來的入口。
- **WS-6**：放大文字與閒置登出仍在 `/home?tab=settings`（分頁名稱「這台裝置」）；若設定頁要收，請一併搬 `DeviceSettings`。
- **WS-7**：估值只剩 `/statistics`。

## 11. 訊息鍵

只改我的命名空間，`zh-TW` 與 `en` 同步，`lib/i18n/messages.test.ts` 通過。

- **新增（49）**：`dashboard.firstRun.*`（9）、`dashboard.activity.{quantityUp,quantityDown,quantityChanged,lent,lentTo,returned,edited,deletedItem}`、
  `dashboard.expiry.{count,expiredDays,dueToday,daysLeft}`、`dashboard.lowStock.onHand`、`dashboard.activeLoans.{lentTo,due,viewAll}`、
  `notifications.{unread,deleted,deleteFailed,markFailed}`、`notifications.filters.label`、`notifications.actions.deleteNamed`、
  `notifications.empty.{unread,showAll}`、`notifications.stale.{restocked,deleted}`、
  `living.{restored,undoNamed,restoreNamed,houseCount,transferNamed,transferConfirm,tabs,switchConfirm,stay,signOut}`、
  `home.{itemEmpty,confirmBody,keep,resetTitle}`。
- **移除（85）**：`dashboard.overview.*`（7）、`dashboard.value.*`（7）、`dashboard.recent.*`（3）、`dashboard.quickLinks.*`（4）、
  `dashboard.activity.{loading,empty,kindQuantity,kindLoanOut,kindLoanReturn,kindSnapshot}`、
  `dashboard.lowStock.{loading,empty,createRestockList,creatingRestockList,restockListTitle,restockCreated,restockFailed}`、
  `dashboard.expiry.{loadFailed,retry,expiredCount,expiringSoonCount,soonestExpired,soonestExpiring,remindedToday}`、
  `dashboard.activeLoans.{loading,empty,loanInfo}`、`welcome.{loading,applying,welcomeBack,retry,changes,todos,noTodos}`、
  `welcome.todo.{low_stock,food_expiring,reminders_due,loans_overdue}`、
  `living.{galleryHint,voiceHint,reviewHint,aiHint,automation,automationHint,switchHint,first,setup,family,sort,up,down,selectAction,quickNote}`、
  `home.{noteHint,hint,templateHint,simple,full}`、`notifications.actions.{markRead,delete}`、`notifications.empty.cta`、
  `foodPlus.{loading,retry,loadFailed}`、`handoff.retry`、`inventoryReview.{retry,recordedHint,offlineHint}`。
- **改寫（21）**：`dashboard.expiry.{title,allGood}`、`dashboard.lowStock.title`、`dashboard.activeLoans.{title,overdue}`、
  `welcome.{setupDescription,since}`、`welcome.todo.{shopping_open,handoffs_open}`、`home.{reminders,empty,noDue,cancel,resetConfirm}`、
  `living.{unsynced,queueUnknown,confirm,custom,tools,settings}`、`notifications.empty.title`。

## 12. 使用手冊要更新的行為

- 首頁不再有統計數字、庫存估值、最近物品與簡易模式。估值請到「統計」。
- 首頁的「已過期」「7 天內到期」點進去就是同一批物品；沒有需要處理的區塊不會出現。
- 第一次使用的帳號首頁只有「設定家庭空間」；受邀加入的家人不會看到它。
- 看圖找物在「我的家 → 工具」；家庭動態在「我的家 → 待辦」。
- 「我的家 → 偏好」改名為「這台裝置」，不再能調整分頁順序與常用操作。
- 通知：刪除後 8 秒內可以復原；篩選未讀可以加入書籤；已補足或已刪除物品的通知會標示。
- 撤銷庫存異動、還原已刪物品不再跳確認框；移除提醒、調撥、拆箱、重新勾選、切換使用者改為畫面內的確認框。
- 資產面板儲存後，結果顯示在「儲存」按鈕旁。
- 不支援語音或麥克風被封鎖時，搜尋框不顯示麥克風按鈕。

## 13. 沒有驗證到的項目

- **e2e 規格沒有執行**：它們會註冊新帳號並跑排程工作，共用的 QA API 不適合；六個檔案只通過型別與 lint。合併後請在獨立環境跑一次。
- **受邀的編輯者、零可見物品**的首次使用畫面只有單元測試，沒有瀏覽器操作（QA 帳號沒有這種組合）。
- **設定精靈的「套用」**沒有按下（會改動共用的空帳號）；只驗證預覽與取消。
- **切換使用者在有待同步資料時的確認框**只改了規格，沒有在瀏覽器操作離線盤點流程。
- **語音辨識真的收音**無法在無頭瀏覽器驗證；只驗證按鈕何時出現。
- 食品面板、庫存整理助手、住所調撥與拆箱只檢查版面、載入與錯誤狀態，沒有逐一做寫入操作（調撥與拆箱會改動共用資料）。
- 效能數字（LCP、INP、CLS）與螢幕閱讀器實機朗讀沒有量測。
- 正式（production）建置沒有跑；全部在 `next dev` 上驗證。
