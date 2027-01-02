# WS-1 基礎層交接（Phase 59）

給 WS-2…WS-7。分支 `redesign/ws1-foundation`，從 `feat/phase53-58-family-deploy` 切出。
先讀這份，再讀 [DESIGN.md](../../../DESIGN.md)（§1、§3.5、§7.2、§7.4 有更新）與[用語表](../glossary.md)。
所有共用元件與狀態都可以在 `/__dev/components` 看到（需要 `NEXT_PUBLIC_ENABLE_DEV_ROUTES=1` 或開發模式）。

## 0. 負責人的兩項要求（每個工作流都適用）

1. **桌面與手機同等重要。** 瀏覽器是家人使用這個系統的主要方式，桌面（≥ 1024px）和手機（375px）都是第一優先，
   平板（768px）也要能用。每個頁面在三個寬度各自設計與檢查：桌面善用寬度（多欄、表格或密集列、合理的行長上限、
   鍵盤操作、hover／focus 回饋），不要把手機版拉寬；手機不要把桌面版擠小。截圖與驗收都做 375、768、1280 三種寬度，亮色與暗色。
2. **LINE 只是選用的互動方式之一。** 外框、首次使用、空白狀態與一般文案不預設、不推薦 LINE；每個任務都要能只靠瀏覽器完成。
   LINE、Google、Telegram 只出現在使用者去設定它們的地方。
3. **驗收要實際操作完整任務**（新增、修改、刪除、復原、失敗後重試），不是只看頁面有沒有畫出來；桌面與手機寬度都要做。

## 1. 你需要配合的變更

| 變更 | 影響 | 你要做的事 |
|---|---|---|
| 訊息目錄不再手打中英數之間的空白（「共{count}件」「匯出CSV」） | 元件或測試裡寫死的中文字串若含空白，會和目錄不一致 | 寫死的字串移進目錄；新文案照[用語表](../glossary.md)。單元測試與 e2e 已機械式同步（見 §7） |
| 用語統一：首頁、掃描、家人共用、使用者名稱、取用、補貨、借出、盤點、垃圾桶、API 權杖 | 頁面標題、按鈕、aria-label | 元件裡寫死的舊說法一併改掉 |
| `--input` 與 `--border` 分開；`--input` 變深（3:1） | 用 `border-input` 的控制項邊界變明顯 | 分隔線、卡片邊框用 `border`（`border-border`）；只有可操作的邊界用 `border-input` |
| 亮色 `--warning`、`--success` 變深；暗色 `--destructive` 變亮且前景改深色 | `text-warning`、`text-success`、`text-destructive` 現在都可當內文色 | 把 `text-amber-*`、`text-emerald-*`、`text-green-*`、`text-red-*` 換成語意色；不要再疊透明度 |
| `AlertDialogAction` 多了 `variant` | 不可逆的確認鍵要傳 `variant="destructive"` | 移除呼叫端自己加的 `className="bg-destructive …"`（`items-list-client.tsx`、`invites-panel.tsx`、`linked-accounts-panel.tsx`） |
| `Switch`、`Checkbox`、`RadioGroupItem` 用 `hit-area` 擴大命中區 | 可見尺寸不變，四周 10–14px 也算點到 | 相鄰控制項之間至少留 8px；不要再為了放大目標包一層 padding |
| 讀取請求 12 秒逾時（`TimeoutError`），重試從 2 次降為 1 次 | 伺服器停擺時約 1–13 秒內就顯示錯誤 | 產生內容很慢的 GET 傳 `timeoutMs: 0`（匯出、標籤、備份、AI 路徑已自動排除） |
| 外框新增 `ConnectionBanner` | 同一頁兩個以上區塊連不上伺服器時，頁首下方出現一列「全部重試」 | 不用處理；各區塊仍要有自己的 `BlockError` |
| 日期區間 `formatPeriodRange` 不再有空白（`2026年10月12–18日`） | 報表頁 | 無 |
| API 的最近活動摘要不再含英文動詞（`lent … to someone`、`snapshot`），只回物品名稱與括號內的對象或原因 | `components/dashboard/activity-feed.tsx`（WS-2） | 動作由 `kind` 的標籤表示即可；想要完整句子就用 `kind` + `item_name` 從目錄組 |
| `html lang` 改為 `zh-Hant-TW` | 無 | 無 |

## 2. Token 與工具類別

對比前後見 DESIGN.md §3.5。新增：

- `--chart-1`…`--chart-5`：`bg-chart-1`、`text-chart-1`（不要當文字色），或
  `import { CHART_COLORS, chartColor } from '@/components/common/chart-colors'` 給 Recharts 的 `fill`／`stroke`。
  **WS-7**：`components/stats/*-chart.tsx` 的 38 個 hex 換成這組；圖例文字用 `foreground`。
