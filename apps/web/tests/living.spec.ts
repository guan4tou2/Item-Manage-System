import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test.beforeEach(async ({ page, request }) => {
  const username = 'living_' + crypto.randomUUID().slice(0, 8)
  const data = { username, password: 'secret1234' }
  const register = await request.post('/api/auth/register', {
    data: { ...data, email: username + '@t.io' },
  })
  expect(register.ok()).toBeTruthy()
  const login = await request.post('/api/auth/login', { data })
  const headers = { Authorization: 'Bearer ' + (await login.json()).access_token }
  const create = await request.post('/api/items', {
    headers,
    data: { name: '鮮奶', quantity: 3, unit: '瓶', pack_size: 2, barcode: '1234567890123' },
  })
  expect(create.ok()).toBeTruthy()
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(data.password)
  await page.getByRole('button', { name: '登入' }).click()
  await page.waitForURL('**/dashboard')
})

test('home command previews, undo restores, mobile scan applies a pack once', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.getByRole('searchbox').fill('鮮奶用了兩瓶')
  await button('快速記錄').click()
  await expect(page.getByText('3 → 1 瓶')).toBeVisible()
  await button('確認操作 · 取用').click()
  await expect(button('確認操作 · 取用')).toBeHidden()
  await page.goto('/home?tab=organize')
  await button('撤銷「鮮奶」的庫存異動').click()
  await expect(page.getByText('已撤銷庫存異動')).toBeVisible()
  await expect(page.getByText('目前沒有符合項目。')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  // 整包換算在快速記錄；掃描頁以基本單位記錄，留在原頁繼續掃
  await page.goto('/dashboard')
  await page.getByRole('searchbox').fill('鮮奶')
  await button('快速記錄').click()
  await button('補貨').click()
  await page.getByRole('checkbox', { name: /整包/ }).check()
  await expect(page.getByText('3 → 5 瓶')).toBeVisible()
  await button('確認操作 · 補貨').click()
  await expect(button('確認操作 · 補貨')).toBeHidden()

  await page.goto('/scan')
  const input = page.getByRole('textbox', { name: '輸入條碼、物品ID或關鍵字' })
  await input.fill('1234567890123')
  await input.press('Enter')
  const result = page.getByTestId('scan-item-result')
  await expect(result.getByRole('heading', { name: '鮮奶' })).toBeVisible()
  // 整包只入庫一次：3 + 2 = 5
  await expect(result.getByText('5瓶', { exact: true })).toBeVisible()
  await result.getByLabel('數量').fill('2')
  await result.getByRole('button', { name: '補貨' }).click()
  await expect(result.getByRole('status')).toHaveText('已補貨2，現有7 瓶')
  await button('復原').click()
  await expect(result.getByRole('status')).toHaveText('已復原，現有5 瓶')
  await expect(page).toHaveURL(/\/scan$/)
})

test('asset PDF survives reload and loan can be partially returned', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.getByRole('searchbox').fill('鮮奶')
  await button('快速記錄').click()
  await page.getByRole('link', { name: '鮮奶 3瓶' }).click()
  await page.getByText('家電與資產', { exact: true }).click()
  await page.getByLabel('序號', { exact: true }).fill('ABC-01')
  const pdf = await page.pdf()
  await page
    .locator('details')
    .filter({ hasText: '家電與資產' })
    .locator('input[type=file]')
    .setInputFiles({ name: 'receipt.pdf', mimeType: 'application/pdf', buffer: pdf })
  const document = page.getByRole('button', { name: /receipt\.pdf/ })
  await expect(document).toBeVisible()
  await button('儲存').click()
  await expect(page.getByText('已儲存', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByText('家電與資產', { exact: true }).click()
  await expect(page.getByLabel('序號', { exact: true })).toHaveValue('ABC-01')
  const download = page.waitForEvent('download')
  await document.click()
  expect((await readFile(await (await download).path())).equals(pdf)).toBeTruthy()
  await button('新增借出').click()
  await page.getByLabel('借出件數').fill('2')
  await page.getByLabel('借用人（自訂）').fill('客人')
  await button('建立').click()
  await expect(page.getByText('可借1件')).toBeVisible()
  await page.getByLabel('歸還件數').fill('1')
  await button('歸還').click()
  await expect(page.getByText('可借2件')).toBeVisible()
  await expect(page.getByText(/客人.*尚未歸還1／2件/)).toBeVisible()
})

test('large controls persist on mobile, switching users requires login', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/home')
  await page.getByRole('link', { name: '這台裝置', exact: true }).click()
  await expect(page).toHaveURL(/home\?tab=settings/)
  await page.getByLabel('放大文字與按鈕').check()
  await page.goto('/dashboard')
  await expect(page.locator('html')).toHaveClass(/ims-large/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.goto('/home?tab=settings')
  await page.getByRole('button', { name: '切換使用者' }).click()
  await expect(page.getByRole('button', { name: '登入' })).toBeVisible()
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/)
})
