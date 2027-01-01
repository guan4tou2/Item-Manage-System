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

// 開放註冊的站台；邀請相關行為在 signup-invite.test.tsx。
vi.mock("./use-auth-options", () => ({
  useAuthOptionsState: () => ({
    status: "ready",
    options: { providers: [], registration_mode: "open", invite_required: false },
    retry: () => {},
  }),
}))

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

  it("states the requirements before the user fails and links back to sign in", () => {
    renderForm("zh-TW")
    expect(screen.getByLabelText("電子郵件")).toHaveAttribute("type", "email")
    expect(screen.getByLabelText("使用者名稱")).toHaveAccessibleDescription(zhMessages.signup.usernameHint)
    const password = screen.getByLabelText("密碼")
    expect(password).toHaveAccessibleDescription(zhMessages.signup.passwordHint)
    expect(password).toHaveAttribute("autocomplete", "new-password")
    // 不用 maxlength：貼上過長的密碼會被悄悄截斷。
    expect(password).not.toHaveAttribute("maxlength")
    expect(screen.getByRole("link", { name: "返回登入" })).toHaveAttribute("href", "/login")
  })

  it("checks every field in the page, lists the problems, and does not call the server", () => {
    renderForm()
    const t = enMessages.signup
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "not-an-email" } })
    fireEvent.change(screen.getByLabelText(t.username), { target: { value: "ab" } })
    fireEvent.change(screen.getByLabelText(t.password), { target: { value: "short" } })
    fireEvent.click(screen.getByRole("button", { name: t.title }))

    expect(fetchMock).not.toHaveBeenCalled()
    for (const label of [t.email, t.username, t.password]) {
      expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true")
      expect(screen.getByRole("link", { name: new RegExp(label) })).toBeInTheDocument()
    }
    expect(screen.getByLabelText(t.email)).toHaveAccessibleDescription(enMessages.errors.field.email)
    expect(screen.getByLabelText(t.password)).toHaveValue("short")
  })

  it("shows the server's reason on the field it names", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      detail: [{ type: "value_error", loc: ["body", "email"], msg: "value is not a valid email address" }],
    }), { status: 422 }))
    renderForm()
    fillAndSubmit()

    await waitFor(() => expect(screen.getByLabelText(enMessages.signup.email)).toHaveAttribute("aria-invalid", "true"))
    expect(screen.getByLabelText(enMessages.signup.email)).toHaveFocus()
    expect(screen.getByLabelText(enMessages.signup.username)).toHaveValue(account.username)
    expect(replace).not.toHaveBeenCalled()
  })

  it("shows how long to wait when sign-up is throttled", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: "too many attempts" }), {
      status: 429,
      headers: { "Retry-After": "30" },
    }))
    renderForm()
    fillAndSubmit()
    expect(await screen.findByRole("alert")).toHaveTextContent("30 seconds")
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

  it("keeps the form and says what to do when the server fails", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: "unavailable" }), { status: 503 }))
    renderForm()
    fillAndSubmit()

    expect(await screen.findByRole("alert")).toBeInTheDocument()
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

    const input = screen.getByLabelText(label)
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"))
    expect(input).toHaveValue(value)
    expect(input).toHaveFocus()
    expect(input).toHaveAccessibleDescription(/.+/)

    fireEvent.change(input, { target: { value: replacement } })
    expect(input).toHaveAttribute("aria-invalid", "false")
  })
})