- `hit-area`：`className="hit-area [--hit-x:10px] [--hit-y:10px]"`，把小型圖示按鈕、樹狀展開鈕的命中區擴到 44px 而不放大外觀。
- `max-w-measure`：說明段落的行長上限（40em）。
- `--ims-top-inset`／`--ims-bottom-inset`：捲動定位與焦點保留的上下邊距（預設各 5rem，下方另加 safe-area）。
  頁面有固定的批次工具列時，在頁面容器上覆寫：`style={{ '--ims-bottom-inset': '9rem' }}`。
- `color-scheme` 與 `theme-color` 已隨主題切換，頁面不用處理。
- `--ims-page-end`：`<main>` 的結尾留白（手機與平板 9rem 加安全區，桌面 5rem）。除了讓開底欄，還留了一條 toast 的位置：
  實測手機上「已更新」toast 正好蓋住物品詳情頁尾的「刪除」，現在捲到底時按鈕在 toast 上方。
  頁面不要再自己加底部留白；固定在底部的工具列（物品批次列、資產面板）目前貼在底欄上方 4.5rem，會和 toast 重疊，
  由 **WS-3**、**WS-2** 決定是否在工具列出現時改用頁面上方的行內訊息。

## 3. 共用元件

### 區塊狀態：`components/common/block-state.tsx`

```tsx
import { QueryBlock, BlockLoading, BlockEmpty, BlockError } from '@/components/common/block-state'

<QueryBlock
  query={loans}                               // useQuery 的回傳值
  isEmpty={(rows) => rows.length === 0}
  empty={t('dashboard.activeLoans.empty')}    // 一句原因
  emptyAction={<Button size="sm">…</Button>}  // 選填，最多一個動作
  loadingRows={3}                             // 或 loading={<自訂骨架 />}
  errorMessage={t('…')}                       // 選填；省略時依錯誤種類給訊息
>
  {(rows) => <RowList>…</RowList>}
</QueryBlock>
```

- 沒有資料且失敗 → `BlockError`（靠左、警示圖示、`role="alert"`、「重試」）。**絕不顯示成空白狀態或 0。**
- 已有資料而背景重新整理失敗 → 保留資料。
- `BlockError` 的 props：`message?`、`error?`、`onRetry?`、`retrying?`。4xx 不給重試就不要傳 `onRetry`。
- 「重試」只用 `state.retry`；請刪掉各頁自己的 `*.retry`、`*.loading`、`*.error` 用法（鍵在你移除引用後由 WS-1 刪除）。
- `BlockLoading` 是骨架加 `sr-only` 的「載入中…」；不要再放可見的「載入中…」文字。

### 錯誤對應：`lib/api/errors.ts`、`lib/api/use-api-error.ts`

```tsx
const describe = useApiErrorMessage()
toast.error(describe(error, t('items.saveFailed')))   // 第二個參數是找不到具體原因時的頁面說法

const toFormErrors = useApiFormErrors()
const { fields, form } = toFormErrors(error, {
  fields: ['email', 'username', 'password'],            // 這張表單有的欄位
  aliases: { invite_token: 'invite' },                  // 伺服器欄位名 → 表單欄位名
  codes: { 'email already registered': 'email', 'username already taken': 'username' },
})
for (const [name, message] of Object.entries(fields)) form.setError(name, { message })
setFormError(form[0] ?? null)                            // 不屬於任何欄位的訊息
```

- 422 的 `detail[]` 依 `loc` 分到欄位，訊息依 Pydantic 的 `type` 翻成中文（必填、長度、範圍、整數、日期、網址、Email；
  `.local`／`.test` 這類保留網域有專屬訊息）。
- `detail` 是字串時查 `errors.code.<正規化後的字串>`（`email already registered` → `email_already_registered`）。
  目前有 50 個代碼；要新增就請 WS-1 加鍵，或在 PR 說明列出。
- 429 帶 `Retry-After` 時訊息會寫出秒數（`ApiError.retryAfterSeconds`）。
- `parseApiError(error)` 回傳 `{ kind, status, code, issues, retryAfterSeconds }`，需要自己分支時使用。
- **WS-7**：登入、註冊、忘記密碼、OAuth 完成表單接上 `useApiFormErrors`，並改用行內錯誤取代瀏覽器原生提示（稽核 S-01）。
- **WS-3、WS-6**：物品表單、設定表單同樣接上；`getApiErrorMessages` 仍保留但不建議再用。

### 長表單錯誤摘要：`components/common/error-summary.tsx`

