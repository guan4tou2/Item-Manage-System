import { expect, test, type APIRequestContext, type Page } from "@playwright/test"

import zh from "../messages/zh-TW.json"

const PASSWORD = "secret1234"
const current = zh.settings.password.current
const wrong = zh.errors.code.current_password_incorrect

async function signIn(page: Page, request: APIRequestContext, prefix: string) {
  const name = `${prefix}_${Date.now().toString(36)}`
  const registered = await request.post("/api/auth/register", {
    data: { email: `${name}@example.com`, username: name, password: PASSWORD },
  })
  expect(registered.status()).toBe(201)
  await page.goto("/login")
  await page.fill("#username", name)
  await page.fill("#password", PASSWORD)
  await page.click('button[type="submit"]')
  await page.waitForURL("**/dashboard")
  return name
}

test("換電子郵件與建立 API 權杖都要先輸入目前密碼", async ({ page, request }, info) => {
  const name = await signIn(page, request, "sec")
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto("/settings/profile")
    const email = page.getByLabel(zh.settings.profile.email, { exact: true })
    await expect(email).toHaveValue(/@example\.com$/)
    await expect(page.getByLabel(current, { exact: true })).toHaveCount(0)
    await email.fill(`${name}_${width}@example.com`)
    await page.getByLabel(current, { exact: true }).fill("wrong-guess")
    await page.getByRole("button", { name: zh.settings.profile.save, exact: true }).click()
    await expect(page.getByText(wrong)).toBeVisible()
    expect(await overflow()).toBeLessThanOrEqual(0)
    await page.screenshot({ path: info.outputPath(`profile-${width}.png`) })
    await page.getByLabel(current, { exact: true }).fill(PASSWORD)
    await page.getByRole("button", { name: zh.settings.profile.save, exact: true }).click()
    await expect(page.getByText(zh.settings.profile.saved)).toBeVisible()

    await page.goto("/settings/tokens")
    await page.getByLabel(zh.settings.tokens.nameLabel, { exact: true }).fill(`腳本 ${width}`)
    await page.getByLabel(current, { exact: true }).fill(PASSWORD)
    expect(await overflow()).toBeLessThanOrEqual(0)
    await page.screenshot({ path: info.outputPath(`tokens-${width}.png`) })
    await page.getByRole("button", { name: zh.settings.tokens.create, exact: true }).click()
    await expect(page.getByLabel(zh.settings.tokens.created)).toHaveValue(/^ims_pat_/)
  }
})

test("連不到伺服器時登出，這台裝置也不會留著登入狀態，恢復連線後補登出", async ({ page, request, context }) => {
  await signIn(page, request, "off")
  await page.route("**/api/auth/logout", (route) => route.abort())
  await page.getByRole("button", { name: /使用者選單/ }).click()
  await page.getByRole("menuitem", { name: /登出/ }).click()
  await page.waitForURL((url) => url.pathname === "/login")
  const names = async () => (await context.cookies()).map((cookie) => cookie.name)
  expect(await names()).not.toContain("ims_token")

  await page.unroute("**/api/auth/logout")
  const finished = page.waitForResponse((response) => response.url().endsWith("/api/auth/logout"))
  await page.goto("/dashboard")
  await page.waitForURL((url) => url.pathname === "/login")
  expect((await finished).status()).toBe(204)
  expect(await names()).not.toContain("refresh_token")
})

test("登入頁的 next 不會把人帶到別的網站", async ({ page, request, baseURL }) => {
  await signIn(page, request, "next")
  for (const next of ["/%2e//example.com/x", "/.//example.com/x", "/items/%2e%2e//example.com"]) {
    await page.goto(`/login?next=${encodeURIComponent(next)}`)
    expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin)
    expect(new URL(page.url()).pathname).toBe("/dashboard")
  }
})
