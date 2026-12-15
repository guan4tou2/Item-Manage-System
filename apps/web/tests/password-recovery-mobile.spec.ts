import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 375, height: 812 } })

test('family member can request and use a reset link on a phone', async ({ page }) => {
  await page.route('**/api/auth/forgot-password', (route) => route.fulfill({ status: 202 }))
  await page.goto('/login')
  await page.getByRole('link', { name: '忘記密碼？' }).click()
  await page.getByLabel('帳號電子郵件').fill('family@example.com')
  await page.getByRole('button', { name: '寄送重設連結' }).click()
  await expect(page.getByRole('status')).toContainText('若這個地址對應到帳號')

  const token = 'a'.repeat(43)
  let resetBody: { token: string; password: string } | null = null
  await page.route('**/api/auth/reset-password', async (route) => {
    resetBody = route.request().postDataJSON()
    await route.fulfill({ status: 204 })
  })
  await page.goto(`/reset-password#token=${token}`)
  await expect(page).toHaveURL(/\/reset-password$/)
  await page.getByLabel('新密碼', { exact: true }).fill('new-password-2')
  await page.getByLabel('確認新密碼').fill('new-password-2')
  await page.getByRole('button', { name: '設定新密碼' }).click()
  await expect(page.getByRole('status')).toContainText('密碼已重設')
  expect(resetBody).toEqual({ token, password: 'new-password-2' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
