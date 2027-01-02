import fs from "node:fs/promises"

import { expect, test } from "@playwright/test"

const PASSWORD = "secret1234"

/**
 * CSV 匯入：選檔後只預覽，確認才寫入；重新匯入自己的匯出檔不會產生重複物品。
 * 第二輪實測時，選檔會直接匯入，47 件物品因此重複。
 */
test("CSV 匯入：匯出檔匯回不重複，取消不寫入，確認後只新增新的", async ({ page, request }) => {
  const username = `csv_${Date.now()}`
  const registered = await request.post("/api/auth/register", {
    data: { email: `${username}@t.io`, username, password: PASSWORD },
  })
  expect(registered.status()).toBe(201)
  const login = await request.post("/api/auth/login", { data: { username, password: PASSWORD } })
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` }
  for (const name of ["鮮奶", "醬油"]) {
    expect((await request.post("/api/items", { headers, data: { name } })).status()).toBe(201)
  }
  const names = async () => {
    const body = await (await request.get("/api/items", { headers })).json()
    return (body.items as { name: string }[]).map((item) => item.name).sort()
  }
  const before = await names()

  await page.goto("/login")
  await page.getByLabel("使用者名稱").fill(username)
  await page.getByLabel("密碼").fill(PASSWORD)
  await page.getByRole("button", { name: /登入/ }).click()
  await page.waitForURL("**/dashboard")
  await page.goto("/settings/data")

  const downloading = page.waitForEvent("download")
  await page.getByRole("button", { name: "匯出CSV" }).click()
  const exported = await fs.readFile((await (await downloading).path())!, "utf8")
  const choose = (csv: string) =>
    page.locator('input[type="file"][accept*="csv"]').setInputFiles({
      name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8"),
    })
  const preview = page.getByRole("region", { name: /匯入前確認/ })

  // 1. 原封不動匯回：沒有可以新增的物品，也沒有匯入按鈕
  await choose(exported)
  await expect(preview.getByText("沒有可以新增的物品。")).toBeVisible()
  await expect(preview.getByText(/^略過2列/)).toBeVisible()
  await expect(preview.getByText(/鮮奶（已經有了）/)).toBeVisible()
  await expect(preview.getByRole("button", { name: /^匯入/ })).toHaveCount(0)
  await preview.getByRole("button", { name: "關閉" }).click()
  await expect(preview).toBeHidden()
  expect(await names()).toEqual(before)

  // 2. 加一列沒有編號的新物品：預覽與取消都不寫入
  const [header = ""] = exported.replace(/^\uFEFF/, "").split(/\r?\n/)
  const row = header.split(",").map((column) => (column.trim() === "名稱" ? "洗衣精" : "")).join(",")
  expect(row).toContain("洗衣精")
  const extended = `${exported.trimEnd()}\r\n${row}\r\n`
  await choose(extended)
  await expect(preview.getByText("會新增1件物品。")).toBeVisible()
  await preview.getByRole("button", { name: "取消" }).click()
  await expect(preview).toBeHidden()
  expect(await names()).toEqual(before)

  // 3. 確認後只新增那一件；再匯入一次同樣的舊物品仍然不重複
  await choose(extended)
  await preview.getByRole("button", { name: "匯入1件物品" }).click()
  await expect(page.getByText("共3列：新增1件，略過2列，0列有錯。")).toBeVisible()
  expect(await names()).toEqual([...before, "洗衣精"].sort())
})