```tsx
<ErrorSummary errors={[{ label: t('email'), message: fields.email, fieldId: 'signup-email' }]} />
```

出現時取得焦點並由輔助科技唸出，點項目會聚焦欄位。欄位旁仍要有行內錯誤與 `aria-invalid`、`aria-describedby`。

### 手機清單列：`components/common/list-row.tsx`

```tsx
<RowList aria-label={t('items.title')}>
  <ListRow
    href={`/items/${item.id}`}
    title={item.name}                 // 可換行，不截斷
    subtitle={item.locationPath}      // 一行次要資訊
    value={`${item.quantity}${item.unit}`}
    badge={<ExpiryBadge … />}         // 最多一枚
    leading={<Checkbox … />}          // 選填
    actions={<Button variant="ghost" size="icon" aria-label="…">…</Button>}  // 在連結之外
  />
</RowList>
```

每列至少 44px，細分隔線，不加卡片邊框。**這是手機的呈現**；桌面（`lg:`）用表格或多欄，不要把單欄列表拉到 1280px。
WS-3（`items-table.tsx`）、WS-4（採買、盤點、清單）把手機卡片換成這個。

### 其他

- `BackLink`（`components/common/back-link.tsx`）：兩層以上的頁面放在標題上方，文字是上層頁面名稱。
- `showUndoToast(message, { undoLabel: t('state.undo'), onUndo })`（`components/common/undo-toast.ts`）：
  可復原的破壞性動作（移到垃圾桶、移除標籤、移出清單）用它，不要跳確認框。不可復原的才用 `AlertDialog`。
- `PageHeading` 的 `description` 只在提供標題沒有的資訊時才傳；不要每頁都補一句副標（S-15）。
- `Breadcrumb`、`Pagination` 的輔助名稱已改用目錄（`a11y.breadcrumb`、`a11y.pagination`、`a11y.previousPage`、`a11y.nextPage`）。
- 日期一律用 `lib/format/date.ts`（`formatDate`、`formatDateTime`、`formatDateRange`、`formatRelativeDay`）。
  目前仍有 22 個檔案直接用 `toLocaleString`／`Intl.DateTimeFormat`（會印出秒）：
  `components/dashboard/activity-feed.tsx`、`stat-card.tsx`、`components/home/*`、`components/items/items-table.tsx`、`expiry-badge.tsx`、
  `components/lists/share-dialog.tsx`、`components/stocktakes/stocktakes-client.tsx`、`components/settings/*-panel.tsx`、
  `components/reports/report-card.tsx`、`components/scan/einvoice-panel.tsx`、`components/shopping/shopping-budget.tsx`、`app/share/public-list-client.tsx`。各自的負責人換掉。

### 外框：頁首、底欄與區段清單

- 桌面頁首（1024px 以上）：首頁、物品、掃描、採買、我的家、統計、盤點、位置、清單、家人共用直接列出，放不下的從最後面收進「更多」
  （量測，不是斷點；放大字級 150% 時 1024px 只剩五個入口，其餘都在「更多」，沒有水平溢出）。
  「更多」固定有分類、通知、設定。導覽項目仍由 `components/shell/nav-items.ts` 決定，頁面不要自己加入口。
  **WS-2**（/dashboard 與 /home 合併）、**WS-5**（/categories 併入 /settings/taxonomy）：路由定案後由負責人通知 WS-1 改 `nav-items.ts` 與底欄，
  你們不用動外框。
- 底欄（1024px 以下）：五格，每格至少 75×64px，掃描在正中。平板直向也用底欄（頁首在 768px 只放得下五個入口，與底欄重複）。
- `components/common/section-nav.tsx` 的 `SectionLayout`：**WS-6** 要的桌面常駐設定清單。放在 `app/(app)/settings/layout.tsx`：

  ```tsx
  <SectionLayout label={t('settings.title')} groups={[
    { items: [{ href: '/settings', label: t('settings.overview'), exact: true }] },
    { label: t('settings.groups.notifications'), items: [{ href: '/settings/notifications', label: … }] },
  ]}>{children}</SectionLayout>
  ```

  1024px 以上左側 13rem 一欄、隨頁面捲動固定在頁首下方，目前頁面有 `aria-current`；以下不顯示，沿用 /settings 首頁與 `BackLink`。
  群組與權限篩選請沿用設定首頁現有的資料來源，不要另外維護一份。子頁照常用 `PageFrame`。

## 4. 每頁該刪的東西

