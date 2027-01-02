import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import { SIGNUP_INVITE_KEY } from "@/lib/auth/signup-invite"
import enMessages from "@/messages/en.json"

import { OAuthCompleteForm } from "./oauth-complete-form"

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }))

const t = enMessages.oauth.complete

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <OAuthCompleteForm />
    </NextIntlClientProvider>,
  )
}

describe("OAuthCompleteForm", () => {
  const fetchMock = vi.fn<typeof fetch>()
  const pending = { provider: "google", display_name: "Mom", suggested_email: "mom@example.com" }

  function respond(complete: () => Response) {
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith("/auth/oauth/pending") ? json(pending) : complete(),
    )
  }

  beforeEach(() => {
    replace.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().clear()
  })

  it("prefills the verified email and creates the account", async () => {
    sessionStorage.setItem(SIGNUP_INVITE_KEY, "a".repeat(43))
    const user = { id: "1", username: "mom" }
    respond(() => json({ access_token: "token", user }, 201))
    renderForm()

    expect(await screen.findByLabelText(t.email)).toHaveValue("mom@example.com")
    expect(
      screen.getByText("Your Google account (Mom) is confirmed."),
    ).toBeInTheDocument()
    // 不會有密碼欄位：這個帳號之後用 Google 登入
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(t.username), { target: { value: "mom" } })
    fireEvent.click(screen.getByRole("button", { name: t.submit }))

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"))
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/oauth/complete"))
    expect(call?.[1]).toMatchObject({
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ email: "mom@example.com", username: "mom" }),
    })
    expect(useAuthStore.getState()).toMatchObject({ accessToken: "token", user })
    expect(sessionStorage.getItem(SIGNUP_INVITE_KEY)).toBeNull()
  })

  it("sends the visitor back to sign in when there is nothing to complete", async () => {
    fetchMock.mockResolvedValue(json({ detail: "no pending sign-in" }, 404))
    renderForm()

    expect(await screen.findByRole("alert")).toHaveTextContent(t.expired)
    expect(screen.getByRole("link", { name: t.backToLogin })).toHaveAttribute("href", "/login")
    expect(screen.queryByLabelText(t.username)).not.toBeInTheDocument()
  })

  it.each([
    [409, "username already taken", t.username],
    [409, "email already registered", t.email],
  ])("puts %s %s on its field and keeps the input", async (status, detail, label) => {
    respond(() => json({ detail }, status))
    renderForm()
    fireEvent.change(await screen.findByLabelText(t.username), { target: { value: "mom" } })
    fireEvent.click(screen.getByRole("button", { name: t.submit }))

    const input = screen.getByLabelText(label)
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"))
    expect(input).toHaveFocus()
    expect(screen.getByLabelText(t.username)).toHaveValue("mom")
    expect(replace).not.toHaveBeenCalled()
  })

  it("checks the username length before asking the server", async () => {
    respond(() => json({ access_token: "token", user: {} }, 201))
    renderForm()
    fireEvent.change(await screen.findByLabelText(t.username), { target: { value: "ab" } })
    fireEvent.click(screen.getByRole("button", { name: t.submit }))

    expect(screen.getByLabelText(t.username)).toHaveAttribute("aria-invalid", "true")
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/auth/oauth/complete"))).toBe(false)
  })

  it.each([
    [422, "validation error", t.error, true],
    [429, "too many attempts", enMessages.auth.throttled, true],
    [403, "invite_invalid", t.inviteInvalid, false],
    [409, "identity_in_use", t.identityInUse, false],
    [401, "no pending sign-in", t.expired, false],
  ])("handles %s %s", async (status, detail, message, formStays) => {
    respond(() => json({ detail }, status))
    renderForm()
    fireEvent.change(await screen.findByLabelText(t.username), { target: { value: "mom" } })
    fireEvent.click(screen.getByRole("button", { name: t.submit }))

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(replace).not.toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBeNull()
    if (formStays) {
      expect(screen.getByLabelText(t.username)).toHaveValue("mom")
      expect(screen.getByRole("button", { name: t.submit })).toBeEnabled()
    } else {
      expect(screen.queryByLabelText(t.username)).not.toBeInTheDocument()
    }
  })
})
