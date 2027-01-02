import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const PASSWORD = 'secret1234'

async function signedIn(page: Page, request: APIRequestContext) {
  const username = `small_${crypto.randomUUID().slice(0, 8)}`
  const signup = await request.post('/api/auth/register', {
    data: { username, password: PASSWORD, email: `${username}@t.io` },
  })
  expect(signup.ok(), await signup.text()).toBeTruthy()
  const headers = { Authorization: 'Bearer ' + (await signup.json()).access_token }
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(PASSWORD)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL('**/dashboard')
  return async (data: object) => {
    const response = await request.post('/api/items', { headers, data })
    expect(response.ok(), await response.text()).toBeTruthy()
    return (await response.json()).id as string
  }
}

/** toast 動畫停下來後，和「儲存物品」沒有任何重疊。 */
async function expectToastClearOfSave(page: Page) {
  const gap = () => page.evaluate(() => {
    const save = [...document.querySelectorAll('button')].find((node) => node.textContent === '儲存物品')
    const toasts = [...document.querySelectorAll('[data-sonner-toast]')]
    if (!save || toasts.length === 0) return null
    const a = save.getBoundingClientRect()
    return toasts.every((toast) => {
      const b = toast.getBoundingClientRect()
      return b.bottom <= a.top || b.top >= a.bottom || b.right <= a.left || b.left >= a.right
    })
  })
  await expect.poll(gap, { intervals: [200, 200, 400] }).toBe(true)
  await page.waitForTimeout(500)
  expect(await gap()).toBe(true)
}

for (const [width, height] of [[390, 844], [768, 1024], [1280, 720], [1280, 1600]] as const) {
  test(`the saved message never covers the save button at ${width}x${height}`, async ({ page, request }) => {
    await page.setViewportSize({ width, height })
    await signedIn(page, request)
    await page.goto('/items/new')
    await page.getByRole('checkbox', { name: /連續新增/ }).check()
    for (const name of ['登山杖', '睡袋']) {
      await page.getByLabel('名稱', { exact: true }).fill(name)
      await page.getByRole('button', { name: '儲存物品' }).click()
      await expect(page.getByText(`已新增「${name}」`)).toBeVisible()
      await expectToastClearOfSave(page)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await expectToastClearOfSave(page)
    }
  })
}

test('adding an item says when one with the same name is already at home', async ({ page, request }) => {
  const add = await signedIn(page, request)
  const id = await add({ name: '牛奶', quantity: 3, unit: '瓶' })
  await page.goto('/items/new')
  await page.getByLabel('名稱', { exact: true }).fill('牛奶糖')
  await page.waitForTimeout(800)
  await expect(page.getByTestId('same-name-hint')).toBeHidden()
  await page.getByLabel('名稱', { exact: true }).fill('牛奶')
  await expect(page.getByText('家裡已經有「牛奶」，現有3 瓶。')).toBeVisible()
  await expect(page.getByRole('link', { name: '查看現有的物品' })).toHaveAttribute('href', `/items/${id}`)
  await page.getByRole('button', { name: '儲存物品' }).click()
  await page.waitForURL(/\/items\/[0-9a-f-]{36}$/)
})

test('the scan page restocks whole packs', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const add = await signedIn(page, request)
  const id = await add({ name: '氣泡水', quantity: 5, unit: '罐', pack_size: 6 })
  await page.goto('/scan')
  await page.locator('#scan-manual-input').fill(id)
  await page.locator('#scan-manual-input').press('Enter')
  await page.getByRole('checkbox', { name: '以包計算（每包6）' }).check()
  await page.getByLabel('數量', { exact: true }).fill('2')
  await page.getByRole('button', { name: '補貨', exact: true }).click()
  await expect(page.getByTestId('scan-item-result').getByText('已補貨12，現有17 罐')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
