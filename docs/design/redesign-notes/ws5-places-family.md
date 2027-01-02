# WS-5 位置與家人（Phase 59）

分支 `redesign/ws5-places-family`。範圍：`/locations`、`/locations/[id]/plan`、`/locations/labels`、
`/categories`、`/settings/taxonomy`、`/collaboration`、`/collaboration/groups/[id]`、`/join`。

## 0. 路由的最後決定

| 要做的事 | 路由 |
|---|---|
| 位置（樹、搬移、排序、刪除） | `/locations`，選到的位置在 `?at=<id>` |
| 分類 | `/settings/taxonomy` |
| 標籤 | `/settings/taxonomy?tab=tags` |
| `/categories` | **只剩轉址**，導向 `/settings/taxonomy` |
| `/settings/taxonomy?tab=locations`（舊連結） | 導向 `/locations` |

位置不再同時出現在兩個地方；`/settings/taxonomy` 的標題改成「分類與標籤」，右上有「管理位置」連到 `/locations`。

## 1. 各頁改了什麼

### `/locations`

- 桌面（≥ 1024px）兩欄：左邊是樹，右邊是選到的位置（上層路徑、下一層數量、直接放在這裡的前 8 件物品、
  查看全部物品／平面圖／列印標籤）。手機只有樹，點一列展開或收合。
- 只有一個「新增位置」按鈕。輸入 `廚房/冰箱/冷凍層` 一次建立多層（`/`、`／`、`>`、`›` 都算分隔），已存在的層直接沿用；
  表單送出後留著，可以連續輸入，Esc 關閉。重複名稱在欄位旁說明，不用 toast。
- 每一列的「⋯」選單在所有寬度都有：新增下一層位置、改名、搬移到…、上移、下移、查看物品、平面圖、列印標籤、刪除。
  手機的搬移是底部面板，桌面是右側面板；不需要拖曳就能搬移和排序。
- 桌面另有：拖到列的中間＝搬進去，拖到上下緣＝排到前後；F2 改名、Alt+↑/↓ 排序、Delete 刪除、方向鍵移動焦點。
  搬移後的 toast 可以復原。
- 展開狀態存在瀏覽器（`localStorage["ims.locations.expanded"]`），第一次來展開最上面兩層；重新整理後展開狀態與選到的位置都在。
- 刪除：裡面還有物品或下一層位置時，對話框標題是「『X』還不能刪除」，說明有什麼、怎麼處理（選目標後「搬移 N 件物品」、
  「查看底下的位置」），沒有刪除鍵；清空後同一個對話框變成「要刪除位置『X』嗎？」。
- 搜尋顯示符合的位置和它的上層；找不到時可以直接「新增『名稱』」。
- 說明正在編輯的是誰的位置（見 §3 RO-01）。唯讀帳號沒有任何編輯控制項，只有查看物品、平面圖、列印標籤。

### `/locations/[id]/plan`

- 返回連結回到 `/locations?at=<id>`。載入、錯誤、找不到位置改用共用的區塊狀態元件。
- 沒有平面圖時是一句說明加「上傳平面圖」（唯一的主要按鈕）；有圖之後三個動作都是次要按鈕。
- 沒有下一層位置時不顯示空的清單。移除確認點名位置、說明影響，確認鍵是 destructive。
- 檔案 input 不再用同一個名稱進無障礙樹（原本螢幕報讀器會讀到兩個「上傳平面圖」）。

### `/locations/labels`

- 選位置的清單改成分隔線列表，每列 44px、顯示完整路徑，有「全選／全部取消」。還沒選時列印按鈕是停用的。
- 沒有位置時說明並連到位置頁；產生失敗可以重試。QR 圖片的替代文字改走訊息目錄（原本寫死英文）。

### `/settings/taxonomy`（分類與標籤）

- 分類：巢狀的分隔線列表。行內新增、改名、移到其他分類底下（不能移到自己或自己的子分類底下）。
  同一層重複名稱由前端擋下並在欄位旁說明（API 不檢查）。刪除確認會說有幾件物品會變成未分類、幾個子分類會移到最上層。
- 標籤：用量以文字顯示（「3 件物品」「沒有使用」），改名、合併到其他標籤、刪除、清除沒有使用的標籤。
  合併、刪除、清除都先確認並說明後果；刪除失敗時對話框留著。
