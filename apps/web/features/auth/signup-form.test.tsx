import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"
import zhMessages from "@/messages/zh-TW.json"

import { SignupForm } from "./signup-form"

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}))

// Phase 54：公開設定讀不到時（null）表單照舊；邀請相關行為在 signup-invite.test.tsx。
vi.mock("./use-auth-options", () => ({ useAuthOptions: () => null }))

const account = { email: "alice@example.com", username: "alice", password: "secret1234" }

function renderForm(locale: "en" | "zh-TW" = "en") {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={locale} messages={locale === "en" ? enMessages : zhMessages}>
        <SignupForm />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

function fillAndSubmit() {
  const t = enMessages.signup
  fireEvent.change(screen.getByLabelText(t.email), { target: { value: account.email } })
  fireEvent.change(screen.getByLabelText(t.username), { target: { value: account.username } })
  fireEvent.change(screen.getByLabelText(t.password), { target: { value: account.password } })
  fireEvent.click(screen.getByRole("button", { name: t.title }))
}

describe("SignupForm", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    replace.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().clear()
  })

  it("shows the localized field requirements and link back to sign in", () => {
    renderForm("zh-TW")
    expect(screen.getByLabelText("電子郵件")).toHaveAttribute("type", "email")
    expect(screen.getByLabelText("電子郵件")).toBeRequired()
    expect(screen.getByLabelText("使用者名稱")).toHaveAttribute("minlength", "3")
    expect(screen.getByLabelText("使用者名稱")).toHaveAttribute("maxlength", "64")
    expect(screen.getByLabelText("密碼")).toHaveAttribute("minlength", "8")
    expect(screen.getByLabelText("密碼")).toHaveAttribute("maxlength", "128")
    expect(screen.getByRole("link", { name: "返回登入" })).toHaveAttribute("href", "/login")
    fireEvent.click(screen.getByRole("button", { name: "建立帳號" }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("registers, stores the session, and opens the dashboard", async () => {
    const user = { id: "1", username: "alice" }
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ access_token: "token", user }), { status: 201 }))
    renderForm()
    fillAndSubmit()

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"))
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/register$/), expect.objectContaining({
      method: "POST",
      body: JSON.stringify(account),
      credentials: "include",
    }))
    expect(useAuthStore.getState()).toMatchObject({ accessToken: "token", user })
  })

  it.each([
    [409, "email already registered", enMessages.signup.emailTaken],
    [409, "username already taken", enMessages.signup.usernameTaken],
    [422, "validation error", enMessages.signup.invalidForm],
    [503, "unavailable", enMessages.signup.error],
  ])("handles a %s response without losing the form", async (status, detail, message) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
    renderForm()
    fillAndSubmit()

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(screen.getByLabelText(enMessages.signup.username)).toHaveValue(account.username)
    expect(screen.getByRole("button", { name: enMessages.signup.title })).toBeEnabled()
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([
    ["email already registered", enMessages.signup.email, account.email, "new@example.com"],
    ["username already taken", enMessages.signup.username, account.username, "new-alice"],
  ])("associates %s with its field until edited", async (detail, label, value, replacement) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail }), { status: 409 }))
    renderForm()
    fillAndSubmit()

    const error = await screen.findByRole("alert")
    const input = screen.getByLabelText(label)
    expect(input).toHaveValue(value)
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id)

    fireEvent.change(input, { target: { value: replacement } })
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(input).toHaveAttribute("aria-invalid", "false")
  })
})
