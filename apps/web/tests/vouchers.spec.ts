import { expect, test, type APIRequestContext, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test'
import bwipjs from 'bwip-js'

import { updateOneRow } from './support/database'

const password = 'secret1234'

async function person(request: APIRequestContext, role: string) {
  const username = `${role}_${crypto.randomUUID().slice(0, 8)}`
  const signup = await request.post('/api/auth/register', { data: { username, password, email: `${username}@t.io` } })
  expect(signup.ok(), await signup.text()).toBeTruthy()
  const headers = { Authorization: 'Bearer ' + (await signup.json()).access_token }
  const post = async (path: string, data: object) => {
    const response = await request.post(path, { headers, data })
    expect(response.ok(), await response.text()).toBeTruthy()
    return response.json()
  }
  return { username, headers, post }
}

async function signIn(browser: Browser, username: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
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
    await page.screenshot({ path: info.outputPath(`${name}-${width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
}

/** 模擬超商 App 的禮券截圖：手機解析度，兩段一維條碼加一個 QR Code。 */
async function giftScreenshot(browser: Browser): Promise<Buffer> {
  const draw = (bcid: string, text: string) => bwipjs.toSVG({ bcid, text, scale: 2, ...(bcid === 'qrcode' ? {} : { height: 12 }) })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 })
  const page = await context.newPage()
  await page.setContent(`<style>body{margin:0;font:18px sans-serif;background:#f3f3f3}main{margin:24px 16px;padding:24px;background:#fff;text-align:center}
    svg{display:block;margin:20px auto 4px;width:260px}.qr svg{width:150px}</style>
    <main><b>咖啡兌換券</b><p>期限內至門市出示</p>${draw('code39', '711A0012345')}711A0012345
    ${draw('code128', '9988776655443322')}9988776655443322<div class="qr">${draw('qrcode', 'https://example.com/g/1')}</div></main>`)
  const image = await page.screenshot()
  await context.close()
  return image
}

const isoDay = (after: number) => new Date(Date.now() + 8 * 3600_000 + after * 86400_000).toISOString().slice(0, 10)

test('上傳禮券截圖、家人出示並標示已使用、另一位家人看到是誰用的', async ({ browser, request }, info) => {
  // 拍很多張畫面，還要等 15 秒一次的自動更新：預設的 30 秒在機器忙的時候不夠
  test.slow()
  const mom = await person(request, 'mom')
  const dad = await person(request, 'dad')
  const group = await mom.post('/api/groups', { name: '我們家' })
  await mom.post(`/api/groups/${group.id}/members`, { username: dad.username, role: 'editor' })

  const momPage = await signIn(browser, mom.username)
  await momPage.goto('/vouchers')
  await expect(momPage.getByText(/還沒有票券/)).toBeVisible()
  await shots(momPage, info, 'empty')
  await momPage.getByRole('link', { name: '新增票券' }).click()
  await momPage.getByRole('button', { name: '儲存' }).click()
  await expect(momPage.getByRole('link', { name: '請輸入名稱。' })).toBeVisible()
  await momPage.locator('input[type=file]').setInputFiles({
    name: '截圖.png', mimeType: 'image/png', buffer: await giftScreenshot(browser),
  })
  await expect(momPage.getByText('讀到3個條碼，請確認下面的號碼。')).toBeVisible()
  await expect(momPage.getByLabel('號碼1', { exact: true })).toHaveValue('711A0012345')
  await expect(momPage.getByLabel('號碼2', { exact: true })).toHaveValue('9988776655443322')
  await momPage.getByLabel('名稱').fill('咖啡兌換券')
  await momPage.getByLabel('店家').fill('巷口超商')
  await momPage.getByLabel('到期日').fill(isoDay(3))
  await expect(momPage.getByRole('combobox', { name: '誰看得到' })).toContainText('我們家')
  await shots(momPage, info, 'form')
  await momPage.getByRole('button', { name: '儲存' }).click()
  await momPage.waitForURL(/\/vouchers\/[0-9a-f-]{36}$/)
  const url = momPage.url()

  // 每日掃描後，全家都收到提醒，首頁也看得到
  const admin = await person(request, 'admin')
  updateOneRow(`UPDATE users SET is_admin = true WHERE username = '${admin.username}'`)
  expect((await admin.post('/api/jobs/expiry-scan/run', {})).status).toBe('succeeded')
  const dadPage = await signIn(browser, dad.username)
  await expect(dadPage.getByTestId('vouchers-card')).toContainText('咖啡兌換券')
  await shots(dadPage, info, 'home')
  await dadPage.goto('/notifications')
  await dadPage.getByText('「咖啡兌換券」還有 3 天到期').click()
  await dadPage.waitForURL(url)

  // 手機上顯示的條碼拿去掃，讀到的號碼要和原本一樣
  const shown: Locator = dadPage.getByRole('img', { name: /^條碼，號碼/ })
  await expect(shown).toHaveCount(3)
  await expect(dadPage.getByRole('img', { name: '「咖啡兌換券」的原圖' })).toBeVisible()
  await shots(dadPage, info, 'show')
  for (const [index, value] of ['711A0012345', '9988776655443322', 'https://example.com/g/1'].entries()) {
    const sent = await request.post('/api/images', {
      headers: dad.headers, multipart: { file: { name: 'shown.png', mimeType: 'image/png', buffer: await shown.nth(index).screenshot() } },
    })
    const read = await dad.post('/api/vouchers/read-image', { image_id: (await sent.json()).id })
    expect(read.codes.map((code: { value: string }) => code.value), value).toEqual([value])
  }
  await dadPage.getByRole('button', { name: '複製號碼' }).first().click()
  await expect(dadPage.getByText('已複製號碼')).toBeVisible()
  expect(await dadPage.evaluate(() => navigator.clipboard.readText())).toBe('711A0012345')

  // 媽媽的畫面還停在「可以用」，爸爸先用掉了
  await momPage.reload()
  await expect(momPage.getByRole('button', { name: '標示為已使用' })).toBeVisible()
  await dadPage.getByRole('button', { name: '標示為已使用' }).click()
  await expect(dadPage.getByText(new RegExp(`${dad.username}在.*用過了`))).toBeVisible()
  await momPage.getByRole('button', { name: '標示為已使用' }).click()
  await expect(momPage.getByText(new RegExp(`${dad.username}在.*用過了`))).toHaveCount(1)
  await expect(momPage.getByRole('button', { name: '改回未使用' })).toBeVisible()
  await shots(momPage, info, 'used')
  await momPage.goto('/vouchers')
  await expect(momPage.getByText('目前沒有可以用的票券。')).toBeVisible()
  await momPage.getByRole('button', { name: '用過或過期（1）' }).click()
  await expect(momPage.getByText(`${dad.username}已使用`)).toBeVisible()
  await shots(momPage, info, 'list')

  // 按錯可以改回來；爸爸不能刪，媽媽可以
  await dadPage.getByRole('button', { name: '改回未使用' }).click()
  await expect(dadPage.getByRole('button', { name: '標示為已使用' })).toBeVisible()
  await expect(dadPage.getByRole('button', { name: '刪除' })).toHaveCount(0)
  await momPage.goto(url)
  await momPage.getByRole('button', { name: '刪除' }).click()
  await momPage.getByRole('alertdialog').getByRole('button', { name: '刪除' }).click()
  await momPage.waitForURL('**/vouchers')
  // 爸爸的畫面還開著，會自己發現已經刪除，不再顯示條碼
  await expect(dadPage.getByText('找不到這張票券，可能已經刪除，或不再分享給你。')).toBeVisible({ timeout: 25_000 })
  await expect(shown).toHaveCount(0)
  await shots(dadPage, info, 'gone')
})

test('讀不到條碼的照片也能存，會員卡沒有使用次數，只看得到的人不能改', async ({ browser, request }, info) => {
  const mom = await person(request, 'mom')
  const kid = await person(request, 'kid')
  const group = await mom.post('/api/groups', { name: '我們家' })
  await mom.post(`/api/groups/${group.id}/members`, { username: kid.username, role: 'viewer' })
  const page = await signIn(browser, mom.username)
  await page.goto('/vouchers/new')
  await page.locator('input[type=file]').setInputFiles({
    name: 'paper.png', mimeType: 'image/png', buffer: await page.getByRole('heading', { level: 1 }).screenshot(),
  })
  await expect(page.getByText(/沒有讀到條碼。原圖還是會保存/)).toBeVisible()
  await page.getByRole('button', { name: '加一個號碼' }).click()
  await page.getByLabel('號碼1', { exact: true }).fill('/ABC1234')
  await page.getByLabel('名稱').fill('全聯會員卡')
  await page.getByRole('combobox', { name: '使用次數' }).click()
  await page.getByRole('option', { name: '不限次數（會員卡）' }).click()
  await page.getByRole('button', { name: '儲存' }).click()
  await page.waitForURL(/\/vouchers\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('img', { name: '條碼，號碼/ABC1234' })).toBeVisible()
  await expect(page.getByRole('button', { name: '標示為已使用' })).toHaveCount(0)
  await shots(page, info, 'card')
  await page.getByRole('link', { name: '編輯' }).click()
  await page.getByLabel('備註').fill('結帳前先出示')
  await page.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText('結帳前先出示')).toBeVisible()

  const kidPage = await signIn(browser, kid.username)
  await kidPage.goto('/vouchers')
  await kidPage.getByRole('link', { name: /全聯會員卡/ }).click()
  await expect(kidPage.getByRole('img', { name: '條碼，號碼/ABC1234' })).toBeVisible()
  await expect(kidPage.getByRole('link', { name: '編輯' })).toHaveCount(0)
  await kidPage.goto(kidPage.url() + '/edit')
  await expect(kidPage.getByText(`這張票券是${mom.username}的，你只能查看。`)).toBeVisible()
})
