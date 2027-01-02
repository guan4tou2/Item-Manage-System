# WS-7：登入／公開頁／統計與報表

分支 `redesign/ws7-auth-analytics`（已併入 `feat/phase53-58-family-deploy` 的基礎層第二批 `21c03fa`）。
截圖在 `output/redesign/ws7/`，檔名 `<route>-<width>-<theme>-<before|after>[-state].png`（375、768、1280 × 亮／暗）。

## 1. 各頁變更

### `/`

- 刪除整頁介紹（標語、「登入」「API 文件」兩顆按鈕）。現在伺服器端直接 `redirect("/login")`；已登入者仍由 `proxy.ts` 導到 `/dashboard`（SLOP-13、稽核 §4 #1）。
- 刪除訊息鍵 `landing.ctaLogin`、`landing.ctaDocs`。`landing.tagline` 保留：`app/layout.tsx`（WS-1）拿它當 meta description。

### 共同：`app/(auth)/layout.tsx`、`features/auth/form-fields.tsx`、`form-errors.ts`

- 每個寬度都是一欄：手機直接排在頁面底色上（沒有卡片），768px 以上才有一個邊框容器，寬度上限 26rem。品牌靠左，不置中、沒有主視覺。
- `Field`／`UsernameField`／`PasswordField`／`SubmitButton`／`FormAlert`／`useFormFeedback`：標籤 → 提示 → 輸入 → 錯誤；`aria-invalid`、`aria-describedby`；
  送出鍵等待時文字不變，只停用並顯示進度。
- 全部表單 `noValidate`，驗證在頁面裡做，不再出現瀏覽器原生提示泡泡（FORM-02）。兩個以上欄位有錯時顯示 `ErrorSummary`；只有一個欄位有錯時直接把焦點移到該欄位。
- 密碼欄有顯示／隱藏切換（FORM-08），可貼上，`autocomplete` 分別是 `current-password`、`new-password`；長度規則寫在欄位上方。
  拿掉 `maxLength`：貼上過長的密碼會被悄悄截斷，改成送出時說明。
- 切換鍵的名稱來自 `sr-only` 文字而不是 `aria-label`，因為 40 個 e2e 規格用非精確的 `getByLabel("密碼")`。
- 伺服器錯誤走 `useApiFormErrors`。429 依 `Retry-After` 顯示要等多久：60 秒內用秒，以上進位成分鐘（帳號鎖定是 15 分鐘起跳）。

### `/login`

- 401 一律是同一句「使用者名稱或密碼錯誤。」，不分辨帳號是否存在；保留輸入，焦點回到密碼。連不上伺服器時說連不上，而不是說密碼錯。
- 刪除「返回首頁」（`/` 已不是頁面）與 `login.submitting`、`login.tooManyAttempts`、`login.backToHome`。
- 註冊入口依站台設定：邀請制且沒有帶邀請 → 一句「沒有帳號的話，請向管理員索取邀請連結。」，不放會失敗的連結；
  開放註冊或這個分頁帶著邀請 → 「建立帳號」連結；資料庫還沒有帳號 → 「這個站台還沒有帳號。建立第一個帳號」。
- LINE／Google 只在伺服器回報啟用時出現，在帳密表單下方、中性外框樣式；沒有啟用時不留任何痕跡（分隔線也不出現）。

### `/signup`、`/signup/complete`、`/oauth/callback`

- 先等站台設定與邀請確認完成才顯示表單，避免填到一半才被告知不能註冊。狀態：讀取中、設定讀不到（重試）、沒有邀請、邀請有效（含加入的家庭名稱）、
  邀請無效／已用過／過期（同一句，不透露原因）、確認邀請時連不上（保留邀請、重試）、確認被節流（顯示時間）、第一個帳號（只在這個狀態說明會成為管理員）。
