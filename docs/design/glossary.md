# 用語表

介面文案（`apps/web/messages/zh-TW.json`、`en.json`）與 API 產生的通知文字都照這份表。新增或修改文案前先查這裡；
需要新詞時先加進表再使用。守門測試在 [messages.test.ts](../../apps/web/lib/i18n/messages.test.ts) 的「catalogue wording」，
踩到時改文案，不要放寬測試。

2027-01-02 建立（Phase 59 WS-1）。

## 一個概念一個名稱

| 概念 | zh-TW | en | 取代的說法 | 備註 |
|---|---|---|---|---|
| `/dashboard` | 首頁 | Home | 儀表板、Dashboard | 頂部導覽、底欄、頁面標題都用同一個名稱 |
| `/home` | 我的家 | My home | （英文底欄原本寫 Tasks） | 家務、提醒、家庭資料 |
| 掃描條碼或 QR | 掃描 | Scan | 掃碼 | 按鈕名稱「掃描」；輔助說明「掃描條碼」 |
| `/collaboration` 頁面與導覽 | 家人共用 | Family sharing | 協作、Collaboration | 導覽分組標題用「共用」／Sharing |
| 一起共用物品的一群人 | 家庭群組 | family group | 群組、家庭（單獨使用時） | 上下文已清楚時可省略為「群組」 |
| 登入用的識別字 | 使用者名稱 | username | 帳號（指這個欄位時） | 「帳號」只指整個帳戶：建立帳號、帳號已停用 |
| 用掉庫存 | 取用 | use | 消耗、領用、consume | 預留後取走也叫取用 |
| 增加庫存 | 補貨 | restock | 進貨、receive | 「入庫」只留給「把草稿或採買結果加入庫存」這個動作 |
| 把物品借給別人 | 借出 | lend（已借出：lent） | 借用（當動作時） | 對象是「借用人」；過期未還是「逾期未還」 |
| 核對實際數量 | 盤點 | stocktake（動作：count） | 清點、實盤、cycle count | |
| 物品從系統消失 | 刪除 | delete | — | 可還原時說「移到垃圾桶」 |
| 解除關聯但東西還在 | 移除 | remove | — | 移除成員、移除標籤、移出清單 |
| 加一筆資料 | 新增 | add | — | 新增物品、新增借出 |
| 建立容器或結構 | 建立 | create | — | 建立帳號、建立家庭群組、建立清單 |
| 進入既有的群體或集合 | 加入 | join／add to | — | 加入家庭群組、加入採買清單 |
| 已刪除物品的暫存處 | 垃圾桶 | Trash | 回收站（中國用語） | |
| 程式存取用的憑證 | API 權杖 | API token | Token、API Tokens | 只出現在設定的進階區 |
| Webhook 的目的地 | 接收網址 | receiving URL | endpoint、Endpoint URL | |
| Webhook 的一次送出 | 傳送紀錄 | delivery | delivery（中文介面裡的英文） | |
| 物品上的分類字詞 | 標籤 | tag | tag（中文介面裡的英文） | QR 貼紙也叫「標籤」，需要區分時寫「QR 標籤」 |
| 離線時存在裝置上的資料 | 離線資料 | offline data | 快照、snapshot | 收據保存的內容寫「明細」 |
| 物品異動紀錄裡的一次修改 | 變更 | edit | 快照、Snapshot | |
| 再做一次失敗的動作 | 重試（按鈕）；再試一次（句子裡） | Retry；Try again | 請重試、請稍後重試、Please retry | 全站只有這一組 |
| 稱呼使用者 | 你 | you | 您 | |

## 登入與通知方式

瀏覽器是主要的使用方式。LINE、Google、Telegram、Email、瀏覽器推播都是**選用**的登入或通知方式：

- 只在設定它們的地方提到（`設定 → 登入方式`、`設定 → 通知管道`、`設定 → LINE`）。
- 外框、首次使用、空白狀態、錯誤訊息不出現「用 LINE 比較方便」之類的引導。
- 說明文字寫成「也可以用 LINE 收到通知」，不寫成預設或建議做法。

## 寫法

**中文**

- 臺灣用語，全形標點（，。？：；（）「」），刪節號用 `…`。不用驚嘆號、表情符號、`✓` 之類的符號開頭。
- 中文與英文、數字之間**不手打空白**：寫「共{count}件」「匯出CSV」。間距由 CSS 的 `text-autospace` 處理。
  連續的英文詞之間照常空格（`Google Gemini`）。
- 不用「——」連接兩句，拆成兩句或用逗號。不寫「…即可…」，直接寫結果：「連線後才能更新庫存。」
- 不寫「歡迎」「輕鬆」「一鍵」之類的行銷語氣。
- 按鈕用「動詞＋受詞」：新增物品、匯出CSV、重送失敗的通知。避免單獨的「前往」「更多」「確定」。
- 確認框標題是問句並寫出對象：「要刪除這件物品嗎？」內文寫後果，確認鍵重複動詞（「刪除」），不寫「確定」。
- 錯誤訊息寫原因與下一步，不責怪使用者，不顯示伺服器的英文原文。
- 完整句子以句號結尾；標籤、按鈕、欄位名稱不加句號。
- 系統用語（cron、JSON、HMAC、IANA）只留在管理員與進階設定；一般頁面改寫成白話。

**English**

- Sentence case everywhere, including headings and buttons (“Import and export”, not “Import / Export”).
- No “please”, no exclamation marks, no em dashes joining clauses. Two short sentences instead.
- Buttons are verb + object. Errors say what happened and what to do next.
- Use “sign in” (not “log in”), “Trash”, “Home”.

## 日期、時間與數字

- 一律用 [`lib/format/date.ts`](../../apps/web/lib/format/date.ts)：`formatDate`（2027/1/31；Jan 31, 2027）、
  `formatDateTime`（不顯示秒）、`formatDateRange`、`formatRelativeDay`（7 天內用「昨天」「3 天前」）。
- 報表週期用 [`lib/format/period.ts`](../../apps/web/lib/format/period.ts)：`2026年10月12–18日`。
- 金額用 [`lib/format/currency.ts`](../../apps/web/lib/format/currency.ts)。數字欄加 `tabular-nums`。
- 起訖用「–」（en dash），不用「-」或「~」。缺值用「—」。
