import { expect, test } from "@playwright/test"

const unique = () => Date.now().toString()
const PASSWORD = "secret1234"

type ApiCtx = import("@playwright/test").APIRequestContext
type UiPage = import("@playwright/test").Page

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

/** 1×1 PNG（辨識不需可讀內容：無 API key 時一律走失敗路徑）。 */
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

async function apiToken(request: ApiCtx, username: string) {
  const res = await request.post("/api/auth/login", {
    data: { username, password: PASSWORD },
  })
  return (await res.json()).access_token as string
}

async function loginUi(page: UiPage, username: string) {
  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(PASSWORD)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
}

/** 註冊＋登入（UI）＋回傳 API token（每次測試自成一戶，資料隔離）。 */
async function signIn(request: ApiCtx, page: UiPage) {
  const username = `aid_${unique()}`
  await register(request, username)
  const token = await apiToken(request, username)
  await loginUi(page, username)
  return token
}

/** 以 API 建立歷史：1 個分類（廚房用品）＋1 筆同名物品。 */
async function seedHistory(request: ApiCtx, token: string) {
  const category = await request.post("/api/categories", {
    headers: auth(token),
    data: { name: "廚房用品" },
  })
  expect(category.status()).toBe(201)
  const categoryId = (await category.json()).id as number

  const item = await request.post("/api/items", {
    headers: auth(token),
    data: { name: "咖啡濾杯", quantity: 1, category_id: categoryId },
  })
  expect(item.status()).toBe(201)
}

/** 進入佇列頁並以檔案選擇器上傳照片。 */
async function uploadPhotos(page: UiPage, names: string[]) {
  await page.goto("/items/drafts")
  await page
    .locator('input[type="file"]')
    .setInputFiles(names.map((name) => ({ name, mimeType: "image/png", buffer: PNG })))
}

const cards = (page: UiPage) => page.locator('[data-testid^="draft-card-"]')

/**
 * 讓「這個部署有沒有設定 AI」查不到（503）。
 *
 * 預設部署沒有 AI 金鑰時，AI 入口整個不顯示（RO-20），無金鑰的退回路徑只剩
 * 「查不到狀態 → 入口照常顯示 → 各功能自己回報錯誤」這個情況走得到。
 * 後端仍是真的沒有金鑰，只有狀態查詢被擋下。
 */
async function aiStatusUnknown(page: UiPage) {
  await page.route("**/api/ai/status", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "status unavailable" }),
    }),
  )
}

/** 以 API 建立草稿（另一個來源已經放進佇列的草稿，例如電子發票匯入）。 */
async function seedDraft(request: ApiCtx, token: string, name: string) {
  const image = await request.post("/api/images", {
    headers: auth(token),
    multipart: { file: { name, mimeType: "image/png", buffer: PNG } },
  })
  expect(image.status()).toBe(201)
  const created = await request.post("/api/ai/drafts", {
    headers: auth(token),
    data: { image_ids: [(await image.json()).id] },
  })
  expect(created.status()).toBe(201)
}

test("沒有設定 AI：不顯示照片與收據的入口，草稿頁只留一行說明，既有草稿仍可審核入庫", async ({
  page,
  request,
}) => {
  const token = await signIn(request, page)

  // 新增頁：查到「沒有設定」之後，標題旁沒有「用照片或收據新增」
  const newPageStatus = page.waitForResponse((response) => response.url().endsWith("/api/ai/status"))
  await page.goto("/items/new")
  expect((await (await newPageStatus).json()).enabled).toBe(false)
  await expect(page.getByRole("button", { name: "儲存物品" })).toBeVisible()
  await expect(page.getByRole("link", { name: "用照片或收據新增" })).toHaveCount(0)

  // 物品清單的「其他物品工具」選單也沒有這一項
  await page.goto("/items")
  await page.getByRole("button", { name: "其他物品工具" }).click()
  await expect(page.getByRole("menuitem", { name: "找出重複的物品" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "用照片或收據新增" })).toHaveCount(0)
  await page.keyboard.press("Escape")

  // 草稿頁：一行說明，沒有上傳區、模式切換與檔案選擇
  await page.goto("/items/drafts")
  await expect(page.getByRole("heading", { name: "用照片或收據新增" })).toBeVisible()
  await expect(page.getByText("這個部署沒有設定AI，無法辨識照片或收據。")).toBeVisible()
  await expect(page.getByTestId("draft-upload-zone")).toHaveCount(0)
  await expect(page.getByRole("tab", { name: "收據" })).toHaveCount(0)
  await expect(page.locator('input[type="file"]')).toHaveCount(0)
  await expect(cards(page)).toHaveCount(0)

  // 佇列裡已經有草稿時仍可審核：辨識失敗 → 手動填寫 → 接受入庫
  await seedDraft(request, token, "existing.png")
  await page.reload()
  await expect(cards(page)).toHaveCount(1)
  const card = cards(page).first()
  await expect(card.getByTestId("draft-status")).toContainText("辨識失敗", { timeout: 15_000 })
  await expect(card.getByRole("alert")).toContainText("AI未設定")
  await card.getByRole("button", { name: "手動填寫" }).click()
  await card.getByLabel("名稱").fill("手動入庫的濾紙")
  await card.getByRole("button", { name: "接受" }).click()
  await expect(page.getByText("已接受「手動入庫的濾紙」")).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await expect(page.getByText("這個部署沒有設定AI，無法辨識照片或收據。")).toBeVisible()

  await page.goto("/items")
  await expect(page.getByRole("link", { name: "手動入庫的濾紙" })).toBeVisible()
})