- 自己組的「載入中…／沒有資料／無法載入＋重試」→ `QueryBlock`。
- 頁面標題下重複標題意思的副標、每列都有的說明文字（鍵見 §5）。
- 裝飾用的圖示徽章、每個欄位前的圖示、卡片裡再包卡片、`shadow-*`、`rounded-xl` 以上的圓角（對話框已改 `rounded-lg`）。
- Tailwind 色票的狀態色（`amber`、`emerald`、`green`、`red`）→ 語意色。
- 可復原動作的確認框 → 復原 toast。
- 直接顯示 `error.message`、`detail` 或通用「請再試一次」的地方 → `useApiErrorMessage`／`useApiFormErrors`。

## 5. 訊息目錄

- 只有 WS-1 編輯 `apps/web/messages/*.json`。你要改字或刪鍵時，在 PR 說明列出「鍵 → 新值」或「刪除」，合併時一起套用。
- 這一輪：zh-TW 改寫 536 個值（其中約 440 個只是移除中英數之間的空白）、en 改寫 122 個值、新增 92 個鍵（`state.*`、`errors.*`、`a11y.*`）、刪除 24 個沒有任何引用的鍵。
- 已刪除（原始碼與測試都沒有引用）：`operations.running`、`living.latestSaved`、`living.queueCount`、`living.queueLabel`、`living.lastFilters`、`living.seasonItems`、`living.vetItems`、`living.packId`、`living.invalidPlan`、`living.initialActions`、`living.goHome`、`living.ownerMode`、`living.filterRemembered`、`living.schoolItems`、`living.guide`、`living.newItem`、`living.noAction`、`living.foodActions`、`scan.external.bringToNew`、`scan.external.createWithBarcode`、`scan.external.stillCreate`、`placeholder.comingSoon`、`notifications.actions.addToRestockList`、`household.sharingDetails`。

### 建議刪除、但仍被你的頁面引用的說明類鍵

以下是名稱以 description／subtitle／hint／help／intro／detail／note 結尾的鍵，依「引用它的檔案」歸到各工作流（自動比對，可能有少數歸錯）。
逐一判斷：只有在說明了使用者可能做錯的限制時才保留，其餘從頁面移除引用，並在 PR 說明列出，由 WS-1 刪鍵。

**WS-1（1）**

`a11y.mobileNavigationDescription`

**WS-2（35）**

`welcome.setupDescription`、`living.galleryHint`、`living.autoHint`、`living.transferHint`、`living.note`、`living.journalHint`、`living.unpackHint`、`living.voiceHint`、`living.detail`、`living.reviewHint`、`living.aiHint`、`living.automationHint`、`living.switchHint`、`living.fileHint`、`living.quickNote`、`home.note`、`home.noteHint`、`home.hint`、`home.templateHint`、`home.lookupHint`、`dashboard.value.unpricedNote`、`dashboard.value.emptyNote`、`items.batches.note`、`foodPlus.reportNote`、`foodPlus.recipe.tomato_eggs.hint`、`foodPlus.recipe.tofu_mushrooms.hint`、`foodPlus.recipe.egg_rice.hint`、`foodPlus.recipe.banana_yogurt.hint`、`foodPlus.recipe.oats_milk.hint`、`foodPlus.recipe.chicken_cabbage.hint`、`handoff.note`、`handoff.reportNote`、`inventoryReview.recordedHint`、`inventoryReview.offlineHint`、`inventoryReview.linksDetail`

**WS-3（29）**

`living.continueHint`、`ai.drafts.subtitle`、`ai.drafts.upload.hint`、`ai.drafts.empty.hint`、`ai.receipts.hint`、`ai.receipts.extractingHint`、`ai.receipts.review.note`、`ai.receipts.review.description`、`ai.ask.description`、`items.new.batchEntry.description`、`items.bulk.selectionHint`、`items.form.description`、`items.form.barcodeHint`、`items.form.costHint`、`items.form.customFieldsDescription`、`items.form.trackBatchesHint`、`items.form.trackBatchesLockedHint`、`items.form.trackBatchesQuantityHint`、`items.form.batchCostHint`、`items.batches.addDescription`、`items.batches.emptyHint`、`pwa.update.description`、`household.sharedHint`、`household.privateHint`、`consolidate.snapshot.description`、`consolidate.rescaleHint`、`consolidate.measureHint`、`sharePreview.description`、`barcodeLookup.history.mergedIntro`

**WS-4（21）**

`settlement.splitHelp`、`settlement.confirmHelp`、`settlement.reverseHelp`、`shopping.manualHelp`、`stocktakes.offlineDescription`、`stocktakes.offlineConflictHint`、`stocktakes.createDescription`、`stocktakes.scanDescription`、`stocktakes.retryDetail`、`stocktakes.subtitle`、`listShare.description`、`listShare.revokeDescription`、`publicList.invalidHelp`、`publicList.errorHelp`、`einvoice.scanHint`、`einvoice.merchant.hint`、`einvoice.confirmHint`、`barcodeLookup.history.deletedIntro`、`barcodeLookup.disabledHint`、`barcodeLookup.createHint`、`barcodeLookup.createBarcodeOnlyHint`

