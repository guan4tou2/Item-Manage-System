import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"

test("records an item beyond the first 100 and preserves a restock when completing", async ({ page, request }) => {
  test.setTimeout(60_000)
  const username = `count_${randomUUID()}`
  const password = randomUUID()
  const registration = await request.post("/api/auth/register", {
    data: { email: `${username}@example.com`, username, password },
  })
  await expect(registration).toBeOK()
  const { access_token } = await registration.json()
  const headers = { Authorization: `Bearer ${access_token}` }

  const emptyItem = await request.post("/api/items", {
    headers,
    data: { name: "Aisle item 001", quantity: 1 },
  })
  await expect(emptyItem).toBeOK()
  const { id: emptyItemId } = await emptyItem.json()
  for (let index = 2; index <= 100; index++) {
    const filler = await request.post("/api/items", {
      headers,
      data: { name: `Aisle item ${index}`, quantity: 1 },
    })
    await expect(filler).toBeOK()
  }
  const created = await request.post("/api/items", {
    headers,
    data: { name: "Zebra tea", quantity: 10 },
  })
  await expect(created).toBeOK()
  const { id: itemId } = await created.json()

  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(password)
  await page.getByRole("button", { name: "登入", exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto("/stocktakes")
  await page.getByLabel("盤點名稱").fill("層架盤點")
  await page.getByRole("button", { name: "開始盤點", exact: true }).click()

  await expect(page).toHaveURL(/\/stocktakes\/[0-9a-f-]{36}$/)
  const row = (name: string) => page.getByTestId("stocktake-row").filter({ hasText: name })
  await row("Aisle item 001").getByLabel(/的實際數量$/).fill("0")
  await row("Aisle item 001").getByRole("button", { name: /^記錄/ }).click()
  await expect(row("Aisle item 001")).toHaveCount(0)

  // 排在第 100 件之後的物品不用翻頁：整份清單都在，搜尋就找得到
  await page.getByLabel("搜尋名稱或條碼").fill("Zebra tea")
  await row("Zebra tea").getByLabel(/的實際數量$/).fill("8")
  await row("Zebra tea").getByRole("button", { name: /^記錄/ }).click()
  await expect(page.getByText("已記錄，可繼續下一件", { exact: true })).toBeAttached()
  await expect(page.getByTestId("stocktake-progress")).toContainText("差異2")

  const restocked = await request.patch(`/api/items/${itemId}`, {
    headers,
    data: { quantity: 15 },
  })
  await expect(restocked).toBeOK()

  await page.getByRole("button", { name: "完成盤點", exact: true }).click()
  const confirmation = page.getByRole("alertdialog")
  await expect(confirmation.getByText("符合0 · 短少2 · 超收0 · 總差異-3")).toBeVisible()
  await confirmation.getByRole("button", { name: "仍要完成" }).click()
  await expect(page.getByText(/^已完成 ·/)).toBeVisible()
  await expect(page.getByRole("button", { name: "完成盤點", exact: true })).toHaveCount(0)

  const finalItem = await request.get(`/api/items/${itemId}`, { headers })
  await expect(finalItem).toBeOK()
  expect(await finalItem.json()).toMatchObject({ quantity: 13 })
  const finalEmptyItem = await request.get(`/api/items/${emptyItemId}`, { headers })
  await expect(finalEmptyItem).toBeOK()
  expect(await finalEmptyItem.json()).toMatchObject({ quantity: 0 })
})
