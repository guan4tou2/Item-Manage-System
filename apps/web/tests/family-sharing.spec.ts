import { expect, test, type APIRequestContext, type Browser, type Page, type TestInfo } from '@playwright/test'

const password = 'secret1234'

async function family(request: APIRequestContext) {
  const tag = crypto.randomUUID().slice(0, 8)
  const join = async (role: string) => {
    const username = `${role}_${tag}`
    const signup = await request.post('/api/auth/register', { data: { username, password, email: `${username}@t.io` } })
    expect(signup.ok(), await signup.text()).toBeTruthy()
    const headers = { Authorization: 'Bearer ' + (await signup.json()).access_token }
    const call = async (method: 'get' | 'post' | 'put', path: string, data?: object) => {
      const response = await request[method](path, { headers, data })
      expect(response.ok(), await response.text()).toBeTruthy()
      return response.json()
    }
    return { username, call }
  }
  const mom = await join('mom')
  const dad = await join('dad')
  const group = await mom.call('post', '/api/groups', { name: '我們家' })
  await mom.call('post', `/api/groups/${group.id}/members`, { username: dad.username, role: 'editor' })
  return { mom, dad, group: group.id as string }
}

async function signIn(browser: Browser, username: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await page.goto('/login')
  await page.getByLabel('使用者名稱').fill(username)
  await page.getByLabel('密碼').fill(password)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.waitForURL('**/dashboard')
  return page
}

async function shots(page: Page, info: TestInfo, name: string) {
  for (const [width, height] of [[320, 700], [390, 844], [1280, 900]] as const) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true)
    await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 390, height: 844 })
}

test('新增物品時跟著位置決定誰看得到，按一次就存好，家人能補上位置', async ({ browser, request }, info) => {
  const { mom, dad, group } = await family(request)
  await mom.call('post', '/api/locations', { name: '廚房', household_id: group })
  await dad.call('post', '/api/locations', { name: '爸爸的房間', household_id: null })
  const page = await signIn(browser, dad.username)
  const note = page.getByTestId('item-audience')
  const find = async (who: typeof mom, q: string) =>
    (await who.call('get', `/api/items?q=${encodeURIComponent(q)}`)).items as { id: string }[]

  const add = async (name: string, location?: string) => {
    await page.goto('/items/new')
    await page.getByLabel('名稱', { exact: true }).fill(name)
    if (!location) return
    await page.getByRole('button', { name: '位置', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: location }).click()
  }
  const save = async () => {
    await page.getByRole('button', { name: '儲存物品' }).click()
    await expect(page).not.toHaveURL(/\/items\/new/)
  }

  await add('醬油', '廚房')
  await expect(note).toHaveText(/^「我們家」看得到/)
  await shots(page, info, 'shared')
  await save()
  expect(await find(mom, '醬油')).toHaveLength(1)

  await add('日記本', '爸爸的房間')
  await expect(note).toContainText('只有你看得到')
  await save()
  expect(await find(mom, '日記本')).toHaveLength(0)

  await add('膠帶')
  await expect(note).toContainText('還沒選位置，先讓「我們家」看得到')
  await shots(page, info, 'unplaced')
  // 改成只有自己，再改回來
  await note.getByRole('button', { name: '更改' }).click()
  const scope = page.getByRole('combobox', { name: '分享範圍' })
  await expect(scope).toBeFocused()
  await scope.selectOption('private')
  await expect(note).toContainText('只有你看得到')
  await scope.selectOption(group)
  await save()

  const momPage = await signIn(browser, mom.username)
  const missing = momPage.getByTestId('unplaced-row')
  await expect(missing).toContainText('1件物品還沒選位置')
  await shots(momPage, info, 'home')
  await missing.getByRole('link').click()
  await expect(momPage.getByRole('button', { name: '還沒選位置' })).toHaveAttribute('aria-pressed', 'true')
  await expect(momPage.getByText('膠帶').first()).toBeVisible()
  await expect(momPage.getByText('醬油')).toHaveCount(0)
  await shots(momPage, info, 'list')
  await momPage.getByRole('button', { name: '還沒選位置' }).click()
  await expect(momPage.getByText('醬油').first()).toBeVisible()
})

