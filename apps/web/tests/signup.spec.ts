import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"

test("creates an account from the sign-in page and redirects signed-in visitors from signup", async ({ page }) => {
  const username = `e2e_signup_${randomUUID()}`

  await page.goto("/login")
  await page.getByRole("link", { name: "建立帳號", exact: true }).click()
  await expect(page).toHaveURL(/\/signup$/)
  await expect(page.getByRole("heading", { name: "建立帳號", exact: true })).toBeVisible()

  await page.getByLabel("電子郵件", { exact: true }).fill(`${username}@example.com`)
  await page.getByLabel("使用者名稱", { exact: true }).fill(username)
  await page.getByLabel("密碼", { exact: true }).fill(randomUUID())
  const registration = page.waitForResponse(
    response => new URL(response.url()).pathname === "/api/auth/register" && response.request().method() === "POST",
  )
  await page.getByRole("button", { name: "建立帳號", exact: true }).click()
  expect((await registration).status()).toBe(201)
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole("heading", { name: "首頁", exact: true })).toBeVisible()

  await page.goto("/signup")
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole("heading", { name: "首頁", exact: true })).toBeVisible()
})

test("identifies duplicate email and username without clearing the signup form", async ({ page, request }) => {
  const username = `e2e_dup_${randomUUID()}`
  const email = `${username}@example.com`
  const password = randomUUID()
  const existing = await request.post("/api/auth/register", {
    data: { email, username, password },
  })
  await expect(existing).toBeOK()

  await page.goto("/signup")
  const emailInput = page.getByLabel("電子郵件", { exact: true })
  const usernameInput = page.getByLabel("使用者名稱", { exact: true })
  const passwordInput = page.getByLabel("密碼", { exact: true })
  const submit = page.getByRole("button", { name: "建立帳號", exact: true })

  await emailInput.fill(email)
  await usernameInput.fill(username)
  await passwordInput.fill(password)
  await submit.click()
  await expect(emailInput).toHaveAttribute("aria-invalid", "true")
  await expect(usernameInput).toHaveValue(username)

  await emailInput.fill(`other_${email}`)
  await submit.click()
  await expect(usernameInput).toHaveAttribute("aria-invalid", "true")
  await expect(emailInput).toHaveAttribute("aria-invalid", "false")
  await expect(passwordInput).toHaveValue(password)
  await expect(page).toHaveURL(/\/signup$/)
})
