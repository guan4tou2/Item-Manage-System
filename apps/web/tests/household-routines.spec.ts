import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

async function household(page: Page, request: APIRequestContext) {
  const username = 'house_' + randomUUID().slice(0, 10)
  const password = randomUUID()
  const signup = await request.post('/api/auth/register', {
    data: { username, password, email: username + '@example.com' },
  })
  await expect(signup).toBeOK()
  const headers = { Authorization: 'Bearer ' + (await signup.json()).access_token }
  const post = async (path: string, data: object) => {
    const response = await request.post('/api/' + path, { headers, data })
    await expect(response).toBeOK()
    return response.json()
  }
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(password)
  await page.getByRole('button', { name: '登入' }).click()
  await page.waitForURL('**/dashboard')
  return { post, headers }
}

test('search shows alias, location and net availability and prevents using reserved stock', async ({
  page,
  request,
}) => {
  const { post } = await household(page, request)
  const loc = await post('locations', { name: '露營櫃' })
  const { id } = await post('items', {
    name: '折疊椅',
    location_id: loc.id,
    quantity: 5,
    unit: '張',
  })
  await post('items/' + id + '/loans', { quantity: 2, borrower_label: '舅舅' })
  await post('handoff/items/' + id, {
    kind: 'reserve',
    quantity: 2,
    hours: 2,
    request_id: randomUUID(),
  })
  await post('consolidate/items/' + id + '/aliases', { name: '野餐椅' })
  await page.setViewportSize({ width: 390, height: 844 })
  // 登入時還沒有物品，首頁是首次使用的畫面；建立好資料後重新進入
  await page.goto('/dashboard')
  await page.getByRole('searchbox').fill('野餐椅')
  await expect(page.getByRole('link', { name: /折疊椅.*露營櫃.*可用1/ })).toBeVisible()
  await page.getByRole('button', { name: '快速記錄' }).click()
  await expect(page.getByText('共5 · 借出2 · 預留2')).toBeVisible()
  await page.getByLabel('數量', { exact: true }).fill('2')
  await expect(page.getByRole('button', { name: '確認操作 · 取用' })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('maintenance consumes a private linked part and schedules the next check', async ({
  page,
  request,
}) => {
  const { post, headers } = await household(page, request)
  const { id } = await post('items', { name: '清淨機' })
  const part = await post('items', { name: '除臭濾芯', quantity: 2 })
  const file = await request.put('/api/living/assets/' + id, {
    headers,
    data: { version: 0, data: { linked: [part.id] } },
  })
  await expect(file).toBeOK()
  await post('home/items/' + id, {
    kind: 'maintenance',
    due_on: new Date().toISOString().slice(0, 10),
    interval_days: 60,
  })
  await page.goto('/home')
  await page.getByText('完成並扣耗材', { exact: true }).click()
  await page.getByLabel('已關聯的耗材').selectOption(part.id)
  await page.getByRole('button', { name: /確認扣除/ }).click()
  await expect(page.getByText('已完成保養並扣除耗材。')).toBeVisible()
  expect((await (await request.get('/api/items/' + part.id, { headers })).json()).quantity).toBe(1)
  const records = await (await request.get('/api/home/records', { headers })).json()
  expect(records).toHaveLength(1)
  expect(records[0].interval_days).toBe(60)
})

test('a series of items has separate identities, filters survive navigation, and moving boxes get three steps each', async ({
  page,
  request,
}) => {
  await household(page, request)
  await page.goto('/items/new')
  await page.getByRole('checkbox', { name: /連續新增/ }).check()
  for (const name of ['登山杖', '睡袋']) {
    await page.getByLabel('名稱', { exact: true }).fill(name)
    await page.getByRole('button', { name: '儲存物品' }).click()
    await expect(page.getByText(`已新增「${name}」`)).toBeVisible()
  }
  await page.goto('/items?q=' + encodeURIComponent('登山杖'))
  await page.getByRole('button', { name: '在此分頁記住篩選' }).click()
  await page.goto('/dashboard')
  await page.goto('/items')
  await expect(page.getByRole('button', { name: '清除記住的篩選' })).toBeVisible()
  await expect(page.getByText('登山杖', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('睡袋', { exact: true })).toHaveCount(0)
  await page.goto('/home?tab=tools')
  await page.getByRole('button', { name: '搬家', exact: true }).click()
  await page.getByLabel('箱數').fill('2')
  await page.getByLabel('箱號前綴').fill('廚房')
  await page.getByRole('button', { name: '建立清單', exact: true }).click()
  await expect(
    page.getByRole('checkbox', { name: '廚房-02 · 新家已歸位', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /^廚房-0[12] ·/ })).toHaveCount(6)
})

test('account switch warns about unsent stocktake and can be cancelled', async ({
  page,
  request,
  context,
}) => {
  const { post } = await household(page, request)
  await post('items', { name: '備用毛巾', quantity: 4 })
  await page.goto('/stocktakes')
  await page.getByLabel('盤點名稱').fill('換季')
  await page.getByRole('button', { name: '開始盤點', exact: true }).click()
  await page.getByRole('button', { name: '準備離線盤點' }).click()
  await expect(page.getByText('已準備1件物品供離線盤點。')).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText('離線中', { exact: false })).toBeVisible()
  const row = page.getByTestId('stocktake-row').filter({ hasText: '備用毛巾' })
  await row.getByLabel(/的實際數量$/).fill('2')
  await row.getByRole('button', { name: /^記錄/ }).click()
  await expect(page.getByText('待同步', { exact: false })).toBeVisible()
  await context.setOffline(false)
  await page.goto('/home?tab=settings')
  await page.getByRole('button', { name: '切換使用者' }).click()
  const prompt = page.getByRole('alertdialog')
  await expect(prompt).toContainText('1筆')
  await prompt.getByRole('button', { name: '取消' }).click()
  await expect(prompt).toHaveCount(0)
  await expect(page).toHaveURL(/home\?tab=settings/)
  // 取消切換後，還沒送出的盤點記錄仍在那一場盤點裡
  await page.goto('/stocktakes')
  await page.getByRole('link', { name: /^換季/ }).click()
  await expect(page.getByRole('button', { name: '同步待送記錄 (1)' })).toBeVisible()
})