**WS-5（13）**

`locations.plan.removeDescription`、`locations.plan.uploadHint`、`locations.plan.replaceHint`、`locations.labels.pickerHint`、`locations.tree.dragHint`、`collab.roles.hint`、`household.inviteHint`、`household.transferHint`、`household.leaveHint`、`lineBot.personal.intro`、`lineBot.group.intro`、`lineBot.group.quotaHint`、`lineBot.group.unbindHint`

**WS-6（62）**

`notificationSchedule.quietHelp`、`notificationSchedule.timezoneHelp`、`notificationSchedule.digestHelp`、`operations.backupHint`、`operations.noticeHint`、`settings.subtitle`、`settings.index.groups.admin.description`、`settings.index.groups.integrations.description`、`settings.index.groups.notifications.description`、`settings.index.groups.personal.description`、`settings.index.pages.audit.description`、`settings.index.pages.backup.description`、`settings.index.pages.channels.description`、`settings.index.pages.customization.description`、`settings.index.pages.data.description`、`settings.index.pages.operations.description`、`settings.index.pages.members.description`、`settings.index.pages.notifications.description`、`settings.index.pages.password.description`、`settings.index.pages.preferences.description`、`settings.index.pages.profile.description`、`settings.index.pages.reminders.description`、`settings.index.pages.reports.description`、`settings.index.pages.taxonomy.description`、`settings.index.pages.tokens.description`、`settings.index.pages.webhooks.description`、`settings.notificationPreferences.defaultsDetail`、`settings.reminders.testDescription`、`settings.reminders.thresholdsNote`、`settings.reminders.setupCronHint`、`settings.reminders.setupPatHint`、`settings.reminders.setupDocsHint`、`settings.reports.description`、`settings.reports.toggleDescription`、`settings.reports.scheduleNote`、`settings.reports.weeklyDescription`、`settings.reports.weeklyScheduleNote`、`settings.password.logoutAll.description`、`settings.preferences.currencyHint`、`settings.preferences.aiSharingHint`、`settings.customization.description`、`settings.customization.fieldsDescription`、`settings.customization.templatesDescription`、`settings.customization.typesDescription`、`settings.channels.email.description`、`settings.channels.line.description`、`settings.channels.telegram.description`、`settings.channels.webPush.description`、`settings.webhooks.createDescription`、`settings.webhooks.endpointsDescription`、`settings.webhooks.secretHelp`、`settings.csv.exportDescription`、`settings.csv.importDescription`、`settings.backup.export.description`、`settings.backup.import.description`、`settings.backup.summary.replaceNote`、`oauth.nav.description`、`oauth.settings.setPasswordIntro`、`oauth.settings.passwordHint`、`invites.nav.description`、`invites.admin.create.note`、`invites.admin.noNote`

**WS-7（15）**

`operations.intro`、`operations.syncHint`、`stats.value.unpricedNote`、`passwordRecovery.passwordHint`、`signup.usernameHint`、`signup.passwordHint`、`reports.description`、`reports.empty.disabledHint`、`reports.empty.weeklyOnlyHint`、`reports.viewDetail`、`offline.discardDescription`、`oauth.complete.intro`、`oauth.complete.usernameHint`、`oauth.complete.emailHint`、`oauth.complete.existingHint`

**未歸屬：components/asset-export/asset-export-dialog.tsx（4）**

`assetExport.dialogDescription`、`assetExport.locationHint`、`assetExport.minValueHint`、`assetExport.auditNote`

**未歸屬：components/asset-export/asset-export-panel.tsx（1）**

`assetExport.description`

**unreferenced（3）**

`lists.entry.fieldNote`、`assetExport.scope.mineHint`、`assetExport.scope.visibleHint`

## 6. 稽核項目的狀態

