import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const PASSWORD = 'secret1234'

async function person(request: APIRequestContext, name: string) {
  const username = `${name}_${crypto.randomUUID().slice(0, 8)}`
  const data = { username, password: PASSWORD }
  expect((await request.post('/api/auth/register', { data: { ...data, email: `${username}@t.io` } })).ok()).toBeTruthy()
  const login = await request.post('/api/auth/login', { data })
  return { username, headers: { Authorization: 'Bearer ' + (await login.json()).access_token } }
}

async function signIn(page: Page, username: string) {
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(PASSWORD)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL('**/dashboard')
}

test('family members are told about shared items and can mute it for themselves', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mom = await person(request, 'mom')
  const grandma = await person(request, 'grandma')
  const post = async (path: string, data: object) => {
    const response = await request.post(path, { headers: mom.headers, data })
    expect(response.ok(), await response.text()).toBeTruthy()
    return (await response.json()).id as string
  }
  const group = await post('/api/groups', { name: '我們家' })
  await post(`/api/groups/${group}/members`, { username: grandma.username, role: 'viewer' })
  const rice = await post('/api/items', { name: '白米', quantity: 2, min_quantity: 1, household_id: group })
  const secret = await post('/api/items', { name: '生日禮物', quantity: 2, min_quantity: 1, household_id: null })
  const setQuantity = async (id: string, quantity: number) =>
    expect((await request.patch(`/api/items/${id}`, { headers: mom.headers, data: { quantity } })).ok()).toBeTruthy()
  await setQuantity(rice, 0)
  await setQuantity(secret, 0)
  await post(`/api/items/${await post('/api/items', { name: '雨傘' })}/loans`, { borrower_username: grandma.username })

  await signIn(page, grandma.username)
  await page.goto('/notifications')
  await expect(page.getByText('「白米」庫存不足')).toBeVisible()
  await expect(page.getByText(`${mom.username} 把「雨傘」借給你`)).toBeVisible()
  await expect(page.getByText('生日禮物')).toHaveCount(0)

  // 補貨之後，家人手上的通知也一起撤下
  await setQuantity(rice, 3)
  await page.reload()
  await expect(page.getByText(`${mom.username} 把「雨傘」借給你`)).toBeVisible()
  await expect(page.getByText('「白米」庫存不足')).toHaveCount(0)

  await page.goto('/settings/notifications')
  await expect(page.getByText('這裡的開關只影響你自己收到的通知')).toBeVisible()
  await expect(page.getByRole('switch', { name: '快用完：站內' })).toBeChecked()
  const mute = page.getByRole('switch', { name: '庫存不足：站內' })
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.ok())
  await mute.click()
  await saved
  await setQuantity(rice, 0)
  const count = async (headers: Record<string, string>) => {
    const { items } = await (await request.get('/api/notifications', { headers })).json()
    return items.filter((row: { title: string }) => row.title === '「白米」庫存不足').length
  }
  expect(await count(mom.headers)).toBe(1)
  expect(await count(grandma.headers)).toBe(0)
})

test('items that will run out soon are suggested for restocking', async ({ page, request }) => {
  const { username, headers } = await person(request, 'daily')
  const created = await request.post('/api/items', { headers, data: { name: '魚油', quantity: 1, unit: '瓶' } })
  const { id } = await created.json()
  const plan = { per_day: 2, dose_unit: '粒', unit_amount: 60, remaining: 10 }
  expect((await request.put(`/api/items/${id}/daily-use`, { headers, data: plan })).ok()).toBeTruthy()

  await signIn(page, username)
  await page.goto('/shopping')
  const row = page.getByRole('region', { name: '補貨建議' }).getByRole('listitem').filter({ hasText: '魚油' })
  await expect(row).toContainText('約剩5天的用量')
  await row.getByRole('button').click()
  await expect(row).toContainText('已在採買清單中')
})