- 修正：已開著 `/signup` 再貼上邀請連結時只有網址片段改變，頁面原本不會反應；現在監聽 `hashchange`（實際操作時發現）。
- 409 的 email／使用者名稱重複標在對應欄位上；422 依 `loc` 標在欄位上。輸入全部保留。
- OAuth 完成表單同樣接上行內錯誤；說明文字縮短，刪掉 `emailHint` 等 7 個鍵。

### `/forgot-password`、`/reset-password`

- email 與密碼長度、兩次輸入不一致都在頁面裡檢查並標在欄位上。送出後不論帳號是否存在都是同一段文字。
- 連結無效或過期（含伺服器回 400）是獨立狀態，附「重新申請重設連結」。

### `/offline`、`app/not-found.tsx`、`app/(app)/error.tsx`

- 靠左一欄。離線頁多了「重新載入」：這一頁是 service worker 在導覽失敗時回的內容，網址列還是原本要去的頁面，重新載入就是再試一次。
  「回到首頁」連結 44px 高（TOUCH-01）。
- 錯誤頁的重試改用 `state.retry`。

### `/statistics`（稽核最差頁面 #7、S-10）

- 刪除：七張圖表卡（含空白帳號的六張「尚無資料」）、卡片裡的圖示、麵包屑、38 個寫死的 hex、`EmptyChart`、估值的兩張圓餅圖。
- 現在是頁面底色上的區塊：庫存估值、近 30 天新增、依分類／位置／標籤／倉庫的數量表。桌面兩欄並排，手機依序堆疊。
- 數量表是真正的 `<table>`：名稱（連到篩選後的物品清單）、單一色相的比例長條、數量、有填成本時的估值欄。沒有任何資訊只靠顏色。預設顯示前 8 列，可展開。
- 趨勢一定先用一句話說結論；至少三天有資料才畫長條圖（`chartColor(0)`、軸與格線用 token），圖有 `role="img"` 與可展開的逐日表格。
- 資料少時：沒有物品填成本 → 不顯示 NT$0，改說明什麼時候會有數字；沒有標籤或沒有指定倉庫 → 那個區塊不出現；
  沒有物品 → 整頁一句話加「新增物品」（唯讀成員不顯示按鈕）。
- 每個區塊各自載入與失敗重試（`QueryBlock`）。

### `/reports`、`/reports/[id]`

- 清單：刪除副標與一份一張的卡片。768px 以上是表格（期間／類型／物品／新增／取用／估值變化／產生時間），手機是收據行。「無動態」是文字不是徽章。
- 詳情：`BackLink` 取代麵包屑；六張卡改成名稱靠左、數字靠右的對照列；數字加千分位（TYPO-07）；估值變化帶正負號並用 `text-success`（原本是 `text-emerald-600`）。
  沒有動態的週期只說一句話，不列七個 0（仍有逾期未還時保留那一列）；沒有資料的熱門清單不出現。桌面兩欄。
- 空白狀態是一句話，說第一份什麼時候出現；只有兩種報表都關閉時才附「前往報表設定」。

### PWA／離線元件

- service worker 只在安全來源註冊；註冊失敗會記在這個工作階段，之後每次載入不再重試、不再在主控台留錯誤。手動「檢查新版本」仍會再試一次。
- 更新提示：拿掉說明句，多了「稍後再說」；關掉後這個分頁不再自動跳出。更新確認框只有在真的有待同步資料時才列出筆數。
- 安裝鍵在安裝完成或提示被瀏覽器拒絕後收起。
- 待同步清單的時間改用 `formatDateTime`，「捨棄」的確認鍵改成 destructive。

## 2. 驗證過的狀態

實際操作（Playwright，對 3107 的開發伺服器與共用 QA API，桌面 1280 與手機 375 各一次）。手機 45 項全部通過；桌面 46 項中 45 項通過，
剩下的「統計重試後恢復」是腳本等待 1.5 秒不夠，另外單獨重跑確認六個請求都回 200、畫面恢復：