| 項目 | 狀態 |
|---|---|
| S-01 伺服器驗證錯誤 | 機制完成（`useApiFormErrors`、`ErrorSummary`、`errors.*`）。**WS-7 接到登入／註冊表單**，WS-3、WS-6 接到各自的表單 |
| S-03 錯誤與重試不一致、太慢 | 基礎完成（逾時、重試次數、`BlockError`、`ConnectionBanner`、單一重試用語）。各頁改用 `QueryBlock` 後才算全部關閉 |
| S-04 開關與核取方塊命中區 | 完成 |
| S-08 同一概念多個名稱 | 目錄完成；元件裡寫死的字串由各頁處理 |
| S-09 對比 | 完成（token）；功能元件裡的 Tailwind 色票由各頁換成語意色 |
| S-10 圖表色 | token 與 `CHART_COLORS` 已提供；**WS-7 套用** |
| S-11 破壞性確認 | `AlertDialogAction variant` 與文案完成；**WS-3、WS-5、WS-6** 在各自的對話框傳 `variant="destructive"` 並在標題寫出對象名稱 |
| S-13 次要目標太小 | 麵包屑完成；位置樹、標籤移除鈕、拖曳把手用 `hit-area`（WS-5、WS-3、WS-4） |
| S-15 每個標題都有副標 | `PageHeading` 契約更新；實際刪除在各頁（§5） |
| S-16 日期格式 | `lib/format/date.ts` 完成；各頁套用 |
| S-17 toast 蓋住底欄 | 見 §8 |
| S-07 內部字串 | API 活動摘要與目錄完成；`create_only`／`replace`、英文 aria-label 等寫死在元件裡的由各頁處理 |

## 7. 測試

- `lib/i18n/messages.test.ts` 新增用語守門（退役詞、手打空白、半形標點、驚嘆號）。
- 因文案變更而機械式更新了 64 個單元測試檔與 32 個 e2e spec 裡寫死的字串。單元測試已全數執行；
  **e2e（`apps/web/tests`）沒有在這個工作流執行**，伺服器產生的字串（通知標題等）保留原樣。合併後請整合分支跑一次 e2e。
- 新測試：`lib/api/errors.test.ts`、`lib/api/use-api-error.test.tsx`、`components/common/block-state.test.tsx`、`lib/format/date.test.ts`、`components/common/section-nav.test.tsx`。
- 最後一次完整單元測試（2027-01-02，`7c3ff2e`）：193 個檔、1306 個測試，1305 通過。
  未通過的是 `components/settings/audit-log-panel.test.tsx` 的「pages forward and back」：單獨重跑 3 次過 2 次，
  是 `findByText` 預設 1 秒等待在機器忙碌時不夠的時間性問題，WS-1 沒有改到這個面板或測試 → **WS-6** 請改成明確等待。
  `lib/offline/engine-artifact.test.ts` 通過。typecheck 與 lint 無錯誤。

## 8. 尚未完成或留給各頁的事

- toast 在 lg 以下停在底欄上方（`--ims-toast-bottom`）；`richColors` 維持開啟，成功與錯誤 toast 仍用 sonner 內建色，是否改成中性樣式留給負責人決定。
- API 在 multipart 上傳驗證失敗時回 500（S-17 後半）不在 WS-1 範圍（不改 API 行為），需要另開工作。
- 句尾句號尚未全面統一（完整句子加句號、標籤不加）；新文案照用語表，舊文案由各頁在 PR 說明提出。
- e2e 未執行（見 §7）。
- 確認框的確認鍵：物品詳情的「刪除」確認鍵目前是主色藍（實測 rgb(36, 99, 235)）。它是移到垃圾桶、可還原，
  依規則應改成直接刪除加「復原」toast（`showUndoToast`），不再跳確認框 → **WS-3**。永久刪除才用 `<AlertDialogAction variant="destructive">`。
- `formatDateTime` 固定 24 小時制（`2027/1/31 23:11`），並把日期與時間之間的特殊空白換成一般空白：
  實測伺服器與瀏覽器的 ICU 版本對「下午／晚上」和空白字元的輸出不同，會造成 hydration 錯誤。
  沒傳 `timeZone` 時用執行環境的時區；伺服器容器若不是臺北時區，在伺服器端先輸出的時間請傳 `'Asia/Taipei'`，或等掛載後再顯示。
- toast 在滑鼠停在上面時不會消失（sonner 的行為，對需要多一點時間閱讀的人有幫助），保留。

## 9. 實際操作檢查（`output/redesign/ws1/ops.mjs`）

由 `apps/web` 執行 `node <路徑>/ops.mjs`（`VP=mobile,tablet,desktop` 可只跑部分寬度），用 QA 帳號對 3101 上的開發伺服器操作，
每個寬度（1280、768、375）各跑一次，測試物品名稱以「WS1檢查」開頭，流程結束時留在垃圾桶：

