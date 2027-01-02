# WS-6 設定頁改版紀錄（Phase 59）

分支 `redesign/ws6-settings`，從 `feat/phase53-58-family-deploy` 切出，已合併基礎層第二批（`21c03fa`）。
範圍：`/settings` 與 17 個子頁（不含 `/settings/taxonomy`，那是 WS-5）。
對照文件：[DESIGN.md](../../../DESIGN.md)、[WS-1 交接](ws1-handoff.md)、`output/ui-audit/report.md`、`output/real-ops/report.md`。

## 1. 新的設定架構

| 群組 | 頁面 | 誰看得到 |
| --- | --- | --- |
| 帳號 | 個人資料、密碼、偏好 | 所有人 |
| 通知 | 通知偏好、提醒排程、定期報表 | 所有人 |
| 家庭成員 | 成員管理、邀請 | 站台管理員 |
| 資料 | 匯入與匯出、備份、分類／位置／標籤 | 所有人 |
| 選用的連線 | 登入方式、通知管道 | 所有人 |
| 進階 | 自訂結構、Webhook、API權杖、系統健康、稽核記錄 | 後兩頁只有站台管理員 |

- **桌面（≥ 1024px）**：用 WS-1 的 `SectionLayout`，分頁清單固定在內容旁邊。沒有索引頁，`/settings` 直接轉到 `/settings/profile`。
- **手機與平板（< 1024px）**：`/settings` 是分組清單加搜尋，點進去是單頁，頁首有 `BackLink` 回到設定。
- 搜尋比對群組名稱、頁名與不顯示的關鍵字（例如「財產清冊」「CSV」找得到匯入與匯出）。
- 「選用的連線」排在核心設定之後。LINE、Google、Telegram、Email、瀏覽器推播只出現在這兩頁，其他頁面不預設它們存在。
- 管理員頁面對一般成員不列出；直接輸入網址會看到一句「這個頁面只有管理員可以使用。」與回到設定的連結。

## 2. 各頁變更

代號對照：S-xx 與列號來自 `output/ui-audit/report.md`（§2 與 §4），RO-xx 來自 `output/real-ops/report.md`。

