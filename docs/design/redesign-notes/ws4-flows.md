# WS-4 掃描、採買、盤點、清單、公開分享

分支 `redesign/ws4-flows`。範圍：`/scan`、`/shopping`、`/stocktakes`、`/stocktakes/[id]`、`/lists`、`/lists/[id]`、`/share`。
檢查編號對照 `output/ui-audit/report.md`（S-xx、§4 列）與 `output/real-ops/report.md`（RO-xx）。
截圖在 `output/redesign/ws4/`，檔名 `<route>-<寬度>-<主題>-<before|after>[-狀態].png`。

## 1. `/scan`

改了什麼

- 桌面（≥1024）左邊是取景與輸入框，右邊是結果；手機由上而下是取景、輸入框、結果，暫停時取景框收成一列。（§4 掃描列、S-05）
- 掃到物品標籤或只有一件命中的條碼，留在掃描頁顯示現有數量，直接「取用」或「補貨」，有復原。連續掃描不用來回切頁。
- 沒有相機或權限被拒時收起取景框，輸入框是主要路徑；桌面自動聚焦，USB 掃描器可以連續掃。
- 載入期間畫出同樣版面的骨架（稽核的 scan loading state）。
- RO-27：相機啟動失敗時另外查 `navigator.permissions`，權限被拒顯示「到網站設定允許相機，或直接輸入條碼」，不再是一般錯誤。
- RO-35：手動輸入框接受貼上的電子發票 QR 內容，直接進發票匯入。
- RO-37：8／12／13 碼的檢查碼不對時，未知條碼卡先說「檢查碼不符，可能少打或打錯一碼」，再說查不到。

刪掉什麼

- 頁首說明、解碼結果除錯區塊、重複的提示：`scan.instruction`、`scan.camera.idle`、`scan.camera.grantPermission`、`scan.result.*`、`einvoice.scanHint`、`einvoice.merchant.hint`、`einvoice.confirmHint`、`barcodeLookup.disabledHint`、`barcodeLookup.createHint`、`barcodeLookup.createBarcodeOnlyHint`。
- 保留 `barcodeLookup.history.deletedIntro`：它說明為什麼會出現已刪除物品的資料，少了會讓人以為是重複。

次數（手機與桌面相同）：掃到已有物品後取用 1 件，改版前要進物品頁再按取用；現在在掃描頁 1 按。

## 2. `/shopping`（稽核最差頁面第 5 名、RO-08）

改了什麼

- 卡片改成一列一項，桌面有欄位標題列（品項、說明、數量），手機兩行。每列只有一個主要動作，由伺服器的 `available_actions` 決定：「已買」或「入庫」。其餘動作、「記錄數量與金額」、活動紀錄與歷史單價收進列尾選單。（S-05、§4 採買列）
- 「已買」一按完成剩餘數量並跳出可復原的 toast；「入庫」一按入庫，復原會做一筆退回。超過一項可入庫時有「全部入庫」。
- 新增改成頁面上的一行表單：輸入名稱、Enter 加入，輸入時列出庫存裡同名的物品。預設加到上次用的範圍，沒有紀錄時是第一個可寫的家庭。取代原本的對話框。
- 409 不再無聲：別人先認領時該列顯示「某某已先認領這一項。」，對話框保留已輸入的內容並提示重送。（RO-08）
- 分頁、範圍、商店篩選放進網址，重新整理後還在。
- 建議補貨、預算、常購、分帳在桌面放右欄，手機放清單下方；拿掉外層卡片。
- 取消採買是破壞性確認，預設焦點在「關閉」。（S-11）

刪掉什麼：`manual-shopping-dialog.tsx`、每列展開的活動紀錄與比價區塊、`shopping.manualHelp`、`shopping.manualAdd`、`shopping.chooseItem`、`shopping.searchItems`、`shopping.noMatchingItems`、`shopping.item`、`shopping.moreActions`、`shopping.confirm.receive`、`shopping.received`、`shopping.pending`、`shoppingPlus.existingItem`、`shoppingPlus.unlistedItem`、`shoppingPlus.createsAtReceipt`、`settlement.loadError`、`settlement.retry`。`settlement.splitHelp`、`confirmHelp`、`reverseHelp` 各縮成一句。