- `/` → `/login`；登入後 `/`、`/login` → `/dashboard`。
- 用管理員建立的邀請註冊 `ws7_` 帳號：空白送出、不合法的值、貼上密碼、顯示密碼、成功進到首頁。同一個邀請再開一次 → 已失效。沒有邀請 → 說明。
- 登入：空白送出、打錯密碼一次（訊息、保留輸入、焦點）、改對後成功。
- 節流：用一個丟棄用的使用者名稱打錯 5 次，第 6 次回 429 `Retry-After: 900`，畫面是「請在15分鐘後再試」。
- 忘記密碼：真的送出，QA 環境回 503（沒有 SMTP），畫面顯示無法寄送；202、重設成功 204、過期 400 用攔截回應驗證。
- LINE 按鈕：真的呼叫本機 API 取得授權網址，往 `access.line.me` 的導覽在測試裡被攔下，沒有任何請求離開本機。
- OAuth 完成表單：攔截 `/auth/oauth/pending` 後驗證欄位錯誤。
- API 連不上：登入、註冊、統計各區塊；統計重試後恢復。
- 統計：豐富資料、5 件物品、沒有物品；表格在桌面並排、手機堆疊、沒有水平溢出；列連結 44px；點分類進到篩選後的物品清單。
- 報表：清單 → 詳情 → 返回；不存在的 id；沒有報表。
- `/__dev/components` 仍可開啟。兩個寬度都沒有 React 或腳本的主控台錯誤（刻意中斷連線造成的「Failed to load resource」不計）。
- 鍵盤：登入頁的 Tab 順序是使用者名稱 → 密碼 → 顯示密碼 → 登入 → 忘記密碼 → LINE → Google；Enter 送出。
- 對比（實測）：卡片上的錯誤文字亮色 6.03:1、暗色 5.76:1；統計長條對頁面底色亮色 5.17:1、暗色 7.82:1。

截圖狀態（每個都有 375／768／1280 × 亮／暗）：root、login（預設、打錯密碼、空白送出、節流秒數）、signup（沒有邀請、邀請有效、邀請無效、伺服器驗證錯誤、讀取中、第一個帳號）、
signup-complete、forgot-password（預設、已送出）、reset-password（連結無效、表單）、offline、not-found、statistics（豐富、5 件、沒有物品、讀取中）、reports（有資料、沒有）、reports-id。
另有單張：真實節流（`login-*-after-throttled`）、用過的邀請、API 連不上（login、signup、statistics）、重設成功、OAuth 完成表單的使用者名稱重複。

檢查：`next typegen`、`tsc --noEmit`、`eslint . --max-warnings=0` 皆無錯誤；完整單元測試 190 個檔、1324 個測試全部通過（2027-01-02）。

## 2.1 實際操作 QA（`output/real-ops/report.md`）的項目