| 頁面 | 變更 | 代號 |
| --- | --- | --- |
| `/settings` | 拿掉每列的圖示與說明、群組副標；「檢查更新」移到偏好頁；改成上表的六組；搜尋可找到財產清冊。「成為管理員」只在站台真的沒有管理員時出現（新的 `GET /api/auth/bootstrap-admin`）。 | 列 36、S-15、最差頁面 #10、RO-34 |
| 個人資料 | 送出時才驗證，錯誤寫在欄位下並把焦點帶回去；使用者名稱或電子郵件重複由 `useApiFormErrors` 對到欄位。 | 列 47 |
| 密碼 | 顯示／隱藏密碼；`autocomplete`；目前密碼錯誤寫在欄位下；兩次新密碼不一致會邊打邊標示並擋住送出（保留 real-ops 的行為）；登出所有裝置用破壞性確認。 | 列 45、S-11 |
| 偏好 | 下拉選單有對應的標籤；AI資料分享開關有名稱；應用程式更新放在最後。 | 列 46 |
| 通知偏好 | 平板以上一張表，只列這個帳號收得到的管道；手機每種通知一組開關；鎖定的類型寫「不可關閉」；開關立即生效、不跳提示；「恢復預設值」改過才出現並先確認。安靜時段與每日摘要不用卡片，時區改成選單。沒有站外管道時只剩每日摘要。 | 列 43、S-04、最差頁面 #1、RO-34 |
| 提醒排程 | 拿掉 cron、權杖與文件連結（排程已內建在伺服器）；只列提醒時間、上次執行、出問題時的一句話（管理員多一個到系統健康的連結）；測試通知的結果用文字寫出每個管道。 | 列 48、已知過期內容 (a) |
| 定期報表 | 兩個有標籤的開關，不跳成功提示。 | 列 49、S-04 |
| 成員管理 | 平板以上表格、手機清單；停用立即生效並可復原；自己那一列沒有停用；有前往邀請的按鈕。 | 列 42 |
| 邀請 | 建立表單在頁首；連結只顯示一次，可複製與分享；桌面表格、其餘清單，寫出狀態、使用次數與到期時間；撤銷前確認並寫出是哪一個邀請。 | 已知過期內容 (e) |
| 匯入與匯出 | 不用卡片；選檔案前先寫出檔案要符合的四個條件；提供範例檔（含 BOM，幣別用帳號幣別）；每一列的錯誤用白話寫出，不顯示伺服器原文；財產清冊入口在同一頁。 | 列 41、RO-12 |
| 備份 | 區塊取代卡片；匯入模式是有文字的單選；取代模式的確認鈕是破壞性樣式，要先輸入 REPLACE。 | 列 38、S-07、S-11 |
| 登入方式 | 每種方式一行狀態文字；解除連結先確認；站台沒有設定 LINE 或 Google 時只有一句話。 | 列 39、RO-34 |
| 通知管道 | 只列伺服器有設定的管道，其餘用一句話交代；全部沒設定時整頁只有一句話，沒有表單或步驟。 | 列 39、RO-34 |
| 自訂結構 | 三個區塊取代三張卡片；拿掉沒有用到的「圖示鍵」欄位與示範用的 placeholder；刪除先確認並寫出會失去什麼；錯誤走 `useApiErrorMessage`。 | 列 40 |
| Webhook | 桌面表格、手機清單；狀態是一行文字；建立表單送出時驗證，網址不被允許時寫在網址欄位下；核取方塊有標籤；刪除先確認並寫出名稱。 | 列 52、S-11 |
| API權杖 | 名稱欄位有標籤；權杖只顯示一次並可複製；桌面表格；載入、空白、錯誤分開；刪除先確認並寫出名稱；用語統一成「API權杖」。 | 列 51、S-14、RO-38 |
| 系統健康 | 四張卡片改成四個區塊，排程是表格；時間走 `lib/format/date` 並標明臺北時間。 | 列 44 |
| 稽核記錄 | 手機由卡片改成列；載入、空白、錯誤用共用區塊；時間 24 小時制；修正搜尋的延遲計時器會在載入後 300 毫秒內把頁碼拉回第 1 頁（也就是 `pages forward and back` 測試不穩的原因）。 | 列 37、已知過期內容 (d) |

## 3. 刪掉的東西

- 索引頁 18 列的說明與圖示、5 個群組副標，以及每個子頁重複的頁首說明。
- 提醒排程的 cron 範例、權杖建立步驟與文件連結。
- 通知偏好的「使用預設值」橫幅、每次切換的成功提示。
- 各頁的圖示徽章（Webhook、自訂結構）、狀態 pill（成員、Webhook、通知管道、稽核）。
- 卡片中的卡片：備份、資料、Webhook、系統健康、自訂結構、通知排程。
- 自訂結構的「圖示鍵」欄位；Webhook 與自訂結構的示範 placeholder。
- 匯入頁 370 個字元的欄位清單（改成範例檔與四個條件）。
- 通知管道頁對使用者無法完成的伺服器設定步驟。

## 4. 驗證過的狀態

在本機開發伺服器（連到共用的 QA API）用 Playwright 實際操作，1280 與 375 兩種寬度都做；腳本與下載的檔案留在工作階段暫存區，截圖在 `output/redesign/ws6/`。

