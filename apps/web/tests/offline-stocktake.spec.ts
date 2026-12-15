import { randomUUID } from 'node:crypto'
import { expect, test, type PlaywrightTestArgs } from '@playwright/test'

test.use({ viewport: { width: 375, height: 812 } })

async function prepareCount({
  page,
  request,
  context,
}: Pick<PlaywrightTestArgs, 'page' | 'request' | 'context'>) {
  const username = `offline_${randomUUID()}`
  const password = randomUUID()
  const registration = await request.post('/api/auth/register', {
    data: { email: `${username}@example.com`, username, password },
  })
  await expect(registration).toBeOK()
  const { access_token } = await registration.json()
  const headers = { Authorization: `Bearer ${access_token}` }
  const created = await request.post('/api/items', {
    headers,
    data: { name: 'Rice bin', quantity: 10 },
  })
  await expect(created).toBeOK()
  const { id: itemId } = await created.json()

  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/stocktakes')
  await page.getByLabel('盤點名稱').fill('廚房盤點')
  await page.getByRole('button', { name: '開始盤點', exact: true }).click()
  await page.getByRole('button', { name: '準備離線盤點' }).click()
  await expect(page.getByText('已準備 1 件物品供離線盤點。')).toBeVisible()

  await context.setOffline(true)
  await expect(page.getByText('離線中', { exact: true })).toBeVisible()
  await page.getByLabel('物品', { exact: true }).selectOption(itemId)
  await page.getByLabel('實際數量').fill('8')
  await page.getByRole('button', { name: '記錄數量' }).click()
  await expect(page.getByText('待同步', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: '完成盤點', exact: true })).toBeDisabled()

  await context.setOffline(false)
  return { itemId, headers }
}

test('reviews unsent counts before a worker update, preserves other tabs and pending data', async ({
  page,
  request,
  context,
}) => {
  await prepareCount({ page, request, context })
  const settings = await context.newPage()
  await settings.goto('/settings')
  await expect(settings.getByRole('button', { name: '檢查更新' })).toBeVisible()
  await settings.evaluate(async () => {
    await navigator.serviceWorker.ready
    // Change the script URL to exercise the browser's actual waiting/activation lifecycle.
    await navigator.serviceWorker.register('/sw.js?release=test', { updateViaCache: 'none' })
  })
  const marker = await page.evaluate(() => performance.timeOrigin)
  await settings.getByRole('button', { name: '查看更新' }).click()
  const dialog = settings.getByRole('alertdialog')
  await expect(dialog).toContainText('1 筆盤點待同步')
  await dialog.getByRole('button', { name: '稍後再說' }).click()
  await settings.getByRole('button', { name: '檢查更新' }).click()
  await expect(dialog).toContainText('1 筆盤點待同步')
  const reload = settings.waitForEvent('load')
  await dialog.getByRole('button', { name: '仍要更新' }).click()
  await reload
  await expect(page.getByRole('button', { name: '同步待送記錄 (1)' })).toBeVisible()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(marker)
  await settings.close()
  await page.reload()
  await page.getByRole('button', { name: '同步待送記錄 (1)' }).click()
  await expect(page.getByText('離線盤點記錄已同步。')).toBeVisible()
})

test('counts offline, syncs, and reconciles stock once', async ({ page, request, context }) => {
  const { itemId, headers } = await prepareCount({ page, request, context })
  await page.getByRole('button', { name: '同步待送記錄 (1)' }).click()
  await expect(page.getByText('離線盤點記錄已同步。')).toBeVisible()
  await expect(page.getByRole('button', { name: '完成盤點', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '完成盤點', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '仍要完成' }).click()
  await expect(page.getByRole('button', { name: /廚房盤點.*已完成/ })).toBeVisible()
  const final = await request.get(`/api/items/${itemId}`, { headers })
  await expect(final).toBeOK()
  expect((await final.json()).quantity).toBe(8)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