- 分頁在網址（`?tab=tags`）。外框用 WS-6 的 `SettingsPageShell`：桌面左側是設定的分區清單，手機與平板標題上方有回「設定」的返回連結。
- 位置、分類、標籤的長名稱換行顯示，不截斷（手機沒有右側內容欄，截斷後看不到完整名稱）。

### `/collaboration`（家人共用）

- 家庭群組是分隔線列表：名稱、人數、你的角色。沒有群組時說明能做什麼並提供「建立家庭群組」；唯讀帳號不提供。
- 有物品轉移時才顯示轉移區塊（`?tab=transfers` 捲到那裡）；轉移載入失敗會說明並可重試。

### `/collaboration/groups/[id]`

- 開頭一句「你在這個家庭群組是 X」加上這個角色實際能做的事。
- 成員列表；擁有者與管理員可以改角色、移除、（擁有者）移交擁有權，都在成員列的「⋯」。
- 邀請：選角色（檢視者另選期限）→ 產生連結。連結只顯示這一次，有複製鍵與 QR。也可以「用使用者名稱加入」。
- 「各角色可以做什麼」對照表。離開／刪除群組在頁尾，確認對話框點名群組並說明影響。
- LINE 群組區塊：伺服器有設定 LINE 才出現；未綁定時只有管理者看得到；載入失敗時不顯示（不擋住頁面）。

### `/join`

- 邀請內容在任何表單之前：哪個家庭群組、擁有者、目前人數、加入後的角色、檢視期限、連結有效到什麼時候。
  未登入也看得到，下面才是「登入」「建立帳號」；伺服器只收邀請註冊時直接說明需要註冊邀請連結。
- 連結失效、已使用、不完整時先說明原因，不出現加入按鈕。已經是成員時直接給「查看家庭群組」。
- 邀請碼從網址 `#` 取出後立刻從網址列移除，存在 sessionStorage，登入後回到 `/join` 繼續；登入成另一個帳號不會沿用上一個人的邀請。
- 同一個分頁再開第二個邀請連結（只有 `#` 變了）會重新讀取。

## 2. 刪掉的東西

- `/categories` 頁面內容、`/settings/taxonomy` 的「位置」分頁（`taxonomy.locations.*`）。
- 位置頁的拖曳提示句、每個節點上的「新增子節點」按鈕與第二個新增入口、項目數徽章（改成文字）。
- 平面圖頁的上傳／更換提示段落；標籤頁的選擇提示句與兩顆圖示按鈕。
- 家人共用的分頁列（群組／借用／轉移）與舊的 `household.*` 邀請、加入文案（`/join` 現在用 `join.*`）。
- LINE 群組區塊裡的推薦語氣文案。

## 3. 實際操作報告（`output/real-ops/report.md`）對應

| 編號 | 狀態 | 說明 |
|---|---|---|
| RO-01 | **只做介面部分** | 成員看到的位置、分類、標籤頁說明「這是你自己帳號的清單，擁有者建立的是另一份」；成員的空白狀態說明原因，不再出現「設定家庭空間」。沒有動 `apps/api`。 |
| RO-07 | 文案改成實際行為 | 編輯者：可以取用、補貨、採買、盤點、把自己的物品設為家人共用；物品的名稱、位置等由建立的人修改。 |
| RO-25 | 完成 | `/join` 顯示群組、擁有者、角色、期限；期限顯示成「1小時／1天／7天」。 |
| RO-32 | 完成 | LINE 群組區塊只在伺服器有設定 LINE 時出現，成員看不到未綁定的區塊。 |
| RO-33 | 完成 | 「新增下一層位置」、移除拖曳提示、單一新增按鈕、展開狀態保留、分類可以改名與搬移、面板關閉鍵有中文名稱。 |
| RO-39 | 我的命名空間已清 | `locations.*`、`taxonomy.*`、`collab.*`、`join.*`、`lineBot.group.*` 沒有殘留英文；`en` 只剩指令 `/綁定`（LINE 指令本身）。 |