| 流程 | 做了什麼 | 結果 |
| --- | --- | --- |
| 邀請 | 範圍錯誤 → 建立 → 複製（比對剪貼簿）→ 用邀請建立 `ws6-` 帳號 → 使用次數變 1／1 → 撤銷（確認視窗寫出名稱） | 通過 |
| 個人資料 | 空白、重複的使用者名稱（欄位下說明、焦點回到欄位）→ 改電子郵件 → 重新載入仍在 | 通過 |
| 密碼 | 空白、不一致（即時標示且按鈕停用）、目前密碼錯誤 → 變更成功且這台裝置仍登入 → 顯示密碼 → 登出所有裝置（先詢問；確認後回到登入頁，可再登入） | 通過 |
| 偏好 | 幣別改成 JPY 再改回、主題切換 | 通過 |
| 通知 | 切換開關後重新載入仍在 → 鎖定類型停用 → 恢復預設值（先確認）→ 每日摘要開與關 | 通過 |
| 提醒排程 | 傳送測試通知，結果是文字；一分鐘內再送會說明限制 | 通過 |
| 定期報表 | 每週摘要開關，重新載入仍在 | 通過 |
| 成員 | 停用 `ws6-` 帳號 → 復原 → 回到使用中；自己那列沒有停用；對成員傳送測試通知 | 通過 |
| API權杖 | 載入（延遲 1.5 秒）、空白、錯誤（擋掉請求）與重試 → 必填 → 建立 → 複製 → 用權杖呼叫 API 得 200 → 取消刪除 → 刪除 → 同一權杖得 401；也只用鍵盤做了一次 | 通過 |
| Webhook | 空白 → 必填 → `127.0.0.1` 被拒（寫在欄位下）→ 建立 → 暫停 → 刪除（確認視窗寫出名稱） | 通過 |
| 自訂結構 | 空白 → 必填 → 建立類型、欄位、模板 → 編輯 → 複製 → 四個都確認後刪除 | 通過 |
| CSV | 下載範例檔（BOM、欄名、TWD）→ 範例檔原樣匯入 → 匯入含四種錯誤的檔案，逐列白話說明 → 匯出並開啟 | 通過 |
| 財產清冊 | 下載 CSV（BOM、中文欄名）與 PDF（開頭 `%PDF-`） | 通過 |
| 備份 | 下載並解析 JSON → 壞檔被拒 → 上傳後顯示預覽 → 取代模式在輸入 REPLACE 前按鈕停用。**沒有按下匯入**，共用環境的資料沒有被寫入或取代 | 只驗到預覽 |
| 稽核 | 搜尋無結果與清除 → 下一頁後停在第 2 頁 → 匯出 CSV | 通過 |
| 系統健康 | 錯誤與重試 → 重新檢查 | 通過 |
| 平板（768px） | 通知偏好用表格，點開關外圍 44px 範圍可切換；成員頁是表格；沒有水平捲動 | 通過 |
| 一般成員 | 管理員頁面顯示一句說明；桌面清單沒有家庭成員群組 | 通過 |
| 沒有設定任何管道的站台 | 在瀏覽器改寫四個狀態回應來模擬：清單、通知管道、登入方式、通知偏好、提醒排程都沒有出現 LINE、Google、Telegram、Email | 通過（模擬） |

另外每頁在 375、768、1280 與亮暗色各截一張（管理員與一般成員），並檢查沒有水平捲動與主控台錯誤。

## 5. 需要負責人決定

1. **桌面沒有設定索引頁**，`/settings` 直接進個人資料。若想保留總覽，需要另外設計。
2. **「選用的連線」在沒有設定任何管道的站台仍然列出**，兩頁各是一句話。另一個做法是整組隱藏，但搜尋「LINE」會找不到任何說明。
3. **成員停用不先確認，改成立即生效加復原**；權杖、Webhook、邀請、自訂結構的刪除則先確認，因為無法復原。
4. **物品類型的「圖示鍵」從畫面拿掉**（沒有任何地方顯示它）。資料庫欄位與 API 沒動。
5. **沒有站外管道的帳號看不到安靜時段**（它只影響站外通知）。已存的設定會保留。
6. **物品 CSV 只匯出自己名下的物品**（RO-12）。文案已照實寫；要不要包含家庭共享物品是產品決定，屬於後端。
7. 用語沿用現有的「模板」。若用語表要改成「範本」，請一起改 `settings.customization.*` 與 `settings.backup.entities.item_templates`。

## 6. 給其他工作流的請求

