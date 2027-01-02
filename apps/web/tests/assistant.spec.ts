import { expect, test } from "@playwright/test"

import zh from "../messages/zh-TW.json"

const t = zh.settings.assistant

/** 家人連接 AI 助理 → 助理查詢並記錄 → 網站看得到 → 中斷後立刻失效。助理那一端用 MCP 請求模擬。 */
test("connects an assistant, lets it look up and record, then disconnects it", async ({ page, request }) => {
  const name = `ai_${Date.now().toString(36)}`
  const registered = await request.post("/api/auth/register", {
    data: { email: `${name}@t.io`, username: name, password: "secret1234" },
  })
  expect(registered.status()).toBe(201)
  const session = { Authorization: `Bearer ${(await registered.json()).access_token}` }
  const item = await (await request.post("/api/items", {
    headers: session, data: { name: "牛奶", quantity: 3, unit: "瓶" },
  })).json()

  await page.goto("/login")
  await page.fill("#username", name)
  await page.fill("#password", "secret1234")
  await page.click('button[type="submit"]')
  await page.waitForURL("**/dashboard")

  await page.goto("/settings/assistant")
  await expect(page.getByText(t.privacy)).toBeVisible()
  await page.getByRole("radio", { name: t.access.write }).click()
  await page.getByRole("button", { name: t.create, exact: true }).click()
  const password = await page.getByLabel(t.setup.token, { exact: true }).inputValue()
  const prompt = await page.getByLabel(t.setup.prompt, { exact: true }).inputValue()
  expect(password).toMatch(/^Bearer ims_ai_/)
  expect(prompt).toContain("/api/assistant/mcp")
  expect(prompt).not.toContain("ims_ai_")

  const ask = (tool: string, args: object) => request.post("/api/assistant/mcp", {
    headers: { Authorization: password, Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } },
  })
  const found = (await (await ask("search_items", { keyword: "牛奶" })).json()).result.structuredContent
  expect(found.items[0]).toMatchObject({ id: item.id, quantity: 3 })
  const used = (await (await ask("record_use", { item_id: item.id })).json()).result.structuredContent
  expect(used).toMatchObject({ change: -1, quantity: 2 })
  expect((await request.get("/api/items", { headers: { Authorization: password } })).status()).toBe(401)

  await page.getByRole("button", { name: t.setup.done }).click()
  await page.reload()
  await expect(page.getByLabel(t.setup.token, { exact: true })).toHaveCount(0)
  await page.getByRole("button", { name: t.removeLabel.replace("{name}", "Muse") }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: t.removeConfirm }).click()
  await expect(page.getByText(t.empty)).toBeVisible()
  expect((await ask("search_items", {})).status()).toBe(401)
})
