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

  const item = page.getByLabel("物品", { exact: true })
  const actual = page.getByLabel("實際數量")
  const record = page.getByRole("button", { name: "記錄數量" })
  await item.selectOption(emptyItemId)
  await actual.fill("0")
  await record.click()
  await expect(page.getByText("Aisle item 001", { exact: true })).toBeVisible()

  for (let targetPage = 2; targetPage <= 5; targetPage++) {
    await page.getByRole("button", { name: "下一頁", exact: true }).click()
    await expect(page.getByText(`第 ${targetPage} 頁，共 5 頁`, { exact: true })).toBeVisible()
  }
  await item.selectOption(itemId)
  await actual.fill("8")
  await record.click()
  await expect(page.getByText("已記錄，可繼續下一件", { exact: true })).toBeAttached()
  await expect(page.getByText("Zebra tea", { exact: true })).toBeVisible()

  const restocked = await request.patch(`/api/items/${itemId}`, {
    headers,
    data: { quantity: 15 },
  })
  await expect(restocked).toBeOK()

  await page.getByRole("button", { name: "完成盤點", exact: true }).click()
  const confirmation = page.getByRole("alertdialog")
  await expect(confirmation.getByText("符合 0 · 短少 2 · 超收 0 · 總差異 -3")).toBeVisible()
  await confirmation.getByRole("button", { name: "仍要完成" }).click()
  await expect(page.getByRole("button", { name: /層架盤點.*已完成/ })).toBeVisible()

  const finalItem = await request.get(`/api/items/${itemId}`, { headers })
  await expect(finalItem).toBeOK()
  expect(await finalItem.json()).toMatchObject({ quantity: 13 })
  const finalEmptyItem = await request.get(`/api/items/${emptyItemId}`, { headers })
  await expect(finalEmptyItem).toBeOK()
  expect(await finalEmptyItem.json()).toMatchObject({ quantity: 0 })
})