- **WS-1**：DESIGN.md §7.1 的設定群組與 §7.5「提醒排程」那一列（仍寫 cron 設定片段）需要更新成這份文件的內容。
- **WS-1**：`SectionLayout` 沒有放頁面上方提示的位置；目前由 `settings-section-layout.tsx` 把「成為管理員」放在內容上方。
- **WS-1**：`components/ui/switch` 高 24px。設定頁在表格與列裡用 `<label class="min-h-11">` 把可點範圍撐到 44px；若元件本身處理，這些包裝可以拿掉。
- **WS-5**：`/settings/taxonomy` 已經在設定的版面裡（桌面有分頁清單），手機請用 `BackLink` 回到設定，標題請與清單上的「分類／位置／標籤」一致。
- **WS-8（後端）**：
  - `components/settings/csv-errors.ts` 同時認得現在的 `{row, reason}` 與預告的 `{row, field, code}`。代碼是用關鍵字歸類的（`required`、`int`、`number`／`decimal`、`currency`、`negative`、`utf`／`encoding`、`column`／`header`），定案後請對一次；未知的代碼會顯示通用句，不會顯示原文。
  - 範例檔的欄位寫在 `csv-panel.tsx` 的 `IMPORT_COLUMNS`。匯入欄位若改成能來回匯入，這個常數與 `settings.csv.requirements.*`、`settings.csv.columns.*` 要跟著改；更好的做法是由伺服器提供範例檔。
  - 備份匯入的錯誤（例如「備份檔不是有效的 JSON」）目前仍是伺服器文字直接顯示。
- **整合時**：這個分支新增了 `GET /api/auth/bootstrap-admin`（回傳 `{ available: boolean }`，需登入）。`packages/api-types` 沒有重新產生，前端型別寫在 `lib/api/profile.ts`；下次產生型別後可以換掉。

## 7. 使用手冊要更新的行為

- 桌面的設定沒有索引頁；手機的設定是分組清單。群組名稱改成：帳號、通知、家庭成員、資料、選用的連線、進階。
- 「檢查更新」在 設定 → 偏好。
- 「成為管理員」只在站台還沒有管理員時出現。
- 提醒排程不需要設定 cron；頁面只顯示提醒時間與上次執行結果。
- 通知偏好只列出帳號收得到的管道；切換開關不會跳提示；沒有站外管道時只有每日摘要。
- 停用成員可以在提示上按「復原」。
- 刪除 API權杖、Webhook、自訂欄位／類型／模板與撤銷邀請前會先確認。
- 匯入 CSV 前頁面會列出檔案條件並提供範例檔；匯入後逐列說明哪裡要改，已匯入的列不要重複匯入。
- 新密碼兩次輸入不一致時按鈕無法按下。

## 8. 沒有驗證到的項目

- **e2e 規格沒有執行。** `apps/web/tests` 裡涵蓋設定頁的規格已依新的導覽、文案與選取器更新（`settings`、`navigation`、`audit-query`、`backup`、`notification-delivery`、`notification-preferences`、`reminders`、`reports`、`webhooks`、`valuation`、`dashboard` 一行），但它們需要一個開放註冊的測試環境，共用 QA 環境是邀請制，所以只通過型別與 lint 檢查。
- **「成為管理員」的提示沒有在瀏覽器看過。** 共用的 QA API 是舊版，沒有新的 GET 端點（回 405，前端因此不顯示提示）。端點由 `apps/api/tests/test_admin_routes.py` 的兩個測試涵蓋，元件由單元測試涵蓋。
- **沒有設定任何管道的站台是模擬的**（改寫瀏覽器收到的回應），沒有在真的未設定的伺服器上跑過。
- LINE 綁定碼、Telegram、瀏覽器推播訂閱、LINE／Google 帳號連結與解除沒有實際操作（QA 環境是假的提供者）。
- 備份的實際匯入（寫入）與取代沒有執行。
- 慢速網路只在 API權杖頁實測；其他頁面用同一個 `QueryBlock`。暗色模式只有截圖，沒有另外操作。
- WS-8 的結構化錯誤代碼尚未定案，歸類邏輯只有單元測試。

## 9. real-ops 回報的處理

| 代號 | 處理 |
| --- | --- |
| RO-12（畫面部分） | 選檔案前列出檔案條件；逐列錯誤白話化，不顯示伺服器原文；提供含 BOM 的範例檔；匯出說明照實寫「你名下」。BOM、來回匯入的欄位與結構化代碼由 WS-8 在後端處理，`apps/api` 的 CSV 沒有動。 |
| RO-34 | 索引與清單不再有提到 LINE、Google、Telegram、Email 的說明。沒有站外管道的帳號：通知偏好不提其他管道、安靜時段與時區不顯示、測試通知只說「站內通知已建立。」；通知管道與登入方式各是一句話；系統健康不列出從沒跑過的 LINE 排程。 |
| RO-38 | 名稱欄位有標籤；刪除先確認並寫出名稱；全頁用語是「API權杖」。實測建立 → 200 → 刪除 → 401。 |
| RO-39（設定範圍內） | 設定各頁的時間都改用 `lib/format/date`（24 小時制）；系統健康的 `line-group-digest` 有了中英文名稱。儲存在資料庫的通知內容屬於後端。 |

