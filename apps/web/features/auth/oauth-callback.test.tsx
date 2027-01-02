import { render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import { HOUSEHOLD_INVITE_KEY } from "@/lib/auth/household-invite"
import enMessages from "@/messages/en.json"

import { OAuthCallback } from "./oauth-callback"

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }))

const t = enMessages.oauth.callback
const user = { id: "1", username: "mom" }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <OAuthCallback />
    </NextIntlClientProvider>,
  )
}

describe("OAuthCallback", () => {
  const fetchMock = vi.fn<typeof fetch>()

  function signedIn() {
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith("/auth/refresh") ? json({ access_token: "fresh" }) : json(user),
    )
  }

  beforeEach(() => {
    replace.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    sessionStorage.clear()
    window.history.replaceState(null, "", "/oauth/callback")
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().clear()
  })

  it("turns the refresh cookie into a session and opens the dashboard", async () => {
    signedIn()
    renderPage()
    expect(screen.getByRole("status")).toHaveTextContent(t.working)

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"))
    const [refresh, me] = fetchMock.mock.calls
    expect(refresh?.[1]).toMatchObject({ method: "POST", credentials: "include" })
    expect(String(me?.[0])).toMatch(/\/users\/me$/)
    expect(new Headers(me?.[1]?.headers).get("authorization")).toBe("Bearer fresh")
    expect(useAuthStore.getState()).toMatchObject({ accessToken: "fresh", user })
  })

  it("continues to a pending household invitation", async () => {
    sessionStorage.setItem(HOUSEHOLD_INVITE_KEY, "h".repeat(43))
    signedIn()
    renderPage()
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/join"))
  })

  it("honours a same-site next path and ignores anything else", async () => {
    signedIn()
    window.history.replaceState(null, "", "/oauth/callback?next=%2Fitems")
    const first = renderPage()
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/items"))
    first.unmount()

    replace.mockReset()
    window.history.replaceState(null, "", "/oauth/callback?next=%2F%2Fevil.example.net")
    renderPage()
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"))
  })

  it("shows a way back when the session cannot be established", async () => {
    fetchMock.mockResolvedValue(json({ detail: "missing refresh token" }, 401))
    renderPage()

    expect(await screen.findByRole("alert")).toHaveTextContent(t.failed)
    expect(screen.getByRole("link", { name: t.backToLogin })).toHaveAttribute("href", "/login")
    expect(replace).not.toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBeNull()
  })
})
