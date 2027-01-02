import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()

async function register(request: import("@playwright/test").APIRequestContext, username: string) {
  const email = `${username}@t.io`
  const password = "secret1234"
  const reg = await request.post("/api/auth/register", { data: { email, username, password } })
  expect(reg.status()).toBe(201)
  const { access_token: accessToken } = await reg.json()
  return { username, password, accessToken }
}

async function loginUi(page: import("@playwright/test").Page, username: string, password: string) {
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
}

test("items full CRUD lifecycle", async ({ page, request }) => {
  const u = `crud_${unique()}`
  const { username, password } = await register(request, u)
  await loginUi(page, username, password)

  await page.goto("/items")
  await expect(page.getByText("還沒有任何物品")).toBeVisible()

  // 空白狀態只留一個建立入口，標題旁的「新增物品」收起（DESIGN §7.1）
  await expect(page.getByRole("link", { name: "新增物品", exact: true })).toHaveCount(0)
  await page.getByRole("link", { name: "新增第一件物品" }).click()
  await page.waitForURL("**/items/new")
  await page.getByLabel("名稱").fill("燈泡")
  await page.getByLabel("數量", { exact: true }).fill("3")
  // 描述與標籤收在「描述、標籤與備註」裡
  await page.getByRole("button", { name: "描述、標籤與備註" }).click()
  await page.getByLabel("描述").fill("臥室用")

  const tagInput = page.getByLabel("標籤", { exact: true })
  await tagInput.fill("家電")
  await tagInput.press("Enter")
  await tagInput.fill("備品")
  await tagInput.press("Enter")

  await page.getByRole("button", { name: "儲存物品" }).click()
  await expect(page.getByRole("heading", { name: "燈泡" })).toBeVisible()

  await page.goto("/items")
  await expect(page.getByRole("link", { name: "燈泡" })).toBeVisible()

  await page.getByPlaceholder("搜尋名稱、條碼、標籤或備註…").fill("燈")
  await expect(page.getByRole("link", { name: "燈泡" })).toBeVisible()

  await page.getByRole("link", { name: "燈泡" }).click()
  await page.getByRole("link", { name: "編輯" }).click()
  await page.getByLabel("名稱").fill("LED 燈泡")
  await page.getByRole("button", { name: "儲存變更" }).click()
  await expect(page.getByRole("heading", { name: "LED 燈泡" })).toBeVisible()

  // 移到垃圾桶可以復原，所以不再跳確認框
  await page.getByRole("button", { name: "移到垃圾桶" }).click()
  await page.waitForURL("**/items")
  await expect(page.getByText("已將「LED 燈泡」移到垃圾桶")).toBeVisible()
  await expect(page.getByText("還沒有任何物品")).toBeVisible()

  await page.getByRole("button", { name: "其他物品工具" }).click()
  await page.getByRole("menuitem", { name: "垃圾桶" }).click()
  await expect(page.getByRole("heading", { name: "垃圾桶" })).toBeVisible()
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: "LED 燈泡" })).toContainText("3")
  await page.getByRole("button", { name: "還原LED 燈泡", exact: true }).click()
  await expect(page.getByText("垃圾桶沒有物品。")).toBeVisible()

  // 返回連結寫上層頁面的名稱
  await page.getByRole("main").getByRole("link", { name: "物品", exact: true }).click()
  await page.waitForURL("**/items")
  await page.getByRole("link", { name: "LED 燈泡", exact: true }).click()
  await expect(page.getByRole("heading", { name: "LED 燈泡" })).toBeVisible()
  await expect(page.getByText("臥室用", { exact: true })).toBeVisible()
})

test("opening a result right after typing works, and going back keeps the search", async ({ page, request }) => {
  const { username, password } = await register(request, `fast_${unique()}`)
  await loginUi(page, username, password)
  await page.goto("/items/new")
  await page.getByLabel("名稱").fill("燈泡")
  await page.getByRole("button", { name: "儲存物品" }).click()
  await expect(page.getByRole("heading", { name: "燈泡" })).toBeVisible()
  await page.goto("/items")
  const link = page.getByRole("link", { name: "燈泡" })
  await expect(link).toBeVisible()
  // 網路慢時換頁要等，這段時間內搜尋文字不能再搶著改網址
  await page.route(/_rsc=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.continue()
  })
  await page.getByPlaceholder("搜尋名稱、條碼、標籤或備註…").fill("燈")
  await link.click()
  await expect(page.getByRole("link", { name: "編輯" })).toBeVisible({ timeout: 10_000 })
  await page.goBack()
  await expect(page.getByPlaceholder("搜尋名稱、條碼、標籤或備註…")).toHaveValue("燈")
})

