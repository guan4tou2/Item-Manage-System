import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()
const PASSWORD = "secret1234"

type ApiCtx = import("@playwright/test").APIRequestContext
type UiPage = import("@playwright/test").Page

/** 1×1 PNG（stub 模式不解析圖片內容，任意可讀圖片皆可）。 */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
)

async function register(request: ApiCtx, username: string) {
  const res = await request.post("/api/auth/register", {
    data: { email: `${username}@t.io`, username, password: PASSWORD },
  })
  expect(res.status()).toBe(201)
}

async function loginUi(page: UiPage, username: string) {
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(PASSWORD)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
}

async function apiToken(request: ApiCtx, username: string) {
  const res = await request.post("/api/auth/login", {
    data: { username, password: PASSWORD },
  })
  return (await res.json()).access_token as string
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

/** 註冊＋登入（UI）＋回傳 API token（每次測試自成一戶，資料隔離）。 */
async function signIn(request: ApiCtx, page: UiPage) {
  const username = `stub_${unique()}`
  await register(request, username)
  const token = await apiToken(request, username)
  await loginUi(page, username)
  return { username, token }
}

/** 讀取 AI 模式；非 stub 模式 → 略過本情境（避免誤在 live stack 上假失敗）。 */
async function requireStubMode(request: ApiCtx, token: string) {
  const res = await request.get("/api/ai/status", { headers: auth(token) })
  expect(res.status()).toBe(200)
  const body = (await res.json()) as { mode: string; enabled: boolean }
  test.skip(body.mode !== "stub", "需要 AI_MODE=stub（AI 成功路徑情境）")
}

async function optIn(request: ApiCtx, token: string) {
  const res = await request.put("/api/users/me/preferences", {
    headers: auth(token),
    data: { ai_data_sharing_enabled: true },
  })
  expect(res.status()).toBe(200)
}

/** 種子：位置「廚房」＋物品「感冒藥」＋3 天內到期的批次。 */
async function seedExpiringItem(request: ApiCtx, token: string) {
  const location = await request.post("/api/locations", {
    headers: auth(token),
    data: { name: "廚房" },
  })
  expect(location.status()).toBe(201)
  const locationId = (await location.json()).id as number

  const item = await request.post("/api/items", {
    headers: auth(token),
    data: { name: "感冒藥", "quantity": 2, location_id: locationId },
  })
  expect(item.status()).toBe(201)
  const itemId = (await item.json()).id as string

  const expiry = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const batch = await request.post(`/api/items/${itemId}/batches`, {
    headers: auth(token),
    data: { quantity: 2, expiry_date: expiry },
  })
  expect(batch.status()).toBe(201)

  return { locationId, itemId }
}

const cards = (page: UiPage) => page.locator('[data-testid^="draft-card-"]')

test("收據成功路徑：抽取品項 → 對帳相符 → 接受入庫", async ({ page, request }) => {
  const { token } = await signIn(request, page)
  await requireStubMode(request, token)

  await page.goto("/items/drafts")
  await page.getByRole("tab", { name: "收據" }).click()
  await page.locator('input[type="file"]').setInputFiles([
    { name: "receipt.png", mimeType: "image/png", buffer: PNG },
  ])

  // 群組標頭：商家／頁數／品項數／對帳相符
  const header = page.getByTestId("receipt-group-header")
  await expect(header).toBeVisible()
  await expect(header).toContainText("測試商店")
  await expect(header).toContainText("1頁")
  await expect(header).toContainText("2個品項")
  await expect(header).toContainText("與收據總額相符")
  // Phase 38：算術拆解（品項合計 140 − 折扣 10 + 稅 5 + 運費 0 = 應付 135）
  await expect(header).toContainText("算術：品項合計NT$140 − 折扣NT$10 + 稅NT$5 + 運費NT$0 = 應付NT$135")

  // 每個品項一列 ready 草稿，且帶入名稱／數量／成本
  await expect(cards(page)).toHaveCount(2)
  const first = cards(page).first()
  await expect(first.getByTestId("draft-status")).toContainText("辨識完成")
  await expect(first.getByLabel("名稱")).toHaveValue("測試品項甲")
  await expect(first.getByPlaceholder("0.00")).toHaveValue("50.00")

  // 接受 → 入庫
  await first.getByRole("button", { name: "接受" }).click()
  await expect(page.getByText("已接受「測試品項甲」")).toBeVisible()

  await page.goto("/items")
  await expect(page.getByRole("link", { name: "測試品項甲" })).toBeVisible()
})

test("AI搜尋成功路徑：顯示「理解為」chip 與結果", async ({ page, request }) => {
  const { token } = await signIn(request, page)
  await requireStubMode(request, token)
  await optIn(request, token)
  await seedExpiringItem(request, token)

  await page.goto("/items")
  await page.getByRole("button", { name: "AI搜尋" }).click()
  await page.getByLabel("用一句話描述你要找的東西").fill("廚房裡快過期的感冒藥")
  await page.getByRole("button", { name: "搜尋", exact: true }).click()

  // 理解為 chip：位置／到期／關鍵字
  const chips = page.getByTestId("ai-search-chips")
  await expect(chips).toBeVisible()
  await expect(chips).toContainText("位置：廚房")
  await expect(chips).toContainText("到期：7天內")
  await expect(chips).toContainText("關鍵字：感冒藥")

  // 結果與筆數
  await expect(page.getByText("1筆結果")).toBeVisible()
  await expect(page.getByRole("link", { name: "感冒藥" })).toBeVisible()

  // 非 fallback（stub 模式 AI 可用）
  await expect(page.getByText("AI未設定；已改用關鍵字搜尋")).toHaveCount(0)
})

test("物品問答成功路徑：回答附引用連結", async ({ page, request }) => {
  const { token } = await signIn(request, page)
  await requireStubMode(request, token)
  await optIn(request, token)
  const { itemId } = await seedExpiringItem(request, token)

  await page.goto("/items")
  await page.getByRole("button", { name: "AI搜尋" }).click()
  await page.getByLabel("用一句話描述你要找的東西").fill("廚房裡快過期的感冒藥")
  await page.getByRole("button", { name: "搜尋", exact: true }).click()
  await expect(page.getByTestId("ai-ask-panel")).toBeVisible()

  await page.getByLabel("對這些物品提問").fill("還有多少？")
  await page.getByRole("button", { name: "提問" }).click()

  const panel = page.getByTestId("ai-ask-panel")
  await expect(panel).toContainText("依系統資料")
  const citation = panel.getByRole("link", { name: "感冒藥" })
  await expect(citation).toBeVisible()
  await expect(citation).toHaveAttribute("href", `/items/${itemId}`)
  await expect(panel).toContainText("回答以系統資料為限")
})

test("批次入庫成功路徑：辨識完成 → 接受入庫", async ({ page, request }) => {
  const { token } = await signIn(request, page)
  await requireStubMode(request, token)

  await page.goto("/items/drafts")
  await page.locator('input[type="file"]').setInputFiles([
    { name: "photo.png", mimeType: "image/png", buffer: PNG },
  ])

  const card = cards(page).first()
  await expect(card).toHaveCount(1)
  await expect(card.getByTestId("draft-status")).toContainText("辨識完成", {
    timeout: 15_000,
  })
  await expect(card.getByLabel("名稱")).toHaveValue("測試物品")
  await expect(card.getByLabel("到期日")).toHaveValue("2035-12-31")
  await expect(card.getByText("由照片讀到，請對照包裝確認。")).toBeVisible()

  await card.getByRole("button", { name: "接受" }).click()
  await expect(page.getByText("已接受「測試物品」")).toBeVisible()

  await page.goto("/items")
  await expect(page.getByRole("link", { name: "測試物品" })).toBeVisible()
})

test("收據人工核對：標記 → 整張收據 → 入庫去向 → 取消核對", async ({ page, request }) => {
  const { token } = await signIn(request, page)
  await requireStubMode(request, token)
  await page.goto("/items/drafts")
  await page.getByRole("tab", { name: "收據" }).click()
  await page.locator('input[type="file"]').setInputFiles([
    { name: "receipt.png", mimeType: "image/png", buffer: PNG },
  ])
  const header = page.getByTestId("receipt-group-header")
  await expect(header).toContainText("與收據總額相符")
  await header.getByRole("button", { name: "標記為已核對" }).click()
  await page.getByLabel("備註（選填）").fill("已依紙本確認")
  const marked = page.waitForResponse((response) => response.url().endsWith("/review") && response.request().method() === "PUT")
  await page.getByRole("button", { name: "確認核對" }).click()
  expect((await marked).status()).toBe(200)
  await expect(header).toContainText("已人工核對")
  await expect(header).toContainText("已依紙本確認")
  await expect(header).not.toContainText("算術：")
  await expect(header).not.toContainText("與收據總額相符")

  await header.getByRole("link", { name: "查看整張收據" }).click()
  await expect(page.getByRole("heading", { name: "整張收據", exact: true })).toBeVisible()
  const receiptUrl = page.url()
  await expect(page.getByRole("table")).toContainText("測試品項甲")
  await expect(page.getByRole("table")).toContainText("測試品項乙")
  await expect(page.getByText("共1頁，僅保留第一頁")).toBeVisible()
  await page.getByRole("link", { name: "用照片或收據新增" }).click()
  const first = cards(page).first()
  await first.getByRole("button", { name: "接受", exact: true }).click()
  await expect(page.getByText("已接受「測試品項甲」")).toBeVisible()
  await page.goto(receiptUrl)
  const row = page.getByRole("row").filter({ hasText: "測試品項甲" })
  await expect(row).toContainText("已入庫")
  const itemLink = row.getByRole("link", { name: "測試品項甲" })
  await expect(itemLink).toHaveAttribute("href", /\/items\/[0-9a-f-]+$/)
  await itemLink.click()
  await expect(page.getByRole("heading", { name: "測試品項甲", exact: true })).toBeVisible()
  await page.goto(receiptUrl)

  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByRole("list").getByText("已入庫")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const cancelled = page.waitForResponse((response) => response.url().endsWith("/review") && response.request().method() === "DELETE")
  await page.getByRole("button", { name: "取消核對" }).click()
  expect((await cancelled).status()).toBe(204)
  await expect(page.getByTestId("receipt-group-header")).not.toContainText("已人工核對")
  await expect(page.getByRole("button", { name: "標記為已核對" })).toBeVisible()
  await expect(page.getByTestId("receipt-group-header")).toContainText("與收據總額相符")
})

test("拍照建立房間：辨識、補標一個位置、建立後照片上看得到框", async ({ page, request }) => {
  const { token } = await signIn(request, page)
  await requireStubMode(request, token)
  await page.goto("/locations")
  await page.getByRole("link", { name: "拍照建立房間" }).click()
  await expect(page.getByRole("heading", { name: "拍照建立房間" })).toBeVisible()

  // 用看得到大小的圖：1×1 的圖沒有地方可以拖曳
  const photo = await page.evaluate(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 800
    canvas.height = 600
    canvas.getContext("2d")!.fillRect(0, 0, 800, 600)
    return canvas.toDataURL("image/png").split(",")[1]!
  })
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "拍照或選照片" }).click()
  await (await chooser).setFiles({ name: "room.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") })

  await expect(page.getByLabel("房間名稱")).toHaveValue("測試房間")
  await expect(page.getByLabel("第3個位置的名稱")).toHaveValue("上層層板")
  await expect(page.getByRole("button", { name: "1，左側櫃子" })).toBeVisible()

  // 第三個沒有框：自己在照片上拖曳
  await page.getByRole("button", { name: "在照片上標示上層層板" }).click()
  const box = (await page.getByTestId("room-photo-canvas").boundingBox())!
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.05)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.25, { steps: 4 })
  await page.mouse.up()
  await expect(page.getByRole("button", { name: "完成標示" })).toHaveCount(0)
  await page.getByLabel("第2個位置的名稱").fill("工具抽屜")
  await page.getByRole("button", { name: "建立房間" }).click()

  await page.waitForURL(/\/locations\/\d+\/plan$/)
  for (const name of ["左側櫃子", "工具抽屜", "上層層板"]) {
    await expect(page.getByTestId("floor-plan-canvas").getByRole("link", { name: `${name}，0件物品` })).toBeVisible()
  }
  const [room] = await (await request.get("/api/locations/tree", { headers: auth(token) })).json()
  expect(room.children).toHaveLength(3)
  const shelf = room.children.find((child: { name: string }) => child.name === "上層層板")
  expect(shelf.plan_region.x).toBeCloseTo(0.5, 1)
  expect(shelf.plan_region.w).toBeCloseTo(0.4, 1)
})
