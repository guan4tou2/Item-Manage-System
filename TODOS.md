# TODOS

> 長期／跨 milestone 待辦清單。近期工作計畫見 `docs/plans/`；設計契約見 `docs/plans/2026-10-15-next-iteration-roadmap.md` §五。

## 設計（2026-10-15 `/plan-design-review` 產出）

- [x] **釐清 `.impeccable.md` 與實作色票落差**：文件寫「deep purple primary」，`apps/web/app/globals.css` 實作為藍色（hue 221）→ **2026-10-15 完成：決定改文件；藍色為正典（見 `DESIGN.md` §3）**
- [x] **產出 `DESIGN.md`**：以 `.impeccable.md` 為底，沉澱 roadmap §五 設計契約 → **2026-10-15 完成（`/design-consultation`）**；preview：`~/.slate/designs/ims-quiet-instrument.html`
- [ ] **（可選）安裝 gstack designer**：補跑視覺 mockup 審查（本次為文字審查）
- [ ] **各 phase 展開時**：將 roadmap §5.4 互動狀態表逐介面填寫，作為驗收條件（Phase 22 起）
- [ ] **Phase 22 起套用 `DESIGN.md` 驗收**：徽章色階（§3.3）、掃描儀式（§6）、tnum 規則（§4）帶入對應 phase

## 待擁有者決定（Phase 59 與實測修正）

下列事項程式已有目前的做法，但需要擁有者確認或另外決定。決定後請同步更新[使用手冊](User_Manual_zh-TW.md)、[功能詳述](FEATURES.md)與[部署指南](Deployment_Guide_zh-TW.md)。

- [ ] **新建最上層位置與分類的預設共用**：目前家庭群組的擁有者或管理員（只管理一個家庭群組時）新建的預設與家庭共用，其他人預設私人；開關是 `SHARE_NEW_ROOTS_WITH_HOUSEHOLD`（預設 `true`）。請確認這個預設，或改成一律私人。CSV 匯入自動建立的仍是私人
- [ ] **合併既有的平行樹**：升級後每個人原有的位置與分類維持私人，不會自動合併。目前的做法是一人設為共用、其他人用批次搬移把物品搬過去。是否要提供合併工具或一次性的合併步驟
- [ ] **登入鎖定以使用者名稱為鍵**：帳號層級的鎖定不分來源 IP，知道使用者名稱的人可以用錯誤密碼讓那個帳號持續被鎖（每次 15 分鐘起）。建議的做法是 device cookie：成功登入過的裝置不受帳號層級鎖定影響。尚未實作，需要排程。在那之前的緩解是邀請制、站台在 Cloudflare 後面，以及維護者可用 `scripts/reset_password.py` 重設
- [ ] **語音搜尋的麥克風權限標頭**：nginx 送出 `Permissions-Policy: microphone=()`，正式站台不會出現語音輸入按鈕。要開放需改成 `microphone=(self)`；語音辨識由瀏覽器廠商的服務處理，是隱私上的決定
- [ ] **「我的家」是否留在手機底部導覽**：目前底部五格是首頁、物品、掃描、採買、我的家
- [ ] **一鍵「已買」不記錄金額與到期日**：要記金額、商店或到期日時用該列選單的「記錄數量與金額」；只有追蹤批次的物品會在「已買」時詢問到期日。是否要在一鍵流程補問
- [ ] **電子發票的重複檢查範圍**：目前以使用者為單位，同一人不能重複匯入同一張發票，不同家人各自匯入同一張不會互擋。是否改成以家庭為單位
- [ ] **依賴稽核的 pillow 豁免**：`make audit` 與 CI 的 pip-audit 目前沒有任何豁免項目，`apps/api/pyproject.toml` 以 `pillow>=13.0.0` 作為修補下限。是否為 pillow 加入豁免
- [ ] **Open Food Facts 的聯絡字串**：條碼外部查詢的 User-Agent 會附上 `BARCODE_LOOKUP_CONTACT`，留空時使用專案網址。開啟外部查詢前，決定要填的網址或信箱

### 文件核對時發現、尚未處理的落差

- [ ] 刪除家庭共用的分類被伺服器拒絕時（`409 has_items`／`has_children`、`403 owner_or_admin_only`），介面只顯示「無法刪除，請再試一次。」，而且確認視窗仍寫「刪除後它們會變成未分類」
- [ ] CSV 匯入超過 5000 列（`too_many_rows`）時，介面沒有對應的說明文字
- [ ] `DELETE /api/locations/{id}` 的 `409` 回報所有人的物品總數，分類只回報呼叫者看得到的數量，兩者不一致
- [ ] 位置與分類沒有版本檢查，兩人同時改名時後寫入者覆蓋；個人備份不含別人擁有的共用樹，也不記錄共用範圍；沒有「清空垃圾桶」
