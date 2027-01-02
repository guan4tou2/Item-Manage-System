import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()

async function register(request: import("@playwright/test").APIRequestContext, username: string) {
  const email = `${username}@t.io`
  const password = "secret1234"
  const reg = await request.post("/api/auth/register", { data: { email, username, password } })
  expect(reg.status()).toBe(201)
  return { username, password }
}

async function loginUi(page: import("@playwright/test").Page, username: string, password: string) {
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
}

test("偏好矩陣：預設摘要、切換持久化與重置流程", async ({ page, request }) => {
  const u = `pref_${unique()}`
  const { username, password } = await register(request, u)
  await loginUi(page, username, password)

  await page.goto("/settings/notifications")
  await expect(page.getByRole("heading", { name: "通知偏好" })).toBeVisible()
  const matrix = page.getByTestId("preferences-matrix")
  for (const group of ["物品提醒", "借還與共用", "系統與報表"]) {
    await expect(matrix.getByRole("columnheader", { name: group })).toBeVisible()
  }
  // 還沒調整過：沒有「恢復預設值」
  await expect(page.getByRole("button", { name: "恢復預設值" })).toHaveCount(0)

  const lowStockSwitch = matrix.getByRole("switch", { name: "庫存不足：站內" })
  await expect(lowStockSwitch).toBeChecked()
  // 開關立即生效，不另外跳提示；等伺服器確認後再重新載入
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes("/notifications/preferences") &&
      response.request().method() !== "GET" &&
      response.ok(),
  )
  await lowStockSwitch.click()
  await saved
  await expect(lowStockSwitch).not.toBeChecked()

  // reload 後覆寫仍在，並出現「恢復預設值」
  await page.reload()
  await expect(matrix.getByRole("switch", { name: "庫存不足：站內" })).not.toBeChecked()

  // 重置為預設
  await page.getByRole("button", { name: "恢復預設值" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "恢復預設值" }).click()
  await expect(page.getByText("已恢復預設值")).toBeVisible()
  await expect(page.getByRole("button", { name: "恢復預設值" })).toHaveCount(0)
  await expect(matrix.getByRole("switch", { name: "庫存不足：站內" })).toBeChecked()
})

test("鎖定類型不可關閉；未連結的管道不列出，伺服器有設定時才連往通知管道", async ({ page, request }) => {
  const u = `pref2_${unique()}`
  const { username, password } = await register(request, u)
  await loginUi(page, username, password)

  await page.goto("/settings/notifications")

  const matrix = page.getByTestId("preferences-matrix")
  await expect(matrix.getByRole("switch", { name: "群組邀請：站內" })).toBeDisabled()
  await expect(matrix.getByRole("row", { name: /群組邀請/ })).toContainText("不可關閉")

  // 這組服務沒有設定寄信、帳號也沒連結 LINE：矩陣沒有這兩欄
  await expect(matrix.getByRole("switch", { name: "庫存不足：Email" })).toHaveCount(0)
  await expect(matrix.getByRole("switch", { name: "庫存不足：LINE" })).toHaveCount(0)
  await expect(matrix.getByRole("switch", { name: "庫存不足：站內" })).toBeEnabled()

  // 這組服務一個站外管道都沒設定：不提使用者無法連結的管道
  const manage = page.getByRole("link", { name: "管理通知管道" })
  await expect(manage).toHaveCount(0)

  // 伺服器設定了 LINE、但這個帳號還沒連結：頁尾出現一個連到通知管道的連結
  await page.route("**/api/channels/status", async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), line_configured: true } })
  })
  await page.reload()
  await manage.click()
  await expect(page).toHaveURL(/\/settings\/channels$/)
})

test("行動視窗（390）以每類型卡片佈局呈現偏好矩陣", async ({ page, request }) => {
  const u = `pref3_${unique()}`
  const { username, password } = await register(request, u)
  await loginUi(page, username, password)
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto("/settings/notifications")

  await expect(page.getByTestId("preferences-matrix")).toBeHidden()
  const cards = page.getByTestId("preferences-list")
  const lowStockSwitch = cards.getByRole("switch", { name: "庫存不足：站內" })
  await expect(lowStockSwitch).toBeVisible()
  await lowStockSwitch.click()
  await expect(lowStockSwitch).not.toBeChecked()
})

test("關閉站內「庫存不足」後，門檻觸發不再產生站內通知", async ({ page, request }) => {
  const u = `pref4_${unique()}`
  const { username, password } = await register(request, u)
  await loginUi(page, username, password)

  // UI 切換：庫存不足 × 站內 → 關（等伺服器回應確認）
  await page.goto("/settings/notifications")
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes("/notifications/preferences") &&
      response.request().method() !== "GET" &&
      response.ok(),
  )
  await page
    .getByTestId("preferences-matrix")
    .getByRole("switch", { name: "庫存不足：站內" })
    .click()
  await saved

  // API 觸發：建立物品後跨過低庫存門檻
  const login = await request.post("/api/auth/login", { data: { username, password } })
  const token = (await login.json()).access_token
  const headers = { Authorization: `Bearer ${token}` }
  const item = await request.post("/api/items", {
    headers,
    data: { name: "偏好整合盒", quantity: 5, min_quantity: 2 },
  })
  const itemId = (await item.json()).id
  await request.patch(`/api/items/${itemId}`, { headers, data: { quantity: 1 } })

  // 通知中心：帳號建立的通知（鎖定類型）仍在，但不應出現庫存不足
  await page.goto("/notifications")
  await expect(page.getByText("帳號已建立")).toBeVisible()
  await expect(page.getByText(/庫存不足/)).toHaveCount(0)
})