| 編號 | 處理 |
|---|---|
| RO-24 | 已修：`/` 不再是介紹頁，登出狀態直接到 `/login`；「API 文件」按鈕隨頁面刪除。邀請制的說明在登入頁。 |
| RO-26 | 已修（前端部分）：429 時顯示「嘗試次數過多，登入暫停15分鐘。這段時間內即使密碼正確也無法登入。」（60 秒內用秒；沒有 `Retry-After` 時說「請過一段時間再試」）。使用者名稱保留；訊息與帳號是否存在無關。鎖定的對象與後端行為由 WS-8 處理，沒有改 `apps/api`。實測：丟棄用的使用者名稱第 6 次回 429 `Retry-After: 900`。 |
| RO-30 | 已修（離線備援頁與文案）：離線頁在收到 `online`、分頁回到前景、以及每 10 秒，先用 HEAD 確認伺服器有回應後自動重新載入原本要開的頁面（同一網址最多自動 3 次，之後留手動的「重新載入」；直接開 `/offline` 不自動重載）。文案改成「這個頁面要連線才能開啟。恢復連線後會自動重新載入。」離線橫幅不再承諾「新增、修改與刪除」都可以，改成「已開啟的表單可以照常儲存，連線後自動同步；其他頁面與資料要連線後才能載入。」儀表板停在「載入中…」、物品清單顯示讀取失敗是各頁與共用層的事，不在本工作範圍。 |
| RO-39 | 已查：我的命名空間在 `en.json` 沒有中文殘留；我的頁面的日期都走 `formatDateTime`／`formatPeriod`（報表清單原本用 `Intl.DateTimeFormat`、待同步清單原本用 `toLocaleString`，已改）。 |
| RO-40 | 已修：「依位置」不再是長條圖，改成表格，12 個以上的位置每個一列，預設前 8 列、可展開，沒有重疊的軸標籤。 |
| RO-41 | 已修：註冊表單 `noValidate`，空白或格式不對的欄位有行內文字與 `aria-invalid`；兩個以上欄位有錯時上方列出清單。 |

「維持現狀」清單裡與我有關的都保留並重新驗證：失效的邀請在顯示表單前說明、登入錯誤保留使用者名稱、沒有 SMTP 時忘記密碼如實說明、離線時已開啟的表單可儲存（沒有動到佇列）。

## 3. 需要負責人決定

1. 估值的極端值：QA 資料有一筆讓總額變成 `NT$123,456,112,485.50`。現在照實顯示、手機會換行不溢出；要不要在百萬以上省略小數，請決定（`formatCurrency` 屬於 WS-1）。
2. 統計的「倉庫分布」只有在至少一件物品指定倉庫時才出現。
3. 登入頁在邀請制下不放註冊連結，只放一句話。從邀請連結進來的人在同一個分頁仍看得到「建立帳號」。
4. 登出狀態沒有語言切換（沿用瀏覽器語言／cookie）。要不要在登入頁放，請決定。

## 4. 給 WS-1 的請求

- `describeApiError` 先查 `errors.code.<代碼>`，所以 `too many login attempts`、`too many attempts` 拿到的是沒有秒數的句子。
  我在 `features/auth/form-errors.ts` 的 `useAuthFormErrors` 繞過（429 一律用 `auth.throttled*`）；建議 429 有 `Retry-After` 時優先用帶時間的句子。
- `app/layout.tsx` 的 meta description 用 `landing.tagline`；介紹頁已刪，建議搬到 `interface.*` 後刪除 `landing` 命名空間。
- API 的 CORS 沒有 `Access-Control-Expose-Headers: Retry-After`。正式環境是同源不受影響；開發時網頁與 API 不同源就讀不到秒數（退回「請稍後再試」）。沒有改後端。
- `proxy.ts` 的受保護前綴沒有 `/reports`（由 `(app)/layout.tsx` 的前端檢查導回登入）。沒有改。
- 統計六個區塊同時失敗時會有六個相同的錯誤區塊加上連線橫幅；如果共用層能在橫幅出現時讓區塊只顯示一行，會更安靜。

## 5. 訊息鍵

新增：`login.paused`、`login.pausedSeconds`、`login.pausedMinutes`、`auth.showPassword`、`auth.throttled`、`auth.throttledSeconds`、`auth.throttledMinutes`、`login.noAccounts`、`login.createFirstAccount`、`login.inviteOnly`、
`signup.optionsFailed`、`invites.signup.failed`、`oauth.callback.failedTitle`、`oauth.callback.failed`、`oauth.complete.introNamed`、`oauth.complete.noPassword`、
`pwa.offline.reload`、`stats.trend.{summary,none,tooltip,tableToggle,columns.date,columns.count}`、`stats.value.{pricedLine,unpricedLine}`、
`stats.columns.{category,location,tag,warehouse,count,value}`、`stats.showAll`、`stats.showFewer`、`stats.empty.{body,action}`、
`reports.empty.{none,both}`、`reports.kind.{monthly,weekly}`、`reports.columns.*`（7 個）、`reports.detail.{noActivity,noActivityWeekly}`。

