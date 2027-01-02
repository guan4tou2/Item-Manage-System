import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()

async function register(request: import("@playwright/test").APIRequestContext, username: string) {
  await request.post("/api/auth/register", {
    data: { email: `${username}@t.io`, username, password: "secret1234" },
  })
}

async function loginUi(page: import("@playwright/test").Page, username: string) {
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill("secret1234")
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
}

test("non-admin：桌面直接進個人資料、側欄沒有管理頁、admin 子頁說明僅限管理員", async ({ page, request }) => {
  const u = `set_${unique()}`
  await register(request, u)
  const login = await request.post("/api/auth/login", {
    data: { username: u, password: "secret1234" },
  })
  const token = (await login.json()).access_token as string
  const status = await request.get("/api/auth/bootstrap-admin", {
    headers: { Authorization: `Bearer ${token}` },
  })
  const noAdminYet = (await status.json()).available === true
  await loginUi(page, u)

  // 桌面寬度沒有索引頁：/settings 直接落在第一個分頁，分頁清單固定在旁邊
  await page.goto("/settings")
  await page.waitForURL("**/settings/profile")
  const nav = page.getByRole("navigation", { name: "設定" })
  await expect(nav.getByText("帳號", { exact: true })).toBeVisible()
  await expect(nav.getByText("通知", { exact: true })).toBeVisible()
  await expect(nav.getByText("資料", { exact: true })).toBeVisible()
  await expect(nav.getByText("家庭成員", { exact: true })).toHaveCount(0)
  await expect(nav.getByRole("link", { name: "系統健康" })).toHaveCount(0)

  // 「成為管理員」只在站台真的沒有管理員時出現
  const prompt = page.getByText("這個站台還沒有管理員。")
  if (noAdminYet) await expect(prompt).toBeVisible()
  else await expect(prompt).toHaveCount(0)

  // 直接 URL 訪問 admin 子頁 → 說明（不 redirect）
  await page.goto("/settings/members")
  await expect(page.getByText("這個頁面只有管理員可以使用。")).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/members$/)
  await page.goto("/settings/operations")
  await expect(page.getByText("這個頁面只有管理員可以使用。")).toBeVisible()
  await expect(page.getByRole("button", { name: "重新檢查" })).toHaveCount(0)
})

test("手機寬度：/settings 是分組清單，點進去後有返回設定", async ({ page, request }) => {
  const u = `set3_${unique()}`
  await register(request, u)
  await loginUi(page, u)
  await page.setViewportSize({ width: 375, height: 812 })

  await page.goto("/settings")
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole("heading", { name: "帳號", exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "選用的連線", exact: true })).toBeVisible()
  await page.getByRole("link", { name: "密碼", exact: true }).click()
  await page.waitForURL("**/settings/password")
  await expect(page.getByRole("heading", { name: "密碼", exact: true })).toBeVisible()
  await page.getByRole("link", { name: "設定", exact: true }).first().click()
  await expect(page).toHaveURL(/\/settings$/)
})

test("bootstrap 後家庭成員群組出現；環境已有 admin 時維持隱藏（依 API 分支）", async ({ page, request }) => {
  const u = `set2_${unique()}`
  await register(request, u)
  const login = await request.post("/api/auth/login", {
    data: { username: u, password: "secret1234" },
  })
  const token = (await login.json()).access_token as string
  const boot = await request.post("/api/auth/bootstrap-admin", {
    headers: { Authorization: `Bearer ${token}` },
  })
  const becameAdmin = boot.status() === 200

  await loginUi(page, u)
  await page.goto("/settings")
  await page.waitForURL("**/settings/profile")
  const nav = page.getByRole("navigation", { name: "設定" })

  // 不論哪個分支，站台此時都已經有管理員，所以不再詢問
  await expect(page.getByText("這個站台還沒有管理員。")).toHaveCount(0)
  if (becameAdmin) {
    await expect(nav.getByText("家庭成員", { exact: true })).toBeVisible()
    await nav.getByRole("link", { name: "成員管理" }).click()
    await page.waitForURL("**/settings/members")
    await expect(page.getByRole("heading", { name: "成員管理" })).toBeVisible()
  } else {
    await expect(nav.getByText("家庭成員", { exact: true })).toHaveCount(0)
  }
})
