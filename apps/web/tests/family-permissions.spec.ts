import { execFileSync } from 'node:child_process'
import { expect, test, type APIRequestContext, type Browser, type Page, type TestInfo } from '@playwright/test'

const password = 'secret1234'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64',
)

async function person(request: APIRequestContext, role: string, invite?: string) {
  const username = `${role}_${crypto.randomUUID().slice(0, 8)}`
  const signup = await request.post('/api/auth/register', {
    data: { username, password, email: `${username}@t.io`, ...(invite && { invite_token: invite }) },
  })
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
    await page.screenshot({ path: info.outputPath(`${name}-${width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
}

test('大人可以換照片、管批次但不能刪除；改成管理員後可以刪除與還原', async ({ browser, request }, info) => {
  const mom = await person(request, 'mom')
  const dad = await person(request, 'dad')
  const group = await mom.post('/api/groups', { name: '我們家' })
  await mom.post(`/api/groups/${group.id}/members`, { username: dad.username, role: 'editor' })
  const milk = await mom.post('/api/items', { name: '鮮奶', quantity: 2, unit: '瓶', household_id: group.id })

  const dadPage = await signIn(browser, dad.username)
  await dadPage.goto(`/items/${milk.id}/edit`)
  await dadPage.getByRole('button', { name: /條碼與圖片/ }).click()
  await dadPage.locator('input[type=file]').first().setInputFiles({ name: 'milk.png', mimeType: 'image/png', buffer: PNG })
  await expect(dadPage.getByRole('button', { name: '儲存變更' })).toBeEnabled()
  await dadPage.getByRole('button', { name: /庫存與成本/ }).click()
  await dadPage.getByLabel('追蹤批次').click()
  await shots(dadPage, info, 'edit')
  await dadPage.getByRole('button', { name: '儲存變更' }).click()
  await dadPage.waitForURL(`**/items/${milk.id}`)
  await expect(dadPage.getByRole('img', { name: /鮮奶/ })).toBeVisible()
  await dadPage.getByRole('button', { name: '取用1（剩餘2）' }).click()
  await expect(dadPage.getByTestId('item-quantity')).toContainText('1')
  await expect(dadPage.getByRole('button', { name: '移到垃圾桶' })).toHaveCount(0)
  await shots(dadPage, info, 'editor')

  // 媽媽看得到爸爸換的照片，並把他改成管理員
  const momPage = await signIn(browser, mom.username)
  await momPage.goto(`/items/${milk.id}`)
  await expect(momPage.getByRole('img', { name: /鮮奶/ })).toBeVisible()
  await momPage.goto(`/collaboration/groups/${group.id}`)
  await momPage.getByRole('combobox', { name: `${dad.username}的角色` }).click()
  await momPage.getByRole('option', { name: '管理員' }).click()
  await expect(momPage.getByText(`已更新${dad.username}的角色`)).toBeVisible()
  await shots(momPage, info, 'group')

  await dadPage.goto('/notifications')
  await expect(dadPage.getByText('你在「我們家」的角色改為管理員')).toBeVisible()
  await dadPage.goto(`/items/${milk.id}`)
  await shots(dadPage, info, 'admin')
  await dadPage.getByRole('button', { name: '移到垃圾桶' }).click()
  await dadPage.waitForURL('**/items')
  await dadPage.goto('/items/trash')
  await expect(dadPage.getByText(`由${mom.username}建立`)).toBeVisible()
  await expect(dadPage.getByRole('button', { name: /永久刪除/ })).toHaveCount(0)
  await shots(dadPage, info, 'trash')
  await momPage.goto('/notifications')
  await expect(momPage.getByText(`${dad.username} 把你的「鮮奶」移到垃圾桶`)).toBeVisible()
  await dadPage.getByRole('button', { name: /還原/ }).click()
  await expect(dadPage.getByText(/還原/).first()).toBeVisible()
  await momPage.goto(`/items/${milk.id}`)
  await expect(momPage.getByRole('heading', { name: '鮮奶' })).toBeVisible()
})

/** 需要 REGISTRATION_MODE=invite 的測試站；E2E_INVITE_TOKEN 是一條可多次使用的註冊邀請。 */
test('一條邀請連結：沒有帳號的人建立帳號就加入，有帳號的人登入後加入', async ({ browser, request }, info) => {
  const invite = process.env.E2E_INVITE_TOKEN
  test.skip(!invite, '只在邀請制的測試站執行')
  const mom = await person(request, 'mom', invite)
  execFileSync('docker', ['compose', '-p', process.env.E2E_COMPOSE_PROJECT ?? '', 'exec', '-T', 'postgres', 'sh', '-c',
    `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "UPDATE users SET is_admin = true WHERE username = '${mom.username}'"`],
  { cwd: '../..' })
  const group = await mom.post('/api/groups', { name: '我們家' })
  const page = await signIn(browser, mom.username)
  await page.goto(`/collaboration/groups/${group.id}`)
  const link = async () => {
    await page.getByRole('button', { name: '產生邀請連結' }).click()
    await expect(page.getByRole('img', { name: '邀請連結的QR Code' })).toBeVisible()
    return page.getByLabel('邀請連結', { exact: true }).inputValue()
  }
  const first = await link()
  await shots(page, info, 'invite')

  const guest = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await guest.goto(first)
  await expect(guest.getByText('還沒有帳號的話，建立帳號就會直接加入')).toBeVisible()
  await shots(guest, info, 'join')
  await guest.getByRole('button', { name: '建立帳號' }).click()
  await expect(guest.getByText('邀請有效。建立帳號後會加入「我們家」。')).toBeVisible()
  const son = `son_${crypto.randomUUID().slice(0, 8)}`
  await guest.getByLabel('電子郵件').fill(`${son}@t.io`)
  await guest.getByLabel('使用者名稱').fill(son)
  await guest.getByLabel('密碼', { exact: true }).fill(password)
  await guest.getByRole('button', { name: '建立帳號' }).click()
  await guest.waitForURL('**/dashboard')

  const aunt = await person(request, 'aunt', invite)
  await page.reload()
  await expect(page.getByText(son)).toBeVisible()
  const auntPage = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await auntPage.goto(await link())
  await auntPage.getByRole('link', { name: '登入' }).click()
  await auntPage.getByLabel('使用者名稱').fill(aunt.username)
  await auntPage.getByLabel('密碼').fill(password)
  await auntPage.getByRole('button', { name: '登入', exact: true }).click()
  await auntPage.getByRole('button', { name: '加入家庭群組' }).click()
  await auntPage.waitForURL(`**/collaboration/groups/${group.id}`)
  await auntPage.goto(first)
  await expect(auntPage.getByText(/失效|已被使用/)).toBeVisible()
})