改寫：`login.error`、`signup.usernameHint`、`signup.passwordHint`、`passwordRecovery.passwordHint`、`oauth.complete.{intro,usernameHint,existingHint}`、
`pwa.offline.{title,body,home}`、`offline.banner`、`stats.trend.title`、`stats.value.zeroTotal`、`reports.empty.{firstMonth,weeklyOnly,disabled}`。

刪除：`login.{submitting,tooManyAttempts,backToHome}`、`signup.{submitting,emailTaken,usernameTaken,invalidForm}`、`invites.signup.throttled`、
`passwordRecovery.{sending,saving}`、`oauth.starting`、`oauth.complete.{loading,emailHint,submitting,emailTaken,usernameTaken,invalidForm,throttled}`、
`landing.{ctaLogin,ctaDocs}`、`pwa.update.*`、`operations.{intro,syncHint}`、
`stats.value.{unpricedNote,byCategory,byLocation,noLocation,tooltip,error,retry}`、`stats.empty.{title,cta}`、
`reports.{description,loading,loadError,retry,weeklyBadge,viewDetail}`、`reports.summary.value`、`reports.empty.{title,disabledHint,weeklyOnlyHint}`、
`reports.detail.{back,loadError,retry}`。

交接文件 §5 的 15 個說明鍵：刪除 8 個（`operations.intro`、`operations.syncHint`、`stats.value.unpricedNote`、`reports.description`、
`reports.empty.disabledHint`、`reports.empty.weeklyOnlyHint`、`reports.viewDetail`、`oauth.complete.emailHint`）；
保留並改寫 6 個（`passwordRecovery.passwordHint`、`signup.usernameHint`、`signup.passwordHint`、`oauth.complete.usernameHint`、`oauth.complete.intro`、`oauth.complete.existingHint`）；
原樣保留 `offline.discardDescription`（捨棄是不可還原的動作，需要說明後果）。

## 6. 使用手冊要更新的行為

- 網站根網址直接到登入頁，沒有介紹頁。
- 登入、註冊、重設密碼的密碼欄可以按眼睛圖示顯示內容。
- 打錯太多次時登入會暫停，畫面會寫要等幾秒或幾分鐘；這段時間內輸入正確的密碼也不能登入。
- 離線時打開沒開過的頁面會看到「連不上伺服器」，恢復連線後會自己重新載入。
- 邀請制的站台，登入頁不再有「建立帳號」連結；請用管理員給的邀請連結。
- 統計頁改成表格：點分類、位置或標籤的名稱會開啟篩選後的物品清單；沒有填成本時不顯示估值。
- 報表清單在電腦上是表格；沒有動態的月份只有一句說明。
- 離線頁有「重新載入」。有新版本時可以按「稍後再說」，這個分頁就不再提醒。

## 7. 沒有驗證到的

- LINE／Google 的完整來回（不能連到外站）；OAuth 完成表單只用攔截的 `/auth/oauth/pending` 驗證。
- 重設密碼信與真正的重設連結（QA 環境沒有 SMTP）。
- service worker 的註冊、更新提示與離線備援頁的自動重新載入：開發伺服器不註冊 service worker，只有單元測試（`app/offline/reload-button.test.tsx`、`components/pwa/*.test.ts`）與靜態畫面，沒有在正式建置上實際斷線再連線。
- `apps/web/tests` 的 e2e 規格（statistics、valuation、reports 已依新畫面改寫）沒有執行：它們需要完整的 nginx 堆疊與開放註冊，共用 QA 環境是邀請制。
- `apps/web/AGENTS.md` 有 `next dev` 自動加上的 8 行，沒有提交（不在本工作範圍）。