real-ops「保持原樣」清單中與設定有關的項目都重新操作過：邀請連結只顯示一次且可複製、新密碼不一致會即時標示並停用按鈕、變更密碼只登出其他裝置、登出所有裝置先詢問、備份先預覽再匯入、財產清冊 CSV 與 PDF。
real-ops 記錄的「目前密碼不正確」現在由 WS-1 的錯誤文案表顯示為「目前的密碼不正確。」。

## 10. 截圖

`output/redesign/ws6/`，檔名 `settings-<頁面>-<寬度>-<主題>-<before|after>[-member][-狀態].png`（索引頁的頁面名稱是 `index`）。

- 改版前後各 216 張：18 頁 × 375／768／1280 × 亮暗色 × 管理員與一般成員。
- 狀態截圖 64 張（`-validation`、`-empty`、`-loading`、`-error`、`-confirm`、`-created`、`-undo-toast`、`-import-errors`、`-preview`、`-replace-warning`、`-unconfigured` 等）。
- `settings-tokens-*-after-created.png` 畫面上的權杖屬於測試用的 `ws6-` 帳號，截圖後已刪除並確認失效。

## 11. 訊息鍵

只動了 `settings.*`、`notificationSchedule.*`、`operations.*`（設定頁專用的鍵）、`invites.admin.*`、`invites.nav.*`、`oauth.nav.*`、`oauth.settings.*`、`lineBot.personal.*`、`assetExport.description`。
`lib/i18n/messages.test.ts` 的 Phase 39 清單拿掉了 `settings.audit.retry` 與 `settings.audit.exporting`（改用共用的重試與 `aria-busy`）。
下面的清單是相對於基礎層第二批（`21c03fa`）的差異，由腳本產生（只比對鍵，不含只改文字的鍵）。

### 新增（166）

