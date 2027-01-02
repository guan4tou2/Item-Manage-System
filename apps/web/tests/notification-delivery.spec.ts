import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('reports a real in-app test notification and limits repeated delivery', async ({ page, request }) => {
  const username = `notify_${randomUUID()}`
  const password = randomUUID()
  const registered = await request.post('/api/auth/register', {
    data: { username, email: `${username}@example.com`, password },
  })
  await expect(registered).toBeOK()
  const { access_token } = await registered.json()

  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/settings/reminders')
  await page.getByRole('button', { name: '傳送測試通知' }).click()
  // 這組服務沒有設定任何站外管道：結果只說站內通知，不提還沒連結的管道
  await expect(page.getByText('站內通知已建立。', { exact: true })).toBeVisible()
  const notifications = await request.get('/api/notifications', {
    headers: { Authorization: `Bearer ${access_token}` },
  })
  await expect(notifications).toBeOK()
  expect((await notifications.json()).items.some((row: { type: string }) => row.type === 'system.delivery_test')).toBe(true)
  await page.getByRole('button', { name: '傳送測試通知' }).click()
  await expect(page.getByText('測試傳送每分鐘只能一次，請稍後再試。')).toBeVisible()
})