| 操作 | 檢查 |
| --- | --- |
| 新增物品 → 編輯 → 刪除 → 垃圾桶還原 → 再刪除 | 每一步的結果畫面；確認框初始焦點在「取消」、Esc 可關閉 |
| 儲存後捲到頁尾 | toast 不蓋住「刪除」 |
| 通知偏好的開關 | 點在可見範圍上方 8px 仍會切換並存檔，之後還原 |
| 核取方塊 | 點在可見範圍左側 10px 仍會勾選 |
| Tab 走 45 步 | 沒有焦點被固定頁首或底欄完全蓋住 |
| 移到垃圾桶 → 復原（`RowList`＋`showUndoToast`） | 列消失、toast 在底欄上方、按「復原」後列回來 |
| 讀取失敗區塊 | 「重試」有反應 |
| 攔截 /api/stats、/api/inventory 使其連線失敗 | 約 2 秒出現連線橫幅，恢復後按「全部重試」橫幅消失 |
| 讓 /api/stats 不回應 | 約 13 秒（逾時 12 秒）出現錯誤，而不是無限載入 |

截圖：`ops-*.png`、`shell-before-*.png`、`shell-after-*.png`（375、768、1024、1280、1536）。

## 10. 整合回合（六個頁面工作流合併後，2027-01-02）

從 `feat/phase53-58-family-deploy`（`69015c6`）接續，處理各工作流筆記裡給 WS-1 的請求。沒有改 `apps/api` 與 `packages/api-types`。

### 做了什麼

| 項目 | 結果 | 來源 |
| --- | --- | --- |
| 導覽 | 「分類」入口改成「分類與標籤」→ `/settings/taxonomy`（`nav.taxonomy`）；`/categories` 只剩轉址、不是入口。通知只有鈴鐺，從「更多」與抽屜移除。作用中的入口用 `isNavActive`（最精確比對）：在分類與標籤頁不會同時標示「設定」。設定導覽的名稱改成「分類與標籤」，關鍵字保留「位置」讓搜尋找得到。到達頁 `/dashboard`，`/home` 維持底欄第五格。 | WS-5、WS-2、WS-6 |
| 登入後回原頁 | `proxy.ts`、`(app)/layout.tsx`、閒置登出帶 `?next=`；登入表單與第三方登入帶回去。`lib/auth/return-path.ts` 的 `safeReturnPath` 只接受以單一 `/` 開頭的站內路徑（拒絕絕對網址、`//`、反斜線、控制字元、`..`、登入相關頁）。自己按登出不帶（`markSignedOut`），避免下一位家人被帶到上一個人的頁面。待加入的家庭邀請仍優先。 | WS-3（RO-05） |
| 429 訊息 | `describeApiError` 在有 `Retry-After` 時優先顯示要等多久，90 秒以上改用分鐘（`errors.rateLimitedMinutes`）。`features/auth/form-errors.ts` 的繞道可以留著，也可以拿掉。 | WS-7 |
| 物件形式的錯誤代碼 | `parseApiError().code` 也讀 `detail: { code }`；`locations-panel.tsx` 不再自己解析。 | WS-5 |
| 命中區 | toast 的「復原」外觀 40×36，命中區 48×44。`Switch` 從基礎層第一版就有上下各 10px 的命中區（24 → 44px），設定頁包的 `<label class="min-h-11">` 仍有用（點文字也能切換），不用拿掉。`Checkbox` 同理。 | WS-4、WS-6、WS-2 |
| `SectionLayout` | 新增 `notice`（只在 1024px 以上顯示）；設定頁的「成為管理員」改用它。 | WS-6 |
| `BlockEmpty` | 接受 `data-testid` 等 div 屬性，外面不用再包一層。 | WS-3 |
| 物品頁的區段 | `LoanCard`、`Reminders`（物品頁模式）、`ItemHandoff`、`AssetPanel` 不再各自加卡片外框；資產併入頁面的收合列。借出的預計歸還日用 `formatDate` 並標示逾期，「新增借出」改成次要按鈕。這四個元件只有物品頁在用，所以直接改，沒有加模式參數。 | WS-3 |
| 共用程式 | `formatRelativeTime`、`daysFromToday` 移到 `lib/format/date`；`useAutoRetry` 移到 `components/common` 並由連線橫幅在外框常駐，各頁不用再呼叫。新增 `lib/format/quantity.ts` 的 `formatQuantity`。 | WS-2 |
| 訊息目錄 | `landing.tagline` → `appTagline`，`landing` 命名空間刪除；刪除 17 個沒有引用的鍵（含 `familyPlus.countConflict`、`home.sharedBy`、`nav.categories`、`nav.notifications`）。整合前 2986 個鍵，新增 2 個、刪除 17 個，現在 2971 個；zh-TW 與 en 完全對應。 | WS-7、WS-4、WS-3 |
| DESIGN.md | §6、§7.1、§7.2、§7.5、§7.7、§10 改成實際行為。 | WS-2、WS-4、WS-6 |