次數

| 工作 | 改版前 | 改版後 |
| --- | --- | --- |
| 一項從待採買到入庫 | 6 按 | 2 按（已買、入庫）；多項時 N＋1 按（全部入庫） |
| 手動加一項 | 3 按＋輸入 | 輸入＋Enter |

## 3. `/stocktakes`、`/stocktakes/[id]`（稽核最差頁面第 4 名、RO-09、S-18）

改了什麼

- 清單與盤點畫面分成兩個路由。清單頁是開始表單加一列一場盤點；名稱可以不填，預設「盤點＋今天日期」。
- 盤點畫面一列一件物品，依位置分組，數量欄預先填帳面數量：數量沒錯按「相同」，有差就改數字按 Enter。記錄後焦點移到下一列。
- 搜尋框接受名稱或條碼；USB 掃描器掃到單一命中會直接跳到該列的數量欄。
- 進度列固定在上方，分頁「未盤／已盤／差異」放進網址。
- 完成對話框列出差異與未盤件數；取消盤點是破壞性確認。已完成或已取消的盤點唯讀，沒有「完成」「取消」。
- 只剩一個 `<main>`（S-18）；找不到名稱的物品顯示「已刪除的物品」，不顯示 UUID。
- 連線失敗在該列顯示原因；只有個人盤點且已準備離線資料時才存到本機。家庭盤點的 409 顯示「別人剛盤過」。

刪掉什麼：`stocktakes-client.tsx`、分頁式原生 `<select>` 選物品、統計磚、符合／短少／超收三個分組、43 個訊息鍵（含 `subtitle`、`createDescription`、`createTitle`、`scanDescription`、`scanTitle`、`offlineDescription`、`retryDetail`）。`offlineConflictHint` 縮成一句做法。

次數

| 工作 | 改版前 | 改版後 |
| --- | --- | --- |
| 盤 29 件 | 89 按＋29 次輸入 | 數量相同的每件 1 按；有差的每件 1 次輸入＋Enter |
| 第一個數量欄的位置（手機） | 往下 3.4 個畫面 | 第一個畫面內（y≈439／812） |
| 開始盤點 | 輸入名稱＋1 按 | 1 按 |

## 4. `/lists`、`/lists/[id]`

改了什麼

- 清單頁：卡片格改成一列一份，列出類型、日期、預算與「已完成 N／M」。類型篩選只列有清單的類型，放進網址。補上讀取失敗（可重試）與空白狀態（有建立按鈕）。（S-05）
- 詳情頁：返回連結取代麵包屑（S-13）；新增項目移到清單上方，Enter 連續新增，失敗時保留已輸入的名稱並顯示原因。
- 整列都能點來勾選（原本只有 16px 的核取方塊）。
- 拖曳把手是 44px 的按鈕，有中文名稱，鍵盤可用空白鍵＋方向鍵排序；列尾選單可「上移」「下移」，不靠拖曳也能排序。`<ul>` 裡不再夾 `<div>`。
- 刪除項目不再是一按就消失：從選單刪除後跳出可復原的 toast，復原會放回原來的位置。
- 刪除清單是破壞性確認，標題寫出清單名稱，內文寫出會一起刪掉幾個項目；失敗時留在對話框顯示原因。（S-11）
- 新增清單對話框是表單，Enter 送出，欄位有「清單名稱」標籤，失敗會顯示原因。
- 分享對話框：撤銷是破壞性按鈕，時間用共用的 24 小時格式，說明各縮成一句。

刪掉什麼：`list-card.tsx`、`kind-badge.tsx`（圖示徽章）、數量為 1 時的「×1」、`lists.detail.entryCount`、`lists.detail.dateRange`、`lists.new.titlePlaceholder`、`lists.entry.field*`。

次數

| 工作 | 改版前 | 改版後 |
| --- | --- | --- |
| 建立清單 | 1 按＋輸入＋1 按（Enter 無效） | 1 按＋輸入＋Enter |
| 加一項 | 捲到清單底部＋輸入＋Enter | 輸入＋Enter（在清單上方） |
| 刪一項 | 1 按，無法復原 | 2 按，可復原 |

刪一項多一按是刻意的：換來 44px 的目標與復原。

## 5. `/share`