保留清單逐項再確認過：失效邀請在表單之前說明、邀請連結只顯示一次且可以複製、手機位置選擇是底部面板、檢視者的唯讀文案、
390／768／1280 沒有水平捲動、對話框按 Esc 後焦點回到開啟它的控制項（這一項原本在「從選單或按鈕以 state 開啟」的對話框上
是壞的，已補上 `lib/hooks/use-return-focus.ts`，位置、分類、標籤、成員、平面圖的確認對話框都用它）。

## 4. 需要負責人決定

1. **RO-01 的後續**：現在位置、分類、標籤是每個帳號各一份。`locations.scope.*`、`locations.tree.emptyMember`、`taxonomy.scope.*`
   描述的是這個現況；WS-8 若改成全家共用一棵樹，這幾句要跟著改，頁面也要改讀節點上的擁有者資訊（目前 API 沒有這個欄位）。
2. **RO-07 的後續**：角色說明寫的是現在的權限。若 WS-8 讓編輯者可以修改家人共用的物品，`collab.roles.can.{editor,admin,owner}` 要改回來。
3. **邀請人顯示的是群組擁有者**：邀請紀錄沒有存「誰產生的」。管理員產生的連結，對方看到的仍是擁有者的名字。要顯示實際邀請人需要改資料表。
4. **LINE 群組區塊載入失敗時不顯示**（不顯示錯誤）。理由是它是選用功能，不該擋住成員管理；代價是管理者在失敗時看不到區塊。
5. **編輯者在位置／分類頁看得到編輯控制項**：因為那是他自己帳號的清單，這是正確的；等 RO-01 定案後要重新檢查。
6. **分類允許不同層同名**：前端只擋同一層重複。API 完全不檢查，其他入口（匯入、LINE）仍可能建立同層重複。

## 5. 給其他工作流的請求

- **WS-1（外框）**：`components/shell/nav-items.ts` 的 `categories` 仍指向 `/categories`（現在會轉址）。請改成
  `/settings/taxonomy` 並讓該頁的作用中狀態正確；`nav.taxonomy`（「分類與位置」）已經過時，建議改「分類與標籤」或移除。
- **WS-6（設定）**：設定導覽的 `settings.index.pages.taxonomy.title` 還是「分類／位置／標籤」，而這一頁已經沒有位置，
  頁面標題是「分類與標籤」。WS-6 的筆記要求兩者一致，請把導覽上的名稱改成「分類與標籤」、關鍵字拿掉「位置」
  （或保留「位置」當搜尋關鍵字，讓人找得到「管理位置」這個連結）。`tests/navigation.spec.ts` 用這個名稱找連結，改名時要一起改。
- **WS-1（錯誤訊息）**：位置 API 的錯誤是 `detail: {code}`（`duplicate_name`、`has_items`、`has_children`），
  `useApiErrorMessage` 只處理字串。現在由 `locations-panel.tsx` 的 `errorCode()` 自己對應；若要集中，請在 `describe()` 支援物件形式。
- **WS-8（後端）**：`POST /api/groups/join/preview` 在這個分支（`07934ff`，公開端點，不消耗邀請）。QA 的 API 映像檔沒有它，
  部署後 `/join` 才會顯示完整內容；舊 API 上頁面會退回「無法顯示邀請內容，仍可加入」。

## 6. 訊息鍵

只動自己的命名空間，兩個語系同步。相對於整合分支：新增 191、移除 85、改寫 65。

- 新增：`locations.tree.*`（add、addChild、pathHint、expandNamed、collapseNamed、moveUp、moveDown、viewItems、empty*、readOnly…）、
  `locations.scope.*`、`locations.contents.*`、`locations.delete.*`、`locations.errors.{reorderFailed,moveItemsFailed}`、
  `locations.plan.{noPlanReadOnly,regionLabel}`、`locations.labels.{goLocations,selectAll,clear,loadFailed,qrAlt}`、
  `taxonomy.{goLocations,cancel,save,rename,delete,moreActions,readOnly,scope.*}`、`taxonomy.categories.*`、`taxonomy.tags.*`、
  `collab.group.*`、`collab.members.*`、`collab.invite.*`、`collab.roles.can.*`、`collab.transfers.*`、`join.*`、`lineBot.group.*`（4）。