刪除的鍵：`nav.categories`、`nav.notifications`、`scan.lookup.retry`、`landing.tagline`、`interface.filterItems`、`interface.listUnavailable`、
`ai.drafts.upload.create`、`items.trash.quantity`、`items.list.retry`、`items.toast.saveFailed`、`collab.loan.card.borrowerUser`、`viewer.badge`、
`inventory.activity.empty`、`familyPlus.noPartitions`、`familyPlus.progressFailed`、`familyPlus.countConflict`、`home.sharedBy`。

檢查方式：`output/redesign/ws1/unused-messages.cjs`（依翻譯函式變數對應命名空間，逐檔比對字面值與模板）。它另外列出 28 個「找不到字面值」的鍵，
人工確認後都保留：`settings.index.pages.*.keywords` 等 21 個由帶點的變數組出（`t(`${key}.keywords`)`），`errors.*` 6 個由 `t(parsed.kind)` 使用，
`operations.succeeded` 無法確定。`home.*` 因為底欄的 `home.${key}` 模板，這個檢查看不出哪些沒人用，`home.sharedBy` 是依 WS-3 的筆記人工確認後刪除。

### 一致性檢查（`output/redesign/ws1/sweep.mjs`、`sheet.mjs`）

43 個頁面 × 375／1280 × 亮／暗，共 172 張截圖與一份量測（`sweep1/report.json`）：

- 一致：每頁一個 `h1`（`text-2xl font-semibold`）；第二層頁面都有 `BackLink`；主要按鈕在標題右側或表單結尾；沒有巢狀卡片、眉標、表情符號；
  沒有水平溢出；主控台沒有錯誤（含缺少訊息鍵）；「重試」只有一個說法；不可復原的確認鍵都是 destructive 樣式。
- 已修正：數量與單位有四種寫法（有無千分位、有無空白、`en-US` 寫死）→ 11 處改用 `formatQuantity`；收據的購買日是原始 ISO 字串 → `formatDate`；
  `/lists` 是寬版而其他簡單清單頁（家人共用、通知、垃圾桶）是閱讀寬度 → 改成閱讀寬度。
- 留給負責人決定，見下。

### 需要負責人決定

1. 通知頁出現已退役的「儀表板」：那是資料庫裡舊的歡迎通知內文（伺服器資料），要不要用一次性的資料更新清掉。
2. `/items/drafts` 每張草稿卡各有一個主要按鈕（畫面上最多 14 個）。它是審核佇列，一卡一個主要動作說得通；若要只留一個，需要重新設計成逐張審核。
3. `/lists/:id` 的「刪除清單」是紅色文字連結，物品頁的「移到垃圾桶」也是文字；其他頁的刪除在「⋯」選單或是按鈕。要不要統一成一種。
4. 手機上 `/locations` 的兩個按鈕在標題與說明下方（說明太長時 `PageHeading` 會換行），其他頁在標題右側。要不要把說明拿掉或縮短。
5. 物品頁數量的數字與單位分開排版（大字數字、小字單位），沒有用 `formatQuantity`；首頁搜尋結果的「可用／總量」也維持原樣。
6. 各工作流筆記裡原本就列給負責人的事項（我的家是否長期保留、單筆掃描留在掃描頁、估值極端值是否省略小數、正式站的語音輸入權限、
   `/items/labels` 與 `/locations/labels` 是否合併）沒有變動。
7. WS-7 提的「統計六個區塊同時失敗時讓區塊安靜一點」沒有做：連線橫幅出現時各區塊仍顯示自己的錯誤。
8. API 的 CORS 沒有 `Access-Control-Expose-Headers: Retry-After`（開發環境跨來源時讀不到秒數）與 multipart 驗證失敗回 500，屬於後端。

### 實際操作（`output/redesign/ws1/verify-integration.mjs`，1280 與 375 各一次，16/16 通過）

未登入開 `/items/new?from=verify` → 登入 → 回到同一頁；三種不安全的 `next` 都留在本站；清掉權杖後重新整理 → 登入頁帶 `next` → 回到通知偏好；
自己登出 → 登入頁不帶 `next`、登入後到首頁；「更多」與抽屜只有一個作用中的「分類與標籤」、沒有通知；13 個入口都到得了、`/categories` 轉到分類與標籤；
物品頁沒有卡片外框、資產列可展開；toast「復原」點在上緣外 3px 仍然有效。

### 沒有驗證的事

- e2e（`apps/web/tests`）仍然沒有執行；這一輪又改了 `navigation.spec.ts` 的一個連結名稱。
- 第三方登入帶 `next` 只有單元測試，沒有對真的 Google／LINE 走過。
- 閒置登出帶 `next` 沒有實際等到逾時，只確認了權杖消失的情況。
- 英文語系只靠單元測試與鍵的對應檢查，這一輪沒有用英文畫面截圖。