- 拿掉眉標與類型徽章；項目是列不是標題，完成狀態用勾選框樣式加上螢幕閱讀器文字。
- 標題下一行是類型、日期、進度；數量寫成「×N」，不再是半形冒號的「數量: 2」。
- 缺少連結、連結無效或過期、讀取失敗各有自己的說明：前兩者告訴對方向分享的人要連結，讀取失敗只給「重試」。`publicList.errorHelp` 刪除。
- 未登入可讀、沒有核取方塊、沒有導覽、`noindex` 都沒有變。

## 6. 驗證過的狀態

全部用 Playwright 實際操作，寬度 375 與 1280（清單另外 768 截圖），淺色與深色。

- 掃描：輸入條碼找到物品→取用→復原；多件命中；未知條碼；檢查碼錯誤；貼上電子發票內容；相機無法啟動。
- 採買：鍵盤新增、從建議挑選、已買→復原、已買→入庫（庫存 +2）→復原（庫存 −2）、記錄數量與金額、活動紀錄、兩個工作階段搶同一項、對話框衝突後重送、取消、完成紀錄分頁重新整理後保留、API 中斷→重試、空帳號、檢視者。
- 盤點：開始→盤點→一按相同→條碼＋Enter→差異→重盤→重新整理後進度還在→完成（庫存確實套用，之後已還原）→唯讀；取消；列上的連線錯誤；清單讀取失敗；離線準備→離線記錄→同步。
- 清單：建立、連加三項、點列勾選、選單下移、鍵盤拖曳排序、刪除→復原回原位、建立分享連結、訪客開啟、撤銷後訪客看到失效、`/share` 缺少連結、`/share` 讀取失敗、刪除清單、類型篩選留在網址、清單讀取失敗、空帳號、檢視者。
- 英文介面（768）：五個頁面只剩使用者自己的資料是中文，沒有水平捲動。

## 7. 實際操作檢查（RO）處理結果

| 編號 | 結果 |
| --- | --- |
| RO-08 | 已修。6 按變 2 按；每個動作有 toast 與復原；搶輸的人看得到原因；手動新增預設加到家庭。 |
| RO-09 | 已修。一列一件、一按相同；數量欄在第一個畫面；一個 `<main>`；已完成的盤點沒有取消／完成。 |
| RO-27 | 已修。權限被拒有專屬說明與手動輸入。真正的「拒絕」狀態只有單元測試涵蓋，見第 12 節。 |
| RO-35 | 已修。手動輸入框接受電子發票 QR 內容。 |
| RO-37 | 已修。檢查碼不符有專屬說明。 |
| RO-39 | 我的命名空間沒有英文殘留或中文殘留（兩個語系逐鍵比對，英文介面實際看過）。日期格式與歡迎通知屬於基礎層。 |

沒有退步的項目：掃到條碼→物品、搶認領由伺服器收斂、入庫後庫存正確、完成盤點列出差異並精確套用、分享連結未登入唯讀。

## 8. 需要擁有者決定

1. 掃到單一物品時留在掃描頁就地取用／補貨。DESIGN §7.5 原本寫的是跳到物品頁。
2. 一按「已買」不記錄金額、商店、效期；要記錄得從選單開「記錄數量與金額」。需要效期批次的庫存物品仍會開對話框。
3. 入庫的「復原」是做一筆退回，該項目留在完成紀錄裡。要真正撤銷入庫需要改 API。
4. 手動新增預設加到家庭清單（RO-08 的要求）；只想加到個人要自己切一次，之後會記住。
5. 盤點沒有做「全部相同」：一次把整區標成相同等於沒盤。
6. 盤點的數量欄預填帳面數量，方便一按相同，代價是盲盤（不看帳面）做不到。
7. 別人已認領的採買項目，我這邊只能「取消認領」，這是伺服器給的動作清單。
8. 盤點畫面沒有加相機掃描，只支援輸入與 USB 掃描器。
9. 清單的金額一律用 TWD 顯示，因為清單摘要沒有幣別欄位。

## 9. 給其他工作流的請求