- `invites.admin`（11）：`cols.actions`、`cols.created`、`cols.expires`、`cols.note`、`cols.status`、`cols.uses`、`create.expiresError`、`create.maxUsesError`、`create.noteHint`、`created.share`、`usesInline`
- `invites.nav`（1）：`keywords`
- `lineBot.personal`（1）：`manualSummary`
- `notificationSchedule.digestHelpInApp`（1）：`digestHelpInApp`
- `oauth.nav`（1）：`keywords`
- `oauth.settings`（3）：`linkProvider`、`separator`、`unlinkProvider`
- `operations.channelResult`（1）：`channelResult`
- `operations.cols`（3）：`job`、`lastRun`、`status`
- `operations.lineGroupDigest`（1）：`lineGroupDigest`
- `operations.notSent`（1）：`notSent`
- `settings.admin`（7）：`activated`、`deactivated`、`errors.testFailed`、`errors.updateFailed`、`invite`、`status.separator`、`you`
- `settings.backup`（1）：`import.confirmReplace`
- `settings.bootstrap`（3）：`confirmBody`、`confirmTitle`、`failed`
- `settings.cancel`（1）：`cancel`
- `settings.channels`（12）：`cancel`、`email.status`、`intro`、`listSeparator`、`loadError`、`noneConfigured`、`notConfigured`、`testChannel`、`toast.removed`、`unlinkBody`、`unlinkChannel`、`unlinkTitle`
- `settings.csv`（29）：`columns.cost`、`columns.currency`、`columns.integerEither`、`columns.min_quantity`、`columns.name`、`columns.quantity`、`downloadSample`、`errors.cost`、`errors.currency`、`errors.currencyUnknown`、`errors.encoding`、`errors.generic`、`errors.genericField`、`errors.integer`、`errors.integerNoValue`、`errors.missingNameColumn`、`errors.nameRequired`、`errors.negative`、`exportTitle`、`importTitle`、`requirements.currency`、`requirements.format`、`requirements.name`、`requirements.numbers`、`requirements.title`、`sampleRow`、`summary.errorsLabel`、`summary.fixHint`、`summary.line`
- `settings.customization`（13）：`delete`、`deleteFieldBody`、`deleteFieldTitle`、`deleteTemplateBody`、`deleteTemplateTitle`、`deleteTypeBody`、`deleteTypeTitle`、`duplicate`、`edit`、`editingTemplate`、`loadFailed`、`newTemplate`、`toast.deleted`
- `settings.index`（21）：`groups.account.title`、`groups.advanced.title`、`groups.connections.title`、`groups.data.title`、`groups.family.title`、`pages.audit.keywords`、`pages.backup.keywords`、`pages.channels.keywords`、`pages.customization.keywords`、`pages.data.keywords`、`pages.members.keywords`、`pages.notifications.keywords`、`pages.operations.keywords`、`pages.password.keywords`、`pages.preferences.keywords`、`pages.profile.keywords`、`pages.reminders.keywords`、`pages.reports.keywords`、`pages.taxonomy.keywords`、`pages.tokens.keywords`、`pages.webhooks.keywords`
- `settings.notificationPreferences`（4）：`locked`、`moreChannels`、`moreChannelsLink`、`title`
- `settings.password`（4）：`hide`、`lengthHint`、`saveFailed`、`show`
- `settings.preferences`（1）：`appUpdate`
- `settings.profile`（2）：`saveFailed`、`usernameHint`
- `settings.reminders`（7）：`testChannelFailed`、`testChannelSent`、`testChannelSeparator`、`testDescriptionInApp`、`testInAppDone`、`warnAdminLink`、`warnAskAdmin`
- `settings.tokens`（20）：`cancel`、`close`、`cols.actions`、`cols.created`、`cols.lastUsed`、`cols.name`、`copiedToast`、`copy`、`copyFailed`、`createFailed`、`createTitle`、`deleteBody`、`deleteConfirm`、`deleteFailed`、`deleteTitle`、`deleteToken`、`deleted`、`listTitle`、`nameHint`、`nameLabel`
- `settings.webhooks`（17）：`cols.enabled`、`cols.name`、`createdToast`、`delete`、`deleteBody`、`deleteConfirm`、`deleteFailed`、`deleteTitle`、`deletedToast`、`eventsRequired`、`filterLabel`、`listSeparator`、`never`、`retryFailed`、`toggleFailed`、`urlHint`、`viewDeliveries`

### 移除（139）

- `invites.admin`（7）：`create.notePlaceholder`、`create.submitting`、`createdAt`、`list.loading`、`list.retry`、`modeInvite`、`prefix`
- `invites.nav`（1）：`description`
- `lineBot.personal`（4）：`generating`、`retry`、`title`、`unavailable`
- `notificationSchedule.loading`（1）：`loading`
- `notificationSchedule.retry`（1）：`retry`
- `notificationSchedule.saving`（1）：`saving`
- `notificationSchedule.timezoneHelp`（1）：`timezoneHelp`
- `oauth.nav`（1）：`description`
- `oauth.settings`（3）：`linking`、`loading`、`retry`
- `operations.loading`（1）：`loading`
- `operations.noticeHint`（1）：`noticeHint`
- `settings.admin`（2）：`errors.cannotDeactivateSelf`、`errors.cannotRemoveLastAdmin`
- `settings.adminOnly`（2）：`loading`、`retry`
- `settings.audit`（2）：`exporting`、`retry`
- `settings.backup`（2）：`export.preparing`、`import.empty`
- `settings.channels`（12）：`email.test`、`line.description`、`line.userIdPlaceholder`、`loading`、`serverMissing`、`serverReady`、`telegram.chatIdPlaceholder`、`telegram.description`、`webPush.linkedCount`、`webPush.loadingSubscriptions`、`webPush.noSubscriptions`、`webPush.subscribing`
- `settings.csv`（7）：`exporting`、`importDescription`、`importing`、`summary.created`、`summary.failed`、`summary.totalRows`、`title`
- `settings.customization`（13）：`creating`、`description`、`fieldNamePlaceholder`、`fieldsDescription`、`loading`、`templateItemNamePlaceholder`、`templateNamePlaceholder`、`title`、`typeIconLabel`、`typeIconPlaceholder`、`typeNamePlaceholder`、`typesDescription`、`updating`
- `settings.index`（26）：`groups.admin.description`、`groups.admin.title`、`groups.integrations.description`、`groups.integrations.title`、`groups.notifications.description`、`groups.personal.description`、`groups.personal.title`、`loadError`、`loading`、`pages.audit.description`、`pages.backup.description`、`pages.channels.description`、`pages.customization.description`、`pages.data.description`、`pages.members.description`、`pages.notifications.description`、`pages.operations.description`、`pages.password.description`、`pages.preferences.description`、`pages.profile.description`、`pages.reminders.description`、`pages.reports.description`、`pages.taxonomy.description`、`pages.tokens.description`、`pages.webhooks.description`、`retry`
- `settings.notificationPreferences`（7）：`defaultsDetail`、`defaultsSummary`、`goLink`、`loading`、`lockedTooltip`、`retry`、`toast.updated`
- `settings.password`（1）：`wrongCurrent`
- `settings.profile`（1）：`conflict`
- `settings.reminders`（9）：`loading`、`retry`、`setupCronHint`、`setupDocsHint`、`setupDocsLink`、`setupPatHint`、`setupPatLink`、`testSending`、`testWait`
- `settings.reports`（10）：`description`、`loading`、`monthlySavedOff`、`monthlySavedOn`、`retry`、`scheduleNote`、`title`、`weeklySavedOff`、`weeklySavedOn`、`weeklyScheduleNote`
- `settings.subtitle`（1）：`subtitle`
- `settings.tokens`（2）：`copied`、`namePlaceholder`
- `settings.webhooks`（20）：`active`、`createDescription`、`createFailed`、`createdAt`、`creating`、`emptyBody`、`endpointsDescription`、`filterEmptyBody`、`loading`、`loadingDeliveries`、`loadingMore`、`namePlaceholder`、`noDeliveriesBody`、`noSelection`、`processedTitle`、`processing`、`retryLoad`、`retrying`、`secretPlaceholder`、`selectWebhook`