test("filtering by tag narrows results", async ({ page, request }) => {
  const u = `filter_${unique()}`
  const { username, password } = await register(request, u)
  await loginUi(page, username, password)

  for (const [name, tag] of [["筆記本", "文具"], ["筆", "文具"], ["杯子", "廚具"]] as const) {
    await page.goto("/items/new")
    await page.getByLabel("名稱").fill(name)
    await page.getByRole("button", { name: "描述、標籤與備註" }).click()
    const tagInput = page.getByLabel("標籤", { exact: true })
    await tagInput.fill(tag)
    await tagInput.press("Enter")
    await page.getByRole("button", { name: "儲存物品" }).click()
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible()
  }

  await page.goto("/items")
  await expect(page.getByRole("link", { name: "筆", exact: true })).toBeVisible()
  // 標籤篩選收在一個可複選的選單裡
  const tagFilter = page.getByRole("button", { name: "標籤 所有標籤" })
  await tagFilter.click()
  // 勾選狀態來自網址上的篩選條件，寫回網址後才會反映（不能用 check() 的即時驗證）
  await page.getByRole("checkbox", { name: "廚具" }).click()
  await expect(page.getByRole("checkbox", { name: "廚具" })).toBeChecked()
  await expect(page.getByRole("button", { name: "標籤 已選1個" })).toBeVisible()
  await expect(page.getByRole("link", { name: "杯子" })).toBeVisible()
  await expect(page.getByRole("link", { name: "筆" })).toHaveCount(0)
  await expect(page).toHaveURL(/[?&]tags?=/)
})

test.describe("filtered list recovery", () => {
  test.use({ serviceWorkers: "block" })

  test("retries the same query and shows the item returned by the API", async ({ page, request }) => {
    const { username, password, accessToken } = await register(request, `retry_${unique()}`)
    const name = "驗收用路由器"
    const created = await request.post("/api/items", {
      headers: { Authorization: `Bearer ${accessToken}` },
      data: { name, quantity: 3 },
    })
    expect(created.status()).toBe(201)
    await loginUi(page, username, password)

    const query = new URLSearchParams({ q: "路由器", min_quantity: "2" })
    const matchesList = (url: URL) => url.pathname === "/api/items" && url.searchParams.has("q")
    await page.route(matchesList, route => route.fulfill({ status: 503, json: { detail: "Unavailable" } }))
    await page.goto(`/items?${query}`)
    const error = page.getByRole("alert").filter({ hasText: "無法載入物品清單。" })
    await expect(error).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText("沒有符合條件的物品。", { exact: true })).toBeHidden()

    await page.unroute(matchesList)
    const retried = page.waitForResponse(response => matchesList(new URL(response.url())))
    await page.getByRole("button", { name: "重試", exact: true }).click()
    const response = await retried
    expect(response.status()).toBe(200)
    for (const [key, value] of query) {
      expect(new URL(response.url()).searchParams.get(key)).toBe(value)
      expect(new URL(page.url()).searchParams.get(key)).toBe(value)
    }
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible()
    await expect(error).toBeHidden()

    const search = page.getByPlaceholder("搜尋名稱、條碼、標籤或備註…")
    await search.fill("找不到的驗收品名")
    await expect(page.getByText("沒有符合條件的物品。", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: "清除搜尋與篩選" }).click()
    await expect(page).toHaveURL(/\/items$/)
    await expect(search).toHaveValue("")
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible()
  })
})

test("cannot view another user's item", async ({ page, request }) => {
  const a = `a_${unique()}`
  const b = `b_${unique()}`
  const creds_a = await register(request, a)
  const creds_b = await register(request, b)

  const loginRes = await request.post("/api/auth/login", {
    data: { username: creds_a.username, password: creds_a.password },
  })
  const token = (await loginRes.json()).access_token
  const created = await request.post("/api/items", {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: "secret" },
  })
  expect(created.status()).toBe(201)
  const itemId = (await created.json()).id

  await loginUi(page, creds_b.username, creds_b.password)
  await page.goto(`/items/${itemId}`)
  await expect(page.getByText("找不到此物品")).toBeVisible()
})
