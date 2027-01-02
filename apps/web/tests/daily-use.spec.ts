import { expect, test } from '@playwright/test'

/** 臺北時間的今天加幾天，寫成畫面上的格式。 */
function taipeiDay(offset: number) {
  const day = new Date(Date.now() + 8 * 3600000 + offset * 86400000)
  return `${day.getUTCFullYear()}/${day.getUTCMonth() + 1}/${day.getUTCDate()}`
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`daily use estimates when supplements run out (${viewport.width}px)`, async ({ page, request }) => {
    await page.setViewportSize(viewport)
    const username = 'daily_' + crypto.randomUUID().slice(0, 8)
    const data = { username, password: 'secret1234' }
    expect((await request.post('/api/auth/register', { data: { ...data, email: username + '@t.io' } })).ok()).toBeTruthy()
    const login = await request.post('/api/auth/login', { data })
    const headers = { Authorization: 'Bearer ' + (await login.json()).access_token }
    const created = await request.post('/api/items', { headers, data: { name: '魚油', quantity: 2, unit: '瓶' } })
    const { id } = await created.json()
    const button = (name: string) => page.getByRole('button', { name, exact: true })

    await page.goto('/login')
    await page.getByLabel('使用者名稱').fill(username)
    await page.getByLabel('密碼').fill(data.password)
    await button('登入').click()
    await page.waitForURL('**/dashboard')
    await expect(page.getByTestId('running-out-card')).toHaveCount(0)

    await page.goto(`/items/${id}`)
    await button('估算何時用完').click()
    await page.getByLabel('每天用多少').fill('2')
    await page.getByLabel('1瓶有多少粒').fill('60')
    await page.getByLabel('現在大約還剩多少').fill('90')
    await button('儲存').click()
    const estimate = page.getByTestId('daily-use')
    await expect(estimate).toContainText(`約${taipeiDay(45)}用完（還有45天）`)

    // 補貨後自動往後延，復原後回到原本的日期
    await button('補貨1').click()
    await expect(estimate).toContainText(`約${taipeiDay(75)}用完（還有75天）`)
    await button('復原').click()
    await expect(estimate).toContainText(`約${taipeiDay(45)}用完（還有45天）`)

    await button('更新用量與剩餘量').click()
    await page.getByLabel('現在大約還剩多少').fill('10')
    await page.getByLabel('現在大約還剩多少').press('Enter')
    await expect(estimate).toContainText('還有5天')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await page.goto('/dashboard')
    const card = page.getByTestId('running-out-card')
    await expect(card).toContainText('約剩10粒')
    await card.getByRole('link', { name: /魚油/ }).click()
    await button('更新用量與剩餘量').click()
    await button('不再估算').click()
    await expect(button('估算何時用完')).toBeVisible()
    await expect(estimate).toHaveCount(0)
  })
}