## 12. 提交與檢查

提交（`redesign/ws6-settings`，沒有推送）：

| 提交 | 內容 |
| --- | --- |
| `7e862ce` | API：`GET /api/auth/bootstrap-admin` 回報站台是否還沒有管理員（含 2 個 pytest） |
| `ad8ecca` | 設定外框與分頁清單；帳號、通知、家庭成員各頁 |
| `db08e93` | 匯入與匯出、備份 |
| `115036f` | 改用 WS-1 的 `SectionLayout` |
| `09024c1` | 登入方式、通知管道 |
| `100a36c` | API權杖、系統健康、稽核記錄（含不穩測試的修正） |
| `b21b2b6` | Webhook、自訂結構 |
| `eea8785` | real-ops：RO-12、RO-34、RO-38；e2e 規格 |
| `1c847f1` | 只有站內通知的帳號不顯示用不到的設定；刪除 Webhook 後不再多問兩次 |
| `652b6c8` | 開關的 44px 點擊範圍；系統健康的排程名稱 |
| `72fbd22` | 合併整合分支（WS-2、WS-7），沒有衝突 |

檢查（合併整合分支之後）：

- `pnpm exec next typegen`、`pnpm exec tsc --noEmit -p .`：通過。
- `eslint`（設定相關目錄與 `tests`）：沒有警告。
- 網頁單元測試全套：194 個檔案、1386 個測試全部通過（合併前是 196 個檔案、1344 個測試，同樣全過）。
- `uv run --extra test pytest tests/test_admin_routes.py`：8 個通過。
- `audit-log-panel.test.tsx` 連跑三次都通過。
- Playwright 實際操作：六支腳本共約 200 項檢查。腳本回報不通過的項目都查過原因：
  - 刪除 Webhook 後主控台出現兩個 404：是真的問題（對已刪除的 id 再查一次傳送紀錄），已修正並重跑確認。
  - 主控台的 405：共用 QA API 沒有新的 `GET /api/auth/bootstrap-admin`（見 §8）；409 與 422 是刻意送出的重複名稱與不合法網址。
  - 偏好頁「應用程式更新」標題：腳本在下拉選單關閉前就檢查，另外單獨確認標題存在。
  - 觸控範圍：量測把開關本體（24px）算成點擊範圍，實際範圍是外層 44px 的 label，已在 768px 實測點擊外圍可切換。
