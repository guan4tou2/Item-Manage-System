import { expect, test } from '@playwright/test'

test('the home page records a usual use with one press and can undo it', async ({ page, request }, info) => {
  const username = `freq_${crypto.randomUUID().slice(0, 8)}`
  const signup = await request.post('/api/auth/register', {
    data: { username, password: 'secret1234', email: `${username}@t.io` },
  })
  expect(signup.ok(), await signup.text()).toBeTruthy()
  const headers = { Authorization: 'Bearer ' + (await signup.json()).access_token }
  const post = async (path: string, data: object) => {
    const response = await request.post(path, { headers, data })
    expect(response.ok(), await response.text()).toBeTruthy()
    return response.json()
  }
  const place = await post('/api/locations', { name: '廚房流理台下方第二層抽屜' })
  const seed = async (name: string, unit: string, quantity: number, amount: number) => {
    const { id } = await post('/api/items', { name, unit, quantity, location_id: place.id })
    for (let i = 0; i < 3; i++)
      await post(`/api/inventory/items/${id}/adjust`, { request_id: crypto.randomUUID(), reason: 'use', amount })
    return id as string
  }
  const coffee = await seed('濾掛咖啡', '包', 10, 2)
  await seed('家庭號超長名稱的環保無香精洗碗精補充包', '毫升', 100000, 1500)
  const left = async () => (await (await request.get(`/api/items/${coffee}`, { headers })).json()).quantity

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill('secret1234')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL('**/dashboard')

  const card = page.getByTestId('frequent-use-card')
  await expect(card.getByText(/剩4包/)).toBeVisible()
  await card.getByRole('button', { name: '用2包：濾掛咖啡' }).click()
  await expect(card.getByText(/剩2包/)).toBeVisible()
  expect(await left()).toBe(2)
  await page.screenshot({ path: info.outputPath('phone.png') })
  await page.getByRole('button', { name: '復原', exact: true }).click()
  await expect(card.getByText(/剩4包/)).toBeVisible()
  expect(await left()).toBe(4)

  // 用到沒有時按鈕消失，不會扣成負的
  for (const rest of [2, 0]) {
    await card.getByRole('button', { name: '用2包：濾掛咖啡' }).click()
    await expect.poll(left).toBe(rest)
    await expect(card.getByText(rest ? /剩2包/ : /沒有庫存/)).toBeVisible()
  }
  await expect(card.getByRole('button', { name: /濾掛咖啡/ })).toHaveCount(0)

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await card.scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`w${width}.png`) })
  }

  // 沒有連線時說明原因，數量不變
  await page.route('**/adjust', (route) => route.abort())
  await card.getByRole('button', { name: /^用1,500 ?毫升/ }).click()
  await expect(card.getByRole('alert')).toBeVisible()
})