test('保健品一人一瓶：各自估算、開新的按一下、可以復原', async ({ browser, request }, info) => {
  const { mom, dad, group } = await family(request)
  const item = await mom.call('post', '/api/items', { name: '魚油', quantity: 4, unit: '瓶', household_id: group })
  const quantity = async () => (await mom.call('get', `/api/items/${item.id}`)).quantity
  const page = await signIn(browser, mom.username)
  await page.goto(`/items/${item.id}`)
  await page.getByRole('button', { name: '估算何時用完' }).click()
  await page.getByRole('radio', { name: '每個人各用一瓶' }).click()
  await page.getByLabel('1瓶有多少粒').fill('60')
  for (const [index, [name, perDay, left]] of [['爸爸', '2', '20'], ['媽媽', '1', ''], ['小孩', '0.5', '']].entries()) {
    if (index) await page.getByRole('button', { name: '加一個人' }).click()
    await page.getByLabel('誰在用').nth(index).fill(name!)
    await page.getByLabel('每天用多少').nth(index).fill(perDay!)
    await page.getByLabel('這瓶還剩多少').nth(index).fill(left!)
  }
  await expect(page.getByText('沒分給人的算備用：1瓶')).toBeVisible()
  await page.getByRole('region', { name: '每日用量' }).scrollIntoViewIfNeeded()
  await shots(page, info, 'form')
  await page.getByRole('button', { name: '儲存', exact: true }).click()

  const panel = page.getByTestId('daily-use')
  await expect(panel).toContainText('備用1瓶')
  // 爸爸 10 天後接備用的，再 30 天沒得吃
  await expect(panel).toContainText('還有40天')
  await panel.scrollIntoViewIfNeeded()
  await shots(page, info, 'panel')

  // 另一位家人用自己的手機替爸爸開新的一瓶
  const dadPage = await signIn(browser, dad.username)
  await dadPage.goto(`/items/${item.id}`)
  const open = dadPage.getByRole('button', { name: '替爸爸開新的一瓶' })
  await open.click()
  await expect(dadPage.getByText('爸爸開了新的一瓶')).toBeVisible()
  await expect(dadPage.getByTestId('daily-use')).toContainText('沒有備用的')
  await expect(dadPage.getByTestId('daily-use')).toContainText('還有30天')
  await expect(open).toHaveCount(0)
  expect(await quantity()).toBe(3)
  await dadPage.getByRole('button', { name: '復原', exact: true }).click()
  await expect(dadPage.getByTestId('daily-use')).toContainText('還有40天')
  expect(await quantity()).toBe(4)

  // 連不上時說明，不會多扣
  await dadPage.route('**/adjust', (route) => route.abort())
  await open.click()
  await expect(dadPage.getByTestId('daily-use').getByRole('alert')).toBeVisible()
  expect(await quantity()).toBe(4)

  // 剩最後一瓶：首頁寫出是誰的快用完
  const last = await mom.call('post', '/api/items', { name: '葉黃素', quantity: 1, unit: '瓶', household_id: group })
  await mom.call('put', `/api/items/${last.id}/daily-use`, {
    dose_unit: '粒', unit_amount: 30, people: [{ name: '爸爸', per_day: 1, remaining: 5 }],
  })
  await dadPage.goto('/dashboard')
  await expect(dadPage.getByTestId('running-out-card').getByRole('link')).toContainText(/葉黃素.*爸爸.*用完/)
  await dadPage.emulateMedia({ colorScheme: 'dark' })
  await shots(dadPage, info, 'soon')

  // 改回大家一起用
  await page.getByRole('button', { name: '更新用量與剩餘量' }).click()
  await page.getByRole('radio', { name: '大家用同一瓶' }).click()
  await page.getByLabel('每天用多少').fill('4')
  await page.getByRole('button', { name: '儲存', exact: true }).click()
  await expect(panel).toContainText('今天約剩240粒')
  await expect(page.getByRole('button', { name: /開新的一瓶/ })).toHaveCount(0)
})