test("無 API key：上傳→失敗→依歷史建議→手動接受入庫", async ({ page, request }) => {
  await aiStatusUnknown(page)
  const token = await signIn(request, page)
  await seedHistory(request, token)

  // /items/new 入口卡 → 前往佇列
  await page.goto("/items/new")
  await expect(page.getByTestId("batch-entry-card")).toBeVisible()
  await page.getByTestId("batch-entry-card").click()
  await page.waitForURL("**/items/drafts")
  await expect(page.getByRole("heading", { name: "用照片或收據新增" })).toBeVisible()
  await expect(page.getByText("改為手動新增")).toBeVisible()

  // 上傳 2 張 → 兩張卡自動辨識 → 皆失敗（無 key）
  await page
    .locator('input[type="file"]')
    .setInputFiles(["p1.png", "p2.png"].map((name) => ({ name, mimeType: "image/png", buffer: PNG })))
  await expect(cards(page)).toHaveCount(2)
  await expect(cards(page).nth(0).getByTestId("draft-status")).toContainText("辨識失敗", {
    timeout: 15_000,
  })
  await expect(cards(page).nth(1).getByTestId("draft-status")).toContainText("辨識失敗", {
    timeout: 15_000,
  })
  await expect(cards(page).nth(0).getByRole("alert")).toContainText("AI未設定")

  // 縮圖須帶 Bearer（AuthImage）：naturalWidth > 0 證明不是破圖
  const thumb = cards(page).nth(0).locator("img")
  await expect(thumb).toBeVisible()
  expect(await thumb.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)

  // 第 1 張：展開手動填寫 → 命名 → 依歷史建議 → 套用分類 → 接受
  const first = cards(page).nth(0)
  await first.getByRole("button", { name: "手動填寫" }).click()
  await first.getByLabel("名稱").fill("咖啡濾杯")
  await first.getByRole("button", { name: "依歷史建議" }).click()

  await expect(first.getByTestId("draft-history-category-badge")).toContainText(
    "依歷史：廚房用品",
  )
  await expect(first.getByTestId("draft-category-select")).toContainText("廚房用品")
  await first.getByRole("button", { name: "接受" }).click()

  await expect(page.getByText("已接受「咖啡濾杯」")).toBeVisible()
  await expect(cards(page)).toHaveCount(1)

  // 入庫結果：/items 可見新物品（＋既有歷史種子共 2 筆同名），草稿不再出現在佇列
  await page.goto("/items")
  await expect(page.getByRole("link", { name: "咖啡濾杯" })).toHaveCount(2)
  await page.goto("/items/drafts")
  await expect(cards(page)).toHaveCount(1)
  await expect(page.getByText("咖啡濾杯")).toHaveCount(0)
})

test("批量丟棄：勾選後全部丟棄，回到空狀態引導", async ({ page, request }) => {
  await aiStatusUnknown(page)
  await signIn(request, page)
  await uploadPhotos(page, ["batch.png"])

  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page).first().getByTestId("draft-status")).toContainText("辨識失敗", {
    timeout: 15_000,
  })

  await page.getByRole("checkbox", { name: /選取草稿/ }).check()
  await expect(page.getByText("已選1筆")).toBeVisible()
  await page.getByRole("button", { name: "丟棄所選" }).click()

  await expect(page.getByText("已丟棄1筆草稿")).toBeVisible()
  await expect(page.getByText("還沒有草稿。")).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
})

test("入口卡徽章顯示待審核數量", async ({ page, request }) => {
  await aiStatusUnknown(page)
  await signIn(request, page)

  // 尚無草稿：無徽章
  await page.goto("/items/new")
  await expect(page.getByTestId("batch-entry-card")).toBeVisible()
  await expect(page.getByTestId("batch-entry-badge")).toHaveCount(0)

  // 建立 1 筆活動草稿（失敗仍在活動四態內）
  await uploadPhotos(page, ["badge.png"])
  await expect(cards(page).first().getByTestId("draft-status")).toContainText("辨識失敗", {
    timeout: 15_000,
  })

  await page.goto("/items/new")
  await expect(page.getByTestId("batch-entry-badge")).toContainText("1筆待審核")
})
