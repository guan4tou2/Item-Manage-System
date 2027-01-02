import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()

/** 未登入開受保護的頁面：導到登入頁，並把原本要去的站內路徑帶在 `next`（DESIGN §7.1）。 */
async function expectLoginWithNext(page: import("@playwright/test").Page, path: string) {
  await page.waitForURL((url) => url.pathname === "/login")
  const url = new URL(page.url())
  expect(url.searchParams.get("next")).toBe(path)
  expect([...url.searchParams.keys()]).toEqual(["next"])
  await expect(page.getByLabel("使用者名稱")).toBeVisible()
}

test("anon user accessing /dashboard redirects to /login", async ({ page }) => {
  await page.goto("/dashboard")
  await expectLoginWithNext(page, "/dashboard")
})

test("anon user accessing /items redirects to /login", async ({ page }) => {
  await page.goto("/items?q=%E7%87%88")
  // 查詢字串原樣帶回（仍是編碼過的形式）
  await expectLoginWithNext(page, "/items?q=%E7%87%88")
})

test("signing in after being sent to /login returns to the page that was asked for", async ({ page, request }) => {
  const suffix = unique()
  const username = `nav_next_${suffix}`
  const password = "secret1234"
  const registered = await request.post("/api/auth/register", {
    data: { email: `${username}@example.com`, username, password },
  })
  expect(registered.status()).toBe(201)

  await page.goto("/settings/notifications")
  await expectLoginWithNext(page, "/settings/notifications")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/settings/notifications")
  await expect(page.getByRole("heading", { name: "通知偏好" })).toBeVisible()
})

test("after login, landing / redirects to /dashboard", async ({ page, request }) => {
  const suffix = unique()
  const username = `nav_${suffix}`
  const email = `nav_${suffix}@example.com`
  const password = "secret1234"

  await request.post("/api/auth/register", {
    data: { email, username, password },
  })

  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")

  // 訪問 / 應自動 redirect 到 /dashboard
  await page.goto("/")
  await page.waitForURL("**/dashboard")
  expect(page.url()).toContain("/dashboard")
})

test("logged-in user visiting /login bounces to /dashboard", async ({ page, request }) => {
  const suffix = unique()
  const username = `nav2_${suffix}`
  const email = `nav2_${suffix}@example.com`
  const password = "secret1234"

  await request.post("/api/auth/register", {
    data: { email, username, password },
  })
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")

  await page.goto("/login")
  await page.waitForURL("**/dashboard")
})

test("short mobile viewport: scrolls to Settings and restores focus when dismissed", async ({ page, request, isMobile }) => {
  const suffix = unique()
  const username = `mob_${suffix}`
  const email = `mob_${suffix}@example.com`
  const password = "secret1234"

  await request.post("/api/auth/register", {
    data: { email, username, password },
  })

  await page.setViewportSize({ width: 375, height: 500 })
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")

  const trigger = page.getByRole("button", { name: "開啟選單" })
  const drawer = page.getByRole("dialog")
  const settings = drawer.getByRole("button", { name: "設定", exact: true })
  await trigger.click()
  await expect(drawer.getByRole("button", { expanded: true })).toHaveCount(4)
  await expect(settings).toBeVisible()
  await expect(settings).not.toBeInViewport()
  const navigation = drawer.getByRole("navigation")
  if (isMobile) {
    await settings.scrollIntoViewIfNeeded()
    expect(await navigation.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  } else {
    await navigation.hover()
    await page.mouse.wheel(0, 1200)
  }
  await expect(settings).toBeInViewport()
  await drawer.getByRole("button", { name: "關閉選單" }).click()
  await expect(drawer).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(page).toHaveURL(/\/dashboard$/)

  await trigger.click()
  await settings.click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(drawer).toHaveCount(0)
})

test("English mobile header fits when PWA install is available", async ({ page, request }) => {
  const suffix = unique()
  const username = `pwa_nav_${suffix}`
  const password = "secret1234"
  const registration = await request.post("/api/auth/register", {
    data: { email: `${username}@example.com`, username, password },
  })
  await expect(registration).toBeOK()

  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: "登入", exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)

  await page.getByRole("button", { name: "使用者選單" }).click()
  await page.getByRole("menuitem", { name: "語言" }).hover()
  await page.getByRole("menuitemradio", { name: "English" }).click()
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible()

  await page.getByRole("button", { name: "User menu" }).click()
  await page.getByRole("menuitem", { name: "Theme" }).hover()
  await page.getByRole("menuitemradio", { name: "Dark" }).click()
  await expect(page.locator("html")).toHaveClass(/dark/)

  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto("/items")
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true })
    Object.assign(event, { prompt: async () => {}, userChoice: Promise.resolve({ outcome: "dismissed" }) })
    window.dispatchEvent(event)
  })
  const install = page.getByRole("button", { name: "Install to home screen" })
  await expect(install).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  const box = await install.boundingBox()
  expect(box?.width).toBeGreaterThanOrEqual(44)
  expect(box?.height).toBeGreaterThanOrEqual(44)
})

test("settings 索引頁與子路由可達性抽查", async ({ page, request }) => {
  const suffix = unique()
  const username = `setnav_${suffix}`
  const email = `setnav_${suffix}@example.com`
  const password = "secret1234"

  await request.post("/api/auth/register", { data: { email, username, password } })
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")

  // 桌面：/settings 直接落在個人資料，分頁清單固定在旁邊（新註冊一律非 admin，沒有家庭成員群組）
  await page.goto("/settings")
  await page.waitForURL("**/settings/profile")
  const settingsNav = page.getByRole("navigation", { name: "設定" })
  await expect(settingsNav.getByText("帳號", { exact: true })).toBeVisible()
  await expect(settingsNav.getByText("通知", { exact: true })).toBeVisible()
  await expect(settingsNav.getByText("資料", { exact: true })).toBeVisible()
  await expect(settingsNav.getByText("家庭成員", { exact: true })).toHaveCount(0)

  // 子路由 1：個人資料
  await expect(page.getByRole("heading", { name: "個人資料" })).toBeVisible()

  // 子路由 2：通知管道
  await settingsNav.getByRole("link", { name: "通知管道" }).click()
  await page.waitForURL("**/settings/channels")
  await expect(page.getByRole("heading", { name: "通知管道" })).toBeVisible()

  // 子路由 3：taxonomy（既有頁面經分頁清單可達）
  await settingsNav.getByRole("link", { name: "分類與標籤" }).click()
  await page.waitForURL("**/settings/taxonomy")
  await expect(page.getByRole("heading", { name: "分類與標籤" })).toBeVisible()
})
