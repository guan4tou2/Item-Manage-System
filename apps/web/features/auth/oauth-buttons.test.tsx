import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { OAuthButtons } from "./oauth-buttons"

const { leaveTo } = vi.hoisted(() => ({ leaveTo: vi.fn() }))
vi.mock("@/lib/auth/navigate", () => ({ leaveTo }))

const INVITE = "i".repeat(43)

function renderButtons(props: Partial<Parameters<typeof OAuthButtons>[0]> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <OAuthButtons providers={["line", "google"]} intent="login" {...props} />
    </NextIntlClientProvider>,
  )
}

describe("OAuthButtons", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    leaveTo.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("renders nothing when no provider is enabled", () => {
    const { container } = renderButtons({ providers: [] })
    expect(container).toBeEmptyDOMElement()
  })

  it("sends the invite in the request body, never in a URL, then leaves for the provider", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ authorization_url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" })),
    )
    renderButtons({ intent: "signup", inviteToken: INVITE })
    fireEvent.click(screen.getByRole("button", { name: "Sign up with Google" }))

    await vi.waitFor(() =>
      expect(leaveTo).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"),
    )
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(String(url)).toMatch(/\/auth\/oauth\/google\/start$/)
    expect(String(url)).not.toContain(INVITE)
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ invite_token: INVITE }) })
    // 前往供應商的途中不能重複按
    expect(screen.getByRole("button", { name: "Sign up with LINE" })).toBeDisabled()
  })

  it.each([
    [429, "too many attempts", enMessages.oauth.errors.throttled],
    [403, "invite_invalid", enMessages.oauth.errors.invite_invalid],
    [404, "provider not enabled", "Could not start LINE sign-in. Please try again."],
  ])("reports a %s start failure and lets the user retry", async (status, detail, message) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail }), { status }))
    renderButtons()
    fireEvent.click(screen.getByRole("button", { name: "Sign in with LINE" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(leaveTo).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Sign in with LINE" })).toBeEnabled()
  })
})