- 移除：`locations.tree.{expand,collapse,addRoot,newRootLabel,dragHint}`、`locations.delete.moveFirst`、
  `locations.plan.{back,retry,uploadHint,replaceHint}`、`locations.labels.{pickerHint,backToLocations}`、`taxonomy.tabs.locations`、
  `taxonomy.locations.*`、`taxonomy.categories.{parent,delete,confirmDelete}`、`taxonomy.tags.{aria*,confirm*}`、`collab.tabs.*`、
  舊的 `collab.groups.*`（9）、`household.*` 的邀請／加入／移交／離開文案（28，`household.{family,private,sharing,manage,saved,failed,retry}` 保留給 WS-3）、
  `familyPlus.viewer*`（4）、`lineBot.group.*`（6）。

## 7. 使用手冊要跟著改的行為

- 分類與標籤在「設定 → 分類與標籤」；位置只在「位置」。
- 位置可以一次輸入多層（`廚房/冰箱/冷凍層`）；排序與搬移可以從「⋯」選單做，不一定要拖曳。
- 刪除位置前要先清空：對話框裡可以直接把物品搬到別的位置。
- 分類可以改名、搬到其他分類底下；刪除分類後物品變成未分類、子分類移到最上層。
- 邀請家人：連結只顯示一次、24 小時內有效、只能用一次；對方開啟連結會先看到要加入哪個家庭群組、角色與期限。
- 每個帳號有自己的位置、分類與標籤（RO-01 定案前）。

## 8. 驗證

- 桌面 1280 與手機 375 以 Playwright 實際操作（開發伺服器接共用 QA API）：
  位置（多層建立、連續新增、重複名稱、改名、選單排序、Alt+方向鍵、拖曳排序與搬移、搬移復原、受阻的刪除、清空後刪除、
  重新整理後狀態保留、搜尋、建立失敗後重試、載入失敗後重試；手機的點擊展開、44px 命中區、底部面板搬移）、
  分類與標籤（新增、子分類、改名、搬移、重複名稱、刪除、合併、清除）、
  平面圖（上傳、標示區域、區域連結、移除）、標籤列印（勾選、全選、列印版面）、
  家庭（兩個瀏覽器情境：建立群組、產生邀請、已登入加入、未登入→登入後加入、已是成員、失效連結、改角色、移除、離開、刪除）。
- 對話框關閉後的焦點在 1280 與 375 各檢查 6 種對話框。
- 截圖在 `output/redesign/ws5/`：每個路由 375／768／1280 × 亮／暗的 before、after，另有空白、成員、載入（延遲回應）、
  錯誤、長內容、選單、搬移面板、刪除對話框、邀請旅程各步驟。

- 單元測試：合併整合分支後整個 web 套件 198 個檔案、1473 個測試全部通過；`tsc --noEmit` 與 eslint 乾淨。

## 9. 沒有驗證到的

- **邀請預覽端點**只有 pytest 與瀏覽器中以真實群組資料模擬回應的驗證；QA 的 API 是建好的映像檔，沒有這個端點。
- **LINE 群組已綁定的狀態**只有單元測試；QA 沒有真的 LINE 群組。
- **e2e 規格**（`tests/locations-tree.spec.ts`、`collaboration.spec.ts`、`floor-plan.spec.ts`、`location-labels.spec.ts`、
  `viewer-role.spec.ts`、`navigation.spec.ts`）已依新介面改寫，但**沒有執行**：它們需要網頁與 API 同一個來源、
  而且會在資料庫註冊新帳號，共用的 QA 環境不適合。同樣的流程由上面的實際操作腳本跑過。
- **正式建置**（`next build`）沒有跑。開發模式下 `/categories` 轉址時瀏覽器主控台有一則 React 效能標記的錯誤
  （`'CategoriesPage' cannot have a negative time stamp`），那是開發版才有的量測，正式建置應該沒有，但沒有確認。
- 拖曳只用滑鼠與合成事件測過，沒有在實體觸控裝置上測；手機不依賴拖曳。
- 768 寬度只看過截圖與水平捲動，沒有逐項操作。
- 共用 QA 環境的殘留：測試平面圖時上傳了最多 3 張 `ws5-plan.png`。位置已刪除，但圖片 API 沒有列表端點，
  找不回 id，無法確認是否還留在儲存區。其他以 `ws5-` 命名的位置、分類、標籤、群組、物品都已刪除並逐一確認。