- WS-1：toast 裡的「復原」按鈕高度 36px，低於 44px。
- WS-1：DESIGN §7.5 掃描結果的行為要跟著第 8 節第 1 點更新。
- WS-1／後端：`familyPlus.countConflict` 的文字叫人「重新選擇物品」，新的盤點畫面沒有選擇物品這個步驟；我另外用了 `stocktakes.countConflict`。
- WS-2：詳情頁沿用 `components/home/checklists` 的 `ResetChecklist`，沒有改它。

## 10. 訊息鍵

只動自己的命名空間，兩個語系同步。

- 新增：`scan.camera.resume`、`scan.hint`、`scan.item.*`（12 個）、`barcodeLookup.checkDigit`、`shopping.columns.*`、`shopping.action.{bought,boughtDetails,boughtFor,receiveShort,receiveFor,purchaseDetails}`、`shopping.{amount,bought,receivedNamed,purchaseUndone,receiveUndone,undoFailed,conflictClaimed,conflictChanged,conflictDialog,conflictUnavailable,moreFor,eventsFor,receiveAll,receivedAll,receivedSome,addedNamed}`、`shopping.quickAdd.*`（9 個）、`shoppingPlus.unlisted`、`stocktakes.*`（34 個，見第 3 節的畫面）、`lists.filter.label`、`lists.new.titleLabel`、`lists.detail.progress`、`lists.unavailable`、`lists.entry.{emptyReadOnly,addLabel,add,reorder,more,moveUp,moveDown,delete,deleted,restoreFailed,failed}`、`publicList.{missingHelp,progress}`。
- 改寫：`scan.camera.{denied,error}`、`shopping.confirm.{purchase,cancel}`、`settlement.{splitHelp,confirmHelp,reverseHelp}`、`stocktakes.{namePlaceholder,notePlaceholder,noItems,confirmCompleteBody,offlineConflictHint}`、`lists.actions.{confirmDelete,confirmDeleteBody}`、`lists.detail.{budget,spent,overBudget}`、`lists.empty.{title,cta}`、`lists.entry.empty`、`listShare.{description,revokeDescription}`、`publicList.{invalidHelp,readonly,empty,budget}`。
- 刪除：各節「刪掉什麼」列出的鍵，加上 `scan.candidates.quantity`、`scan.external.{source,notFound,unavailable,unsupported}`、`einvoice.errors.retry`、`barcodeLookup.retry`、`publicList.{heading,price,quantity}`。
- 保留給別人用：`lists.new.cancel`、`lists.new.create`（協作元件）、`shopping.{loadError,retry,added,viewEntry}`（物品頁的加入採買）、`shopping.reviewRestock`（首頁）。

稽核列出的 21 個說明鍵：刪除 12 個，縮短 8 個，保留 1 個（`barcodeLookup.history.deletedIntro`）。

## 11. 使用手冊要更新的行為

- 掃描：掃到物品後在同一頁取用／補貨；沒有相機時直接輸入；輸入框可以貼電子發票內容。
- 採買：新增是頁面上的一行；「已買」「入庫」各一按且可復原；「全部入庫」；其餘動作在列尾選單；別人先認領時會看到提示。
- 盤點：清單頁與盤點頁分開；按「相同」或改數字按 Enter；分頁「未盤／已盤／差異」；完成前會列出差異。
- 清單：點整列勾選；刪除項目可復原；選單可上移下移；刪除清單會寫出清單名稱。
- 公開分享頁：三種失敗狀態的文字。

## 12. 沒有驗證到的項目

- 真正的相機解碼，以及瀏覽器回報「權限被拒」的畫面：headless Chromium 一律丟 `NotSupportedError`，只能用單元測試涵蓋。
- `apps/web/tests` 底下的 e2e 規格（scan、stocktakes、offline-stocktake、lists、list-share）已改成新的選擇器，但沒有執行。
- 搶認領是用兩個管理員工作階段測的；QA 的成員帳號在測試家庭是檢視者，不能寫入。
- 滑鼠拖曳排序只測了鍵盤拖曳與選單上移下移。
- 768 寬度只有截圖與英文介面檢查，沒有整套操作。

## 13. 測試環境裡留下的資料

全部以 `ws4-` 開頭：數件測試物品、已完成或已取消的採買項目與盤點、三筆電子發票匯入。種子清單「春節返鄉行李」上建過一個分享連結。種子盤點「廚房季盤點」沒有動。
