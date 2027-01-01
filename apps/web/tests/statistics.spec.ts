import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()

async function register(request: import("@playwright/test").APIRequestContext, username: string) {
  await request.post("/api/auth/register", {
    data: { email: `${username}@t.io`, username, password: "secret1234" },
  })
}

async function token(request: import("@playwright/test").APIRequestContext, username: string) {
  const res = await request.post("/api/auth/login", { data: { username, password: "secret1234" } })
  return ((await res.json()) as { access_token: string }).access_token
}

async function loginUi(page: import("@playwright/test").Page, username: string) {
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill("secret1234")
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
}

test("statistics shows valuation, trend and count tables once there are items", async ({ page, request }) => {
  const u = `stat_${unique()}`
  await register(request, u)
  const headers = { Authorization: `Bearer ${await token(request, u)}` }
  await request.post("/api/items", { headers, data: { name: "咖啡豆", quantity: 2, cost: "100" } })
  await request.post("/api/items", { headers, data: { name: "濾紙", quantity: 1 } })
  await loginUi(page, u)
  await page.goto("/statistics")

  await expect(page.getByRole("heading", { name: "庫存估值" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "近30天新增" })).toBeVisible()
  await expect(page.getByText(/共新增2件/)).toBeVisible()
  const byCategory = page.getByRole("table", { name: "依分類" })
  await expect(byCategory.getByRole("row").nth(1)).toContainText("未分類")
  await expect(page.getByRole("table", { name: "依位置" })).toBeVisible()
  // 沒有標籤、沒有指定倉庫：那兩個區塊不出現，也沒有空的圖表框
  await expect(page.getByRole("heading", { name: "熱門標籤" })).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "倉庫分布" })).toHaveCount(0)
  await expect(page.getByText("尚無資料")).toHaveCount(0)
})

test("an account without items gets one sentence and one action", async ({ page, request }) => {
  const u = `stat2_${unique()}`
  await register(request, u)
  await loginUi(page, u)
  await page.goto("/statistics")

  await expect(page.getByText(/還沒有物品/)).toBeVisible()
  await expect(page.getByRole("link", { name: "新增物品" })).toHaveAttribute("href", "/items/new")
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0)
})
