import { expect, test } from '@playwright/test'

const unique = () => Date.now().toString()

async function register(request: import('@playwright/test').APIRequestContext, username: string) {
  await request.post('/api/auth/register', {
    data: { email: `${username}@t.io`, username, password: 'secret1234' },
  })
}

async function loginUi(page: import('@playwright/test').Page, username: string) {
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill('secret1234')
  await page.getByRole('button', { name: /登入/ }).click()
  await page.waitForURL('**/dashboard')
}

test('landing redirects to dashboard when logged in', async ({ page, request }) => {
  const u = `dash_${unique()}`
  await register(request, u)
  await loginUi(page, u)
  await page.goto('/')
  await page.waitForURL('**/dashboard')
  await expect(page.getByRole('heading', { name: '首頁' })).toBeVisible()
})

test('dashboard shows one first-run action, then what needs attention', async ({ page, request }) => {
  const u = `dash2_${unique()}`
  await register(request, u)
  await loginUi(page, u)

  const firstRun = page.getByTestId('first-run')
  await expect(firstRun.getByRole('heading', { name: '還沒有物品' })).toBeVisible()
  await expect(firstRun.getByRole('button')).toHaveCount(1)
  await expect(page.getByTestId('expiry-card')).toHaveCount(0)

  const login = await request.post('/api/auth/login', {
    data: { username: u, password: 'secret1234' },
  })
  const token = login.json ? (await login.json()).access_token : ''
  await request.post('/api/items', {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: '測試物品', quantity: 1, min_quantity: 3 },
  })

  await page.reload()
  await expect(page.getByTestId('first-run')).toHaveCount(0)
  await expect(page.getByTestId('expiry-card')).toContainText('沒有已過期或7天內到期的物品。')
  const row = page.getByRole('region', { name: '低庫存' }).getByRole('link', { name: /測試物品/ })
  await expect(row).toContainText('缺2')
})

test('first run can skip setup and add an item directly', async ({ page, request }) => {
  const u = `dash3_${unique()}`
  await register(request, u)
  await loginUi(page, u)
  await page.getByRole('link', { name: '直接新增物品' }).click()
  await page.waitForURL('**/items/new')
})

test('窄螢幕保留長品名、搜尋焦點與放大英文介面', async ({ page, request }) => {
  const username = `narrow_${unique()}`
  const signup = await request.post('/api/auth/register', {
    data: { username, email: username + '@example.org', password: 'secret1234' },
  })
  await expect(signup).toBeOK()
  const { access_token, user } = await signup.json()
  const headers = { Authorization: `Bearer ${access_token}` }
  const name = '鮮奶粉' + 'G8X'.repeat(32)
  await expect(
    await request.post('/api/items', {
      headers,
      data: { name, quantity: 1000000, min_quantity: 2000000, unit: '公克' },
    }),
  ).toBeOK()

  const checkWidth = async () => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      .toBe(0)
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await loginUi(page, username)
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible()
  await checkWidth()
  const box = page.getByRole('searchbox')
  await box.fill('鮮奶粉')
  await expect(page.getByRole('button', { name: '快速記錄' })).toBeVisible()
  await checkWidth()
  for (const control of await page.getByRole('search').getByRole('button').all()) {
    const rect = await control.boundingBox()
    expect(rect?.width).toBeGreaterThanOrEqual(44)
    expect(rect?.height).toBeGreaterThanOrEqual(44)
  }
  await box.press('Escape')
  await expect(box).toHaveValue('')
  await expect(box).toBeFocused()

  await expect(
    await request.put('/api/users/me/preferences', {
      headers,
      data: { language: 'en' },
    }),
  ).toBeOK()
  await page.evaluate((id) => {
    localStorage.setItem('ims-living:' + id + ':large', '1')
  }, user.id)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveClass(/ims-large/)
  await expect(page.getByRole('link', { name: 'Add item' })).toBeVisible()
  await checkWidth()
  await page.goto('/home?tab=organize')
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
  await checkWidth()
})
test('mobile keyboard navigation, filters and settings search', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const u = `mobile_${unique()}`
  await register(request, u)
  const login = await request.post('/api/auth/login', {
    data: { username: u, password: 'secret1234' },
  })
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` }
  await expect(await request.post('/api/locations', { headers, data: { name: '儲藏室' } })).toBeOK()
  await expect(await request.post('/api/items', { headers, data: { name: '延長線' } })).toBeOK()
  await loginUi(page, u)

  await page.goto('/items')
  const toggle = page.getByRole('button', { name: '篩選', exact: true })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: '跳到主要內容' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('combobox', { name: '分類' })).toContainText('所有分類')
  await expect(page.getByTestId('filter-location-select')).toContainText('所有位置')
  await toggle.click()
  await expect(page.getByTestId('filter-location-select')).toBeHidden()
  await expect(page.getByRole('link', { name: '新增物品', exact: true })).toBeVisible()

  await page.goto('/settings')
  const search = page.getByRole('searchbox', { name: '搜尋設定' })
  await search.fill('不存在的設定項目')
  await expect(page.getByText('找不到符合的設定。')).toBeVisible()
  await page.getByRole('button', { name: '清除搜尋' }).click()
  await expect(search).toHaveValue('')
  await search.fill('備份')
  await expect(page.locator('a[href="/settings/operations"]')).toHaveCount(0)
  await page.getByRole('link', { name: '備份', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/backup$/)
})
